const MONEY = String.raw`(?:R\$\s*)?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})`;

function cents(value: string): number {
  const amount = Math.round(Number(value.replaceAll(".", "").replace(",", ".")) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100_000_000_000) {
    throw new Error("O valor total da guia é inválido.");
  }
  return amount;
}

export function parseManualGuideAmount(value: string): number {
  const cleaned = value.trim().replace(/^R\$\s*/i, "");
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(cleaned)) {
    throw new Error("Informe o total da guia no formato 1.234,56.");
  }
  return cents(cleaned);
}

export function parseParcelamentoGuideText(input: string): number {
  const text = input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  const labels = [
    "total\\s+a\\s+pagar",
    "valor\\s+a\\s+pagar",
    "valor\\s+total\\s+da\\s+guia",
    "total\\s+da\\s+guia",
    "valor\\s+total\\s+(?:atualizado|do\\s+documento)",
    "valor\\s+a\\s+recolher",
    "total\\s+a\\s+recolher",
    "valor\\s+total",
    "valor\\s+da\\s+parcela",
  ];
  for (const label of labels) {
    const pattern = new RegExp(`\\b${label}\\s*[:-]?\\s*${MONEY}`, "gi");
    const amounts = [...text.matchAll(pattern)].map((match) => cents(match[1]));
    const distinct = [...new Set(amounts)];
    if (distinct.length === 1) return distinct[0];
    if (distinct.length > 1) throw new Error("A guia mostra totais diferentes. Confira o PDF e informe o valor manualmente.");
  }
  throw new Error("Não consegui identificar o total na guia PDF. Confira a guia e informe o total manualmente.");
}

export async function readParcelamentoGuideTotal(bytes: Uint8Array): Promise<number> {
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let text = "";
  try {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: true, disableFontFace: true, stopAtErrors: true });
    try {
      const pdf = await task.promise;
      for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 3); pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        text += ` ${(content.items as { str?: string }[]).map((item) => item.str ?? "").join(" ")}`;
        page.cleanup();
      }
    } finally { await task.destroy(); }
  } catch {
    throw new Error("Não consegui ler o texto da guia PDF. Confira a guia e informe o total manualmente.");
  }
  return parseParcelamentoGuideText(text);
}

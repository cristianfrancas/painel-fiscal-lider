export type SpedReceiptValues = { month: string; cnpj: string; payable: number; credit: number };

type PositionedText = { str?: string; transform?: number[] };

function normalized(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function asCents(row: string, label: string): number {
  const match = row.match(/R\$\s*([\d.]+,\d{2})/i);
  if (!match) throw new Error(`Não consegui ler ${label} no recibo do SPED.`);
  const cents = Math.round(Number(match[1].replaceAll(".", "").replace(",", ".")) * 100);
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`Valor inválido em ${label} no recibo do SPED.`);
  return cents;
}

function rowWith(rows: string[], label: string): string {
  const matches = rows.filter((row) => normalized(row).toLowerCase().includes(label));
  if (matches.length !== 1) throw new Error(`Não consegui identificar ${label} no recibo do SPED.`);
  return matches[0];
}

function expectedPeriod(month: string): string {
  const [year, mm] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  return `01/${String(mm).padStart(2, "0")}/${year} a ${String(lastDay).padStart(2, "0")}/${String(mm).padStart(2, "0")}/${year}`;
}

export async function readSpedReceipt(bytes: Uint8Array, month: string): Promise<SpedReceiptValues> {
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("Envie um recibo SPED em PDF.");
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const rows: string[] = [];
  try {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: true, disableFontFace: true, stopAtErrors: true });
    try {
      const pdf = await task.promise;
      if (!pdf.numPages || pdf.numPages > 3) throw new Error("Formato do recibo não reconhecido.");
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const items = (content.items as PositionedText[])
          .filter((item) => item.str?.trim() && item.transform?.length === 6)
          .map((item) => ({ value: item.str!.trim(), x: item.transform![4], y: item.transform![5] }))
          .sort((a, b) => b.y - a.y || a.x - b.x);
        const lines: { y: number; parts: { x: number; value: string }[] }[] = [];
        for (const item of items) {
          const line = lines.find((candidate) => Math.abs(candidate.y - item.y) < 2.5);
          if (line) line.parts.push({ x: item.x, value: item.value });
          else lines.push({ y: item.y, parts: [{ x: item.x, value: item.value }] });
        }
        rows.push(...lines.map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.value).join(" ")));
        page.cleanup();
      }
    } finally { await task.destroy(); }
  } catch (error) {
    if (error instanceof Error && error.message === "Formato do recibo não reconhecido.") throw error;
    throw new Error("Não consegui ler o PDF do recibo. Envie um PDF legível, sem senha.");
  }
  const text = normalized(rows.join(" ")).toLowerCase();
  if (!text.includes("recibo de entrega de escrituracao fiscal digital") || !text.includes("numero do recibo")) {
    throw new Error("O PDF não parece ser um recibo de entrega do SPED Fiscal.");
  }
  const identity = normalized(rowWith(rows, "cnpj/cpf:")).match(/CNPJ\/CPF:\s*(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{14})/i);
  if (!identity) throw new Error("Não consegui identificar o CNPJ do estabelecimento no recibo.");
  const cnpj = identity[1].replace(/\D/g, "");
  if (!text.includes(expectedPeriod(month).toLowerCase())) throw new Error("O período do recibo não corresponde ao mês selecionado.");
  const payable = asCents(rowWith(rows, "valor total do icms a recolher"), "o ICMS a recolher");
  const credit = asCents(rowWith(rows, "valor total do saldo credor a transportar"), "o saldo credor");
  return { month, cnpj, payable, credit };
}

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
    const pattern = new RegExp(`\\b${label}(?:\\s*\\(\\s*R\\$\\s*\\))?\\s*[:-]?\\s*${MONEY}`, "gi");
    const amounts = [...text.matchAll(pattern)].map((match) => cents(match[1]));
    const distinct = [...new Set(amounts)];
    if (distinct.length === 1) return distinct[0];
    if (distinct.length > 1) throw new Error("A guia mostra totais diferentes. Confira o PDF e informe o valor manualmente.");
  }
  throw new Error("Não consegui identificar o total na guia PDF. Confira a guia e informe o total manualmente.");
}

export class ParcelamentoGuideReferenceError extends Error {}

type GuideContext = { agency: string; reference: string; principal: number };
type TextItem = { str?: string; transform?: number[] };
export type ParcelamentoGuideDetails = { principal: number; interest: number; fine: number; total: number };
type GuidePage = { total: number; principals: number[]; interests: number[]; fines: number[]; text: string };

function nearbyAmounts(items: TextItem[], label: RegExp): number[] {
  const found: number[] = [];
  for (const item of items) {
    const title = item.str?.trim() ?? "";
    if (!label.test(title) || !item.transform) continue;
    const x = item.transform[4];
    const y = item.transform[5];
    const candidates = items.filter((candidate) => {
      if (!candidate.transform || !/^(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(candidate.str?.trim() ?? "")) return false;
      const dx = candidate.transform[4] - x;
      const dy = y - candidate.transform[5];
      return dx >= -5 && dy >= -5 && dy <= 28;
    }).sort((a, b) => {
      const dyA = Math.abs(y - a.transform![5]);
      const dyB = Math.abs(y - b.transform![5]);
      return dyA - dyB || Math.abs(a.transform![4] - x) - Math.abs(b.transform![4] - x);
    });
    if (candidates[0]?.str) found.push(cents(candidates[0].str.trim().replace(/^R\$\s*/, "")));
  }
  return [...new Set(found)];
}

async function readGuidePages(bytes: Uint8Array): Promise<GuidePage[]> {
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pages: GuidePage[] = [];
  try {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: true, disableFontFace: true, stopAtErrors: true });
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 12) throw new Error("A guia tem páginas demais para uma parcela.");
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const items = content.items as TextItem[];
        const text = items.map((item) => item.str ?? "").join(" ");
        const totals = nearbyAmounts(items, /^(?:valor\s+total|total\s+a\s+pagar|valor\s+a\s+pagar)/i);
        const principals = nearbyAmounts(items, /^(?:principal|valor\s+da\s+receita)/i);
        const interests = nearbyAmounts(items, /^(?:juros|valor\s+dos\s+juros)/i);
        const fines = nearbyAmounts(items, /^(?:multa|valor\s+da\s+multa)/i);
        if (totals.length > 1) throw new Error("A página da guia mostra totais diferentes. Informe o valor manualmente.");
        let total = totals[0];
        if (total === undefined) {
          try { total = parseParcelamentoGuideText(text); }
          catch { /* Outras páginas, como instruções, podem não conter total. */ }
        }
        if (total !== undefined) pages.push({ total, principals, interests, fines, text });
        page.cleanup();
      }
    } finally { await task.destroy(); }
  } catch (error) {
    if (error instanceof Error && /totais diferentes|páginas demais/.test(error.message)) throw error;
    throw new Error("Não consegui ler o texto da guia PDF. Confira a guia e informe o total manualmente.");
  }
  if (!pages.length) throw new Error("Não consegui identificar o total na guia PDF. Confira a guia e informe o total manualmente.");
  return pages;
}

export async function readParcelamentoGuideDetails(bytes: Uint8Array, context: GuideContext): Promise<ParcelamentoGuideDetails> {
  const pages = await readGuidePages(bytes);
  const candidates = pages.filter((page) => context.agency === "SEFAZ SC" ? page.principals.includes(context.principal) : context.agency === "SEFAZ PR" ? page.text.replace(/\D/g, "").includes(context.reference.replace(/\D/g, "")) : true);
  if (candidates.length !== 1) throw new Error("Não foi possível associar os componentes da guia à parcela.");
  const page = candidates[0];
  if (page.principals.length !== 1 || page.interests.length !== 1 || page.fines.length !== 1) throw new Error("Juros ou multa não identificados com segurança na guia.");
  const [principal] = page.principals;
  const [interest] = page.interests;
  const [fine] = page.fines;
  if (principal + interest + fine !== page.total) throw new Error("Principal, juros e multa da guia não conferem com o total.");
  return { principal, interest, fine, total: page.total };
}

export async function readParcelamentoGuideGroupTotals(bytes: Uint8Array, contexts: GuideContext[]): Promise<number[]> {
  if (contexts.length !== 2 || contexts.some((context) => context.agency !== "SEFAZ SC")) throw new Error("O envio conjunto exige as duas linhas do parcelamento de SC.");
  const pages = await readGuidePages(bytes);
  const used = new Set<number>();
  return contexts.map((context) => {
    const matches = pages.map((page, index) => ({ page, index })).filter(({ page, index }) => !used.has(index) && page.principals.includes(context.principal));
    if (matches.length !== 1) throw new Error("O PDF de SC deve conter as duas guias, cada uma com seu valor principal identificável. Confira o arquivo.");
    used.add(matches[0].index);
    return matches[0].page.total;
  });
}

export async function readParcelamentoGuideTotal(bytes: Uint8Array, context?: GuideContext): Promise<number> {
  const pages = await readGuidePages(bytes);
  const distinctTotals = [...new Set(pages.map((page) => page.total))];
  const matches = distinctTotals.length === 1 ? pages : pages.filter((page) => page.principals.includes(context?.principal ?? -1));
  const chosenTotals = [...new Set(matches.map((page) => page.total))];
  if (chosenTotals.length !== 1) throw new Error("O PDF contém guias com valores diferentes e não foi possível identificar a parcela correta. Informe o valor da página correspondente manualmente.");
  if (context?.agency === "SEFAZ PR") {
    const expected = context.reference.replace(/\D/g, "");
    if (expected.length >= 7 && !matches.some((page) => page.text.replace(/\D/g, "").includes(expected))) {
      throw new ParcelamentoGuideReferenceError("A referência da guia do PR não corresponde ao parcelamento selecionado. Anexe a guia correta.");
    }
  }
  return chosenTotals[0];
}

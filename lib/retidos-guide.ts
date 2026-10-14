export type SicalcAmounts = { IRRF: number | null; CSRF: number | null };

function normalized(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function amountNear(rows: string[], codeRow: number, nextCodeRow: number): number {
  const start = Math.max(0, codeRow - 5);
  const end = Math.min(rows.length, nextCodeRow);
  const candidates: { distance: number; amount: number }[] = [];
  for (let index = start; index < end; index += 1) {
    if (!/\b(?:valor\s+(?:do\s+)?principal|principal)\b/i.test(rows[index])) continue;
    for (let offset = 0; offset <= 3 && index + offset < end; offset += 1) {
      const segment = offset ? rows[index + offset] : rows[index].replace(/^.*?\bprincipal\b/i, "");
      const found = segment.match(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/);
      if (!found) continue;
      const amount = Math.round(Number(found[1].replaceAll(".", "").replace(",", ".")) * 100);
      if (Number.isSafeInteger(amount) && amount > 0) candidates.push({ distance: Math.abs(index - codeRow) + offset, amount });
      break;
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  if (!candidates.length) throw new Error("Não consegui identificar o valor principal de uma das guias. Envie o PDF original do Sicalc, com texto selecionável.");
  return candidates[0].amount;
}

export function parseSicalcRows(pages: string[][]): SicalcAmounts {
  const result: SicalcAmounts = { IRRF: null, CSRF: null };
  for (const page of pages) {
    const rows = page.map(normalized).filter(Boolean);
    if (rows.some((row) => /codigo\s+da\s+receita\s+1162\b/i.test(row))) throw new Error("O PDF contém INSS. Envie somente as guias IRRF 1708 e CSRF 5952.");
    const found = rows.flatMap((row, index) => [...row.matchAll(/(?<!\d)(1708|5952)(?!\d)/g)].map((match) => ({ code: match[1], index })));
    for (let position = 0; position < found.length; position += 1) {
      const current = found[position];
      const next = found[position + 1]?.index ?? rows.length;
      const amount = amountNear(rows, current.index, next);
      const tributo = current.code === "1708" ? "IRRF" : "CSRF";
      if (result[tributo] !== null && result[tributo] !== amount) throw new Error(`O PDF traz valores diferentes para ${tributo}. Confira as guias.`);
      result[tributo] = amount;
    }
  }
  if (result.IRRF === null && result.CSRF === null) throw new Error("Não encontrei as guias 1708 (IRRF) e 5952 (CSRF) no PDF.");
  return result;
}

export async function readSicalcGuide(bytes: Uint8Array): Promise<SicalcAmounts> {
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("Envie as guias em um arquivo PDF.");
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pages: string[][] = [];
  try {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: true, disableFontFace: true, stopAtErrors: true });
    try {
      const pdf = await task.promise;
      if (!pdf.numPages || pdf.numPages > 8) throw new Error("O PDF deve conter até 8 páginas.");
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const positioned = (content.items as { str?: string; transform?: number[] }[])
          .filter((item) => item.str?.trim() && item.transform?.length === 6)
          .map((item) => ({ value: item.str!.trim(), x: item.transform![4], y: item.transform![5] }))
          .sort((a, b) => b.y - a.y || a.x - b.x);
        const lines: { y: number; parts: { x: number; value: string }[] }[] = [];
        for (const item of positioned) {
          const line = lines.find((candidate) => Math.abs(candidate.y - item.y) < 2.5);
          if (line) line.parts.push({ x: item.x, value: item.value });
          else lines.push({ y: item.y, parts: [{ x: item.x, value: item.value }] });
        }
        pages.push(lines.map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.value).join(" ")));
        page.cleanup();
      }
    } finally { await task.destroy(); }
  } catch (error) {
    if (error instanceof Error && error.message === "O PDF deve conter até 8 páginas.") throw error;
    throw new Error("Não consegui ler o PDF. Envie o arquivo original do Sicalc, sem senha.");
  }
  return parseSicalcRows(pages);
}

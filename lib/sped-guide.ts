export type SpedGuide = { revenueCode: string; principal: number; guideDue: string | null };

function money(value: string): number {
  const normalized = value.replaceAll(".", "").replace(",", ".");
  const cents = Math.round(Number(normalized) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("O valor principal da guia é inválido.");
  return cents;
}

function monthMatches(text: string, month: string, state: string): boolean {
  const [year, mm] = month.split("-");
  if (state === "SC") {
    const names = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
    return text.toLowerCase().includes(`${names[Number(mm) - 1]}/${year}`);
  }
  if (state === "RS") {
    const reference = text.match(/Referencia\s*\/\s*Periodo de Apuracao\s+(\d{8,})/i)?.[1] ?? "";
    return reference.endsWith(`${mm}${year}`);
  }
  if (state === "PR") return new RegExp(`Referencia\\s+${mm}/${year}`, "i").test(text);
  if (state === "SP") return new RegExp(`${mm}/${year}\\s+07\\s*-\\s*Referencia`, "i").test(text);
  return false;
}

function foundNumber(text: string, expression: RegExp, label: string): string {
  const value = text.match(expression)?.[1];
  if (!value) throw new Error(`Não consegui identificar ${label} na guia anexada.`);
  return value;
}

export async function readSpedGuide(bytes: Uint8Array, state: string, month: string, cnpj: string, registration: string): Promise<SpedGuide> {
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("Para criar o E116 automaticamente, anexe a guia em PDF na Agenda Fiscal.");
  // O extrator usa o processador PDF no mesmo Worker, sem depender de um arquivo de worker externo.
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let input = "";
  try {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: true, disableFontFace: true, stopAtErrors: true });
    try {
      const pdf = await task.promise;
      for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 2); pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        input += ` ${(content.items as { str?: string }[]).map((item) => item.str ?? "").join(" ")}`;
        page.cleanup();
      }
    } finally { await task.destroy(); }
  } catch { throw new Error("Não consegui ler o texto da guia PDF. Reanexe um PDF legível, sem senha."); }
  const text = input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  if (!monthMatches(text, month, state)) throw new Error("O período da guia não corresponde ao mês da apuração.");
  if (state === "PR" || state === "SP") {
    if (!text.replace(/\D/g, "").includes(cnpj)) throw new Error("O CNPJ da guia não corresponde à filial do SPED.");
  } else {
    if (!registration || !text.replace(/\D/g, "").includes(registration)) throw new Error("A inscrição estadual da guia não corresponde à filial do SPED.");
  }
  let revenueCode = "";
  let principal = "";
  let guideDue: string | null = null;
  if (state === "PR") {
    revenueCode = foundNumber(text, /(\d{4})\s*-\s*Regime Mensal de Apuracao/i, "o código de receita");
    principal = foundNumber(text, /Valor da Receita\s*\(R\$\)\s*([\d.,]+)/i, "o valor da receita");
    guideDue = text.match(/Vencimento Original\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1] ?? null;
  } else if (state === "SC") {
    revenueCode = foundNumber(text, /Receita\s+(\d{4})\s*-\s*ICMS Normal/i, "o código de receita");
    principal = foundNumber(text, /Principal\s*([\d.,]+)/i, "o valor principal");
    guideDue = text.match(/Pagar este documento ate\s+\w+\/\d{4}\s+(\d{2}\/\d{2}\/\d{4})/i)?.[1] ?? null;
  } else if (state === "RS") {
    revenueCode = foundNumber(text, /Codigo\s+(\d{3})\s+Destinatario/i, "o código de receita");
    principal = foundNumber(text, /Total Valor R\$\s*([\d.,]+)/i, "o valor da guia");
    guideDue = text.match(/Data Vencimento\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1] ?? null;
  } else if (state === "SP") {
    revenueCode = foundNumber(text, /Codigo de Receita[^\d]*(\d{3}-\d)/i, "o código de receita");
    principal = foundNumber(text, /R\$\s*([\d.,]+)\s+09\s*-\s*Valor da Receita/i, "o valor da receita");
    guideDue = text.match(/07\s*-\s*Data de Vencimento\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1] ?? null;
  } else throw new Error("Estado da filial não reconhecido.");
  return { revenueCode, principal: money(principal), guideDue };
}

export function e116Due(month: string, state: string): string {
  const [year, mm] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, mm, state === "SC" ? 10 : state === "SP" ? 20 : 12));
  return `${String(next.getUTCDate()).padStart(2, "0")}${String(next.getUTCMonth() + 1).padStart(2, "0")}${next.getUTCFullYear()}`;
}

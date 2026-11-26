"use client";

// O valor fica imediatamente antes do IRRF e do histórico de ICMS. A posição
// horizontal da coluna muda conforme a largura das demais colunas do sistema.
const MONEY = String.raw`(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}`;
const FINANCE_ROW = new RegExp(String.raw`(?<![\d.,])(${MONEY})\s+(${MONEY})\s*ICMS\b`, "gi");

function financeRowAmounts(text: string): number[] {
  return [...text.matchAll(FINANCE_ROW)].map((match) => Number(match[1].replaceAll(".", "").replace(",", "")));
}

export function parseFinanceImageText(text: string): number | null {
  const amounts = financeRowAmounts(text);
  // Não escolha uma linha arbitrária quando o print contiver vários lançamentos.
  return amounts.length === 1 && Number.isSafeInteger(amounts[0]) && amounts[0] > 0 ? amounts[0] : null;
}

export async function readFinanceImageAmount(file: File): Promise<number> {
  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const full = await worker.recognize(file);
    if (full.data.confidence >= 50 && financeRowAmounts(full.data.text).length > 1) {
      throw new Error("O print mostra mais de um lançamento. Recorte a imagem para exibir apenas a linha desta filial.");
    }
    const amount = full.data.confidence >= 50 ? parseFinanceImageText(full.data.text) : null;
    if (amount !== null) return amount;

    const bitmap = await createImageBitmap(file);
    try {
      const top = Math.floor(bitmap.height * 0.36);
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
      const row = await worker.recognize(file, { rectangle: { left: 0, top, width: bitmap.width, height: bitmap.height - top } });
      const fallback = row.data.confidence >= 45 ? parseFinanceImageText(row.data.text) : null;
      if (fallback !== null) return fallback;
    } finally { bitmap.close(); }
    throw new Error("Não consegui ler um único valor em Vlr. Título. Informe o valor manualmente junto com a imagem.");
  } finally { await worker.terminate(); }
}

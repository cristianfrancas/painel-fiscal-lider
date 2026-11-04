"use client";

function parseAmount(text: string): number | null {
  const candidate = text.trim().replace(/\s/g, "").match(/(?:\d{1,3}(?:[.,]\d{3})+[.,]\d{2}|\d+[.,]\d{2})/)?.[0];
  if (!candidate) return null;
  const decimal = candidate.at(-3);
  const normalized = candidate.slice(0, -3).replace(/[.,]/g, "") + "." + candidate.slice(-2);
  const cents = Math.round(Number(normalized) * 100);
  return (decimal === "," || decimal === ".") && Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export async function readFinanceImageAmount(file: File): Promise<number> {
  const bitmap = await createImageBitmap(file);
  try {
    // O print do financeiro apresenta uma linha e o campo "Vlr. Título" à direita.
    // A região estreita evita confundir datas, IRRF e números do documento com o valor.
    const regions = bitmap.width < 250 ? [{ left: 0, top: 0, width: bitmap.width, height: bitmap.height }] : [
      { left: Math.round(bitmap.width * 0.695), top: Math.round(bitmap.height * 0.40), width: Math.round(bitmap.width * 0.075), height: Math.round(bitmap.height * 0.60) },
      { left: Math.round(bitmap.width * 0.70), top: Math.round(bitmap.height * 0.36), width: Math.round(bitmap.width * 0.065), height: Math.round(bitmap.height * 0.64) },
    ];
    const { createWorker, PSM } = await import("tesseract.js");
    const worker = await createWorker("eng");
    try {
      await worker.setParameters({ tessedit_char_whitelist: "0123456789,.", tessedit_pageseg_mode: PSM.SINGLE_LINE });
      for (const region of regions) {
        const { data } = await worker.recognize(file, { rectangle: region });
        const amount = data.confidence >= 45 ? parseAmount(data.text) : null;
        if (amount !== null) return amount;
      }
      throw new Error("Não consegui ler o valor em Vlr. Título. Envie um print nítido, recortado para mostrar o cabeçalho e uma única linha do lançamento.");
    } finally { await worker.terminate(); }
  } finally { bitmap.close(); }
}

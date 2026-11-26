export type ParsedSped = {
  month: string;
  cnpj: string;
  payable: number;
  credit: number;
};

function cents(value: string, field: string): number {
  const raw = value.trim().replaceAll(".", "").replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error(`Valor inválido no campo ${field} do registro E110.`);
  const amount = Math.round(Number(raw) * 100);
  if (!Number.isSafeInteger(amount)) throw new Error(`Valor fora do limite no campo ${field} do registro E110.`);
  return amount;
}

function spedMonth(value: string): string {
  if (!/^\d{8}$/.test(value)) throw new Error("A data inicial do SPED é inválida.");
  const day = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const year = Number(value.slice(4, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("A data inicial do SPED é inválida.");
  }
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function parseSped(bytes: ArrayBuffer): ParsedSped {
  let input: string;
  try { input = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { input = new TextDecoder("windows-1252").decode(bytes); }
  let month = "";
  let cnpj = "";
  const e110: string[][] = [];
  for (const rawLine of input.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!rawLine.startsWith("|")) continue;
    const fields = rawLine.split("|");
    if (fields[1] === "0000") {
      month = spedMonth(fields[4] ?? "");
      if (spedMonth(fields[5] ?? "") !== month) throw new Error("O período do SPED deve estar dentro de um único mês.");
      cnpj = (fields[7] ?? "").replace(/\D/g, "");
    } else if (fields[1] === "E110") e110.push(fields);
  }
  if (!month) throw new Error("Registro 0000 não encontrado no arquivo SPED.");
  if (cnpj.length !== 14) throw new Error("CNPJ inválido ou ausente no registro 0000 do SPED.");
  if (e110.length !== 1) throw new Error(e110.length ? "O arquivo possui mais de um registro E110." : "Registro E110 não encontrado no arquivo SPED.");
  const payable = cents(e110[0][13] ?? "", "VL_ICMS_RECOLHER");
  const credit = cents(e110[0][14] ?? "", "VL_SLD_CREDOR_TRANSPORTAR");
  if (payable > 0 && credit > 0) throw new Error("O SPED informa simultaneamente valor a recolher e saldo credor.");
  return { month, cnpj, payable, credit };
}

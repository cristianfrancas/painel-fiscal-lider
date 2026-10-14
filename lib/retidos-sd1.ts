export type RetidoTributo = "IRRF" | "CSRF" | "ISS" | "INSS";

export type RetidoEntry = {
  invoiceKey: string;
  month: string;
  filial: string;
  fornecedor: string;
  loja: string;
  documento: string;
  serie: string;
  dataEmissao: string;
  dataDigitacao: string;
  tributo: RetidoTributo;
  codigo: string;
  amount: number;
  companyName: string;
  issCity?: string;
  issCompletedAt?: string | null;
  issIgnoredAt?: string | null;
};

export type ParsedSd1 = {
  month: string;
  sourceRows: number;
  invoiceCount: number;
  inssRows: number;
  inssAmount: number;
  entries: RetidoEntry[];
};

export class Sd1Error extends Error {}

function decode(bytes: ArrayBuffer): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, ""); }
  catch { return new TextDecoder("windows-1252").decode(bytes).replace(/^\uFEFF/, ""); }
}

function* csvRows(input: string): Generator<string[]> {
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ";") { row.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((value) => value.trim())) yield row;
      row = []; field = "";
    } else field += char;
  }
  if (quoted) throw new Sd1Error("O CSV termina dentro de um campo entre aspas.");
  row.push(field);
  if (row.some((value) => value.trim())) yield row;
}

function headerName(value: string): string {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function asDate(value: string, label: string, line: number): string {
  const match = value.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) throw new Sd1Error(`${label} inválida na linha ${line}.`);
  const [, dd, mm, yyyy] = match;
  const date = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd)));
  if (date.getUTCFullYear() !== Number(yyyy) || date.getUTCMonth() + 1 !== Number(mm) || date.getUTCDate() !== Number(dd)) {
    throw new Sd1Error(`${label} inválida na linha ${line}.`);
  }
  return `${yyyy}-${mm}-${dd}`;
}

function cents(value: string, label: string, line: number): number {
  const raw = value.trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  if (!raw) return 0;
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw new Sd1Error(`Valor inválido em ${label}, linha ${line}.`);
  const result = Math.round(Number(raw) * 100);
  if (!Number.isSafeInteger(result)) throw new Sd1Error(`Valor fora do limite em ${label}, linha ${line}.`);
  return result;
}

type Invoice = Omit<RetidoEntry, "tributo" | "codigo" | "amount" | "companyName"> & {
  irrf: number; csrf: number; iss: number; inss: number;
};

export function parseSd1(bytes: ArrayBuffer, branches: Record<string, string>): ParsedSd1 {
  const rows = csvRows(decode(bytes));
  let header: string[] | undefined;
  let line = 0;
  for (let i = 0; i < 12; i += 1) {
    const candidate = rows.next().value as string[] | undefined;
    if (!candidate) break;
    line += 1;
    if (candidate.some((name) => headerName(name) === "dtdigitacao") && candidate.some((name) => headerName(name) === "documento")) {
      header = candidate;
      break;
    }
  }
  if (!header) throw new Sd1Error("Não encontrei o cabeçalho do SD1 com Documento e DT Digitação.");
  const column = (name: string): number => header!.findIndex((value) => headerName(value) === headerName(name));
  const names = ["Filial", "Forn/Cliente", "Loja", "Documento", "Serie", "DT Emissao", "DT Digitacao", "Valor do ISS", "Valor IRRF", "Valor PIS", "Valor Cofins", "Valor CSLL", "Vlr. do INSS"];
  const positions = Object.fromEntries(names.map((name) => [name, column(name)])) as Record<string, number>;
  const missing = names.filter((name) => positions[name] < 0);
  if (missing.length) throw new Sd1Error(`Faltam colunas no SD1: ${missing.join(", ")}.`);
  const field = (row: string[], name: string): string => row[positions[name]]?.trim() ?? "";
  const invoices = new Map<string, Invoice>();
  let month = "";
  let sourceRows = 0;
  let inssRows = 0;
  let inssAmount = 0;
  for (const row of rows) {
    line += 1;
    if (!field(row, "Filial") && !field(row, "Documento")) continue;
    sourceRows += 1;
    if (sourceRows > 100_000) throw new Sd1Error("O SD1 ultrapassa 100.000 linhas. Divida o arquivo por mês.");
    const filial = field(row, "Filial");
    if (!branches[filial]) throw new Sd1Error(`Filial ${filial || "vazia"} não cadastrada na linha ${line}.`);
    const dataDigitacao = asDate(field(row, "DT Digitacao"), "DT Digitação", line);
    const rowMonth = dataDigitacao.slice(0, 7);
    if (month && month !== rowMonth) throw new Sd1Error("O SD1 contém mais de um mês em DT Digitação. Envie um mês por arquivo.");
    month = rowMonth;
    const irrf = cents(field(row, "Valor IRRF"), "Valor IRRF", line);
    const iss = cents(field(row, "Valor do ISS"), "Valor do ISS", line);
    const pis = cents(field(row, "Valor PIS"), "Valor PIS", line);
    const cofins = cents(field(row, "Valor Cofins"), "Valor Cofins", line);
    const csll = cents(field(row, "Valor CSLL"), "Valor CSLL", line);
    const inss = cents(field(row, "Vlr. do INSS"), "Vlr. do INSS", line);
    if (inss !== 0) { inssRows += 1; inssAmount += inss; }
    if (![irrf, iss, pis, cofins, csll, inss].some((value) => value !== 0)) continue;
    const documento = field(row, "Documento");
    if (!/^\d+$/.test(documento)) throw new Sd1Error(`Documento inválido na linha ${line}.`);
    const dataEmissao = asDate(field(row, "DT Emissao"), "DT Emissão", line);
    const fornecedor = field(row, "Forn/Cliente");
    const loja = field(row, "Loja");
    const serie = field(row, "Serie");
    const invoiceKey = [month, filial, fornecedor, loja, serie, documento, dataEmissao].join("|");
    const found = invoices.get(invoiceKey) ?? { invoiceKey, month, filial, fornecedor, loja, documento, serie, dataEmissao, dataDigitacao, irrf: 0, csrf: 0, iss: 0, inss: 0 };
    found.irrf += irrf;
    found.csrf += pis + cofins + csll;
    found.iss += iss;
    found.inss += inss;
    if (![found.irrf, found.csrf, found.iss, found.inss].every(Number.isSafeInteger)) throw new Sd1Error(`Total de retenções fora do limite na linha ${line}.`);
    invoices.set(invoiceKey, found);
  }
  if (!sourceRows || !month) throw new Sd1Error("O SD1 não contém lançamentos com DT Digitação.");
  const entries: RetidoEntry[] = [];
  for (const invoice of invoices.values()) {
    const { irrf, csrf, iss, inss, ...base } = invoice;
    for (const [tributo, codigo, amount] of [["IRRF", "1708", irrf], ["CSRF", "5952", csrf], ["ISS", "0000", iss], ["INSS", "1162", inss]] as const) {
      if (amount < 0) throw new Sd1Error(`A NF ${invoice.documento} da filial ${invoice.filial} ficou com retenção negativa de ${tributo}. Confira o SD1.`);
      if (amount > 0) entries.push({ ...base, tributo, codigo, amount, companyName: "" });
    }
  }
  entries.sort((a, b) => a.filial.localeCompare(b.filial) || a.documento.localeCompare(b.documento) || a.tributo.localeCompare(b.tributo));
  return { month, sourceRows, invoiceCount: new Set(entries.map((item) => item.invoiceKey)).size, inssRows, inssAmount, entries };
}

export function retidosDueDate(month: string): string {
  const [year, mm] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, mm, 20));
  return next.toISOString().slice(0, 10);
}

import type { Cancellation } from "@/lib/dashboard";
import { parseSft } from "@/lib/parse-sft";
import type { SeriesRLine } from "@/lib/modality-errors";
import { hasSftDate } from "@/lib/sft-date";

export type FiscalSummary = {
  month: string;
  filial: string;
  direction: "Entradas" | "Saídas";
  cfop: string;
  lines: number;
  accounting: number;
  icmsBase: number;
  icms: number;
  icmsExempt: number;
  icmsOther: number;
  icmsComplement: number;
  ipiBase: number;
  ipi: number;
};

export type FiscalLine = {
  id: string;
  month: string;
  sourceRow: number;
  filial: string;
  direction: "Entradas" | "Saídas";
  dataEntrada: string;
  dataEmissao: string | null;
  dataSaida?: string | null;
  documento: string;
  serie: string;
  cliente: string;
  loja: string;
  uf: string;
  cfop: string;
  item: string;
  produto: string;
  quantidade: number;
  chaveNfe: string;
  observacao: string;
  accounting: number;
  icmsBase: number;
  icms: number;
  icmsExempt: number;
  icmsOther: number;
  icmsComplement: number;
  ipiBase: number;
  ipi: number;
};

type ParsedCancellation = ReturnType<typeof parseSft>;

const fiscalFields = [
  "Filial", "Data Entrada", "Data Emissão", "Doc. Fiscal", "Série NF",
  "Cli/Forn.", "Codigo loja", "Estado Ref", "Cod. Fiscal", "Obs Liv. Fis",
  "Vlr Contábil", "Base ICMS", "Valor ICMS", "Vlr Isen ICM",
  "Vlr Out ICMS", "Vlr ICMS Com", "Vlr Base IPI", "Valor IPI",
  "Data Cancel", "Cod. Produto", "Código Item", "Quantidade",
];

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
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((value) => value.trim())) yield row;
      row = []; field = "";
    } else field += char;
  }
  if (quoted) throw new Error("O CSV termina dentro de um campo entre aspas.");
  row.push(field);
  if (row.some((value) => value.trim())) yield row;
}

function csvLine(row: string[]): string {
  return row.map((value) => /[;"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value).join(";");
}

function cents(value: string, name: string, line: number): number {
  const raw = value.trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  if (!raw) return 0;
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw new Error(`Número inválido na coluna ${name}, linha ${line}.`);
  const amount = Math.round(Number(raw) * 100);
  if (!Number.isSafeInteger(amount)) throw new Error(`Número fora do limite na coluna ${name}, linha ${line}.`);
  return amount;
}

function decimalValue(value: string, name: string, line: number): number {
  const raw = value.trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  if (!raw) return 0;
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw new Error(`Número inválido na coluna ${name}, linha ${line}.`);
  const amount = Number(raw);
  if (!Number.isFinite(amount)) throw new Error(`Número fora do limite na coluna ${name}, linha ${line}.`);
  return amount;
}

function isoDate(value: string, name: string, line: number, required: boolean): string | null {
  if (!hasSftDate(value)) {
    if (required) throw new Error(`${name} inválida na linha ${line}: em branco.`);
    return null;
  }
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!br && !iso) throw new Error(`${name} inválida na linha ${line}: ${value}.`);
  const [year, month, day] = br ? [Number(br[3]), Number(br[2]), Number(br[1])] : [Number(iso![1]), Number(iso![2]), Number(iso![3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) {
    throw new Error(`${name} inválida na linha ${line}: ${value}.`);
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function fingerprint(row: string[]): string {
  let first = 2166136261;
  let second = 3335557771;
  for (const field of row) {
    for (let i = 0; i < field.length; i += 1) {
      const code = field.charCodeAt(i);
      first = Math.imul(first ^ code, 16777619);
      second = Math.imul(second ^ code, 2246822519);
    }
    first = Math.imul(first ^ 31, 16777619);
    second = Math.imul(second ^ 127, 2246822519);
  }
  return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

export function parseUnifiedSft(bytes: ArrayBuffer, branchNames: Record<string, string>, existing: Map<string, Cancellation>): {
  cancellation: ParsedCancellation;
  fiscal: FiscalSummary[];
  fiscalLines: FiscalLine[];
  seriesRLines: SeriesRLine[];
  fiscalMonth: string | null;
  fiscalRows: number;
  fiscalDuplicates: number;
  seriesRRows: number;
  sourceRows: number;
} {
  let input: string;
  try { input = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { input = new TextDecoder("windows-1252").decode(bytes); }
  const iterator = csvRows(input.replace(/^\uFEFF/, ""));
  let header: string[] | null = null;
  let rowNumber = 0;
  for (let next = iterator.next(); !next.done; next = iterator.next()) {
    const row = next.value;
    rowNumber += 1;
    if (row[0]?.trim() === "Filial" && row.includes("Data Entrada")) {
      header = row.map((value) => value.trim());
      break;
    }
  }
  if (!header) throw new Error("Cabeçalho da SFT não encontrado. Envie o CSV original da SFT.");
  const columns = new Map(header.map((name, i) => [name, i]));
  const missing = fiscalFields.filter((name) => !columns.has(name));
  if (missing.length) throw new Error(`A SFT não contém as colunas: ${missing.join(", ")}.`);
  const at = (row: string[], name: string) => row[columns.get(name)!]?.trim() ?? "";
  const saidaColumn = columns.has("Data Saída") ? "Data Saída" : columns.has("Data Saida") ? "Data Saida" : null;
  const canceled: string[][] = [];
  const aggregates = new Map<string, FiscalSummary>();
  const fiscalLines: FiscalLine[] = [];
  const seriesRLines: SeriesRLine[] = [];
  const seen = new Set<string>();
  const seenSeriesR = new Set<string>();
  let fiscalMonth: string | null = null;
  let fiscalRows = 0;
  let fiscalDuplicates = 0;
  let sourceRows = 0;
  for (const row of iterator) {
    rowNumber += 1;
    sourceRows += 1;
    if (row.length !== header.length) throw new Error(`Número de colunas diferente do cabeçalho na linha ${rowNumber}.`);
    const cancel = at(row, "Data Cancel");
    if (at(row, "Série NF").toUpperCase() === "R") {
      const filial = at(row, "Filial");
      const documento = at(row, "Doc. Fiscal");
      if (!branchNames[filial]) throw new Error(`Filial desconhecida: ${filial}.`);
      if (!documento) throw new Error(`Documento fiscal vazio na linha ${rowNumber}.`);
      const dataEntrada = isoDate(at(row, "Data Entrada"), "Data Entrada", rowNumber, false);
      const dataEmissao = isoDate(at(row, "Data Emissão"), "Data Emissão", rowNumber, false);
      const dataCancelamento = isoDate(cancel, "Data Cancel", rowNumber, false);
      const month = (dataEntrada ?? dataCancelamento ?? dataEmissao)?.slice(0, 7);
      if (!month) throw new Error(`Data ausente na linha ${rowNumber} da série R.`);
      const signature = fingerprint(row);
      if (!seenSeriesR.has(signature)) {
        seenSeriesR.add(signature);
        seriesRLines.push({
          id: `${month}|${signature}`, month, filial, dataEntrada, dataEmissao, dataCancelamento,
          documento, serie: "R", cliente: at(row, "Cli/Forn."), cfop: at(row, "Cod. Fiscal"),
          item: at(row, "Código Item"), produto: at(row, "Cod. Produto"),
          icms: cents(at(row, "Valor ICMS"), "Valor ICMS", rowNumber),
        });
      }
      if (hasSftDate(cancel)) canceled.push(row);
      continue;
    }
    if (hasSftDate(cancel)) { canceled.push(row); continue; }
    const filial = at(row, "Filial");
    if (!branchNames[filial]) throw new Error(`Filial desconhecida: ${filial}.`);
    if (!at(row, "Doc. Fiscal")) throw new Error(`Documento fiscal vazio na linha ${rowNumber}.`);
    const dataEntrada = isoDate(at(row, "Data Entrada"), "Data Entrada", rowNumber, true)!;
    const month = dataEntrada.slice(0, 7);
    if (fiscalMonth && fiscalMonth !== month) throw new Error("A apuração exige uma SFT de um único mês de entrada por envio.");
    fiscalMonth = month;
    const cfop = at(row, "Cod. Fiscal");
    const direction = /^[12]/.test(cfop) ? "Entradas" : /^[56]/.test(cfop) ? "Saídas" : null;
    if (!direction) throw new Error(`Código fiscal inválido na linha ${rowNumber}: ${cfop || "em branco"}.`);
    const signature = fingerprint(row);
    if (seen.has(signature)) { fiscalDuplicates += 1; continue; }
    seen.add(signature);
    const key = `${filial}|${direction}|${cfop}`;
    const summary = aggregates.get(key) ?? {
      month, filial, direction, cfop, lines: 0, accounting: 0, icmsBase: 0,
      icms: 0, icmsExempt: 0, icmsOther: 0, icmsComplement: 0, ipiBase: 0, ipi: 0,
    };
    const values = {
      accounting: cents(at(row, "Vlr Contábil"), "Vlr Contábil", rowNumber),
      icmsBase: cents(at(row, "Base ICMS"), "Base ICMS", rowNumber),
      icms: cents(at(row, "Valor ICMS"), "Valor ICMS", rowNumber),
      icmsExempt: cents(at(row, "Vlr Isen ICM"), "Vlr Isen ICM", rowNumber),
      icmsOther: cents(at(row, "Vlr Out ICMS"), "Vlr Out ICMS", rowNumber),
      icmsComplement: cents(at(row, "Vlr ICMS Com"), "Vlr ICMS Com", rowNumber),
      ipiBase: cents(at(row, "Vlr Base IPI"), "Vlr Base IPI", rowNumber),
      ipi: cents(at(row, "Valor IPI"), "Valor IPI", rowNumber),
    };
    summary.lines += 1;
    for (const property of Object.keys(values) as (keyof typeof values)[]) summary[property] += values[property];
    aggregates.set(key, summary);
    fiscalLines.push({
      id: `${month}|${signature}`,
      month,
      sourceRow: rowNumber,
      filial,
      direction,
      dataEntrada,
      dataEmissao: isoDate(at(row, "Data Emissão"), "Data Emissão", rowNumber, false),
      dataSaida: saidaColumn ? isoDate(at(row, saidaColumn), saidaColumn, rowNumber, false) : null,
      documento: at(row, "Doc. Fiscal"),
      serie: at(row, "Série NF"),
      cliente: at(row, "Cli/Forn."),
      loja: at(row, "Codigo loja"),
      uf: at(row, "Estado Ref"),
      cfop,
      item: at(row, "Código Item"),
      produto: at(row, "Cod. Produto"),
      quantidade: decimalValue(at(row, "Quantidade"), "Quantidade", rowNumber),
      chaveNfe: columns.has("Chave Nfe") ? at(row, "Chave Nfe") : "",
      observacao: at(row, "Obs Liv. Fis"),
      ...values,
    });
    fiscalRows += 1;
  }
  if (!sourceRows) throw new Error("A SFT está sem linhas de dados.");
  const cancellation = canceled.length
    ? parseSft(new TextEncoder().encode([csvLine(header), ...canceled.map(csvLine)].join("\r\n")).buffer, branchNames, existing)
    : { records: [], sourceRows: 0, inserted: 0, updated: 0, duplicatesRemoved: 0 };
  return { cancellation, fiscal: [...aggregates.values()], fiscalLines, seriesRLines, fiscalMonth, fiscalRows, fiscalDuplicates, seriesRRows: seriesRLines.length, sourceRows };
}

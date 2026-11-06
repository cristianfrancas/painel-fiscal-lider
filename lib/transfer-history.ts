import type { FiscalLine } from "@/lib/parse-unified-sft";
import { consolidateTransferDocuments, datedDocumentIdentity, normalizeCfop, validNfeKey, type TransferCfops, type TransferDocument } from "@/lib/transfers";

export const HISTORY_COLUMNS = ["Linha SFT", "Assinatura", "Filial", "Data Entrada", "Data Emissão", "Data Saída", "Doc. Fiscal", "Série NF", "Cod. Fiscal", "Vlr Contábil", "Data Cancel", "Código Item", "Chave Nfe"] as const;
export const HISTORY_EXCLUDED_BRANCHES = new Set(["0106", "0109"]);
export type TransferHistoryInfo = { filename: string; importedAt: string; sourceRows: number; transferRows: number; documents: number; months: string[] };
export type HistoryMonth = { documents: TransferDocument[]; branches: string[] };

function* csvRows(input: string): Generator<string[]> {
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && !field) quoted = true;
    else if (char === ";") { row.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(field); if (row.some((value) => value.trim())) yield row;
      row = []; field = "";
    } else field += char;
  }
  if (quoted) throw new Error("CSV histórico incompleto: campo entre aspas não fechado.");
  row.push(field); if (row.some((value) => value.trim())) yield row;
}

function date(value: string, label: string, line: number, required: boolean): string | null {
  if (!/\d/.test(value)) { if (required) throw new Error(`${label} vazia na linha ${line}.`); return null; }
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value) ?? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error(`${label} inválida na linha ${line}.`);
  const iso = value.includes("-");
  const year = Number(match[iso ? 1 : 3]), month = Number(match[2]), day = Number(match[iso ? 3 : 1]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) throw new Error(`${label} inválida na linha ${line}.`);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function cents(value: string, line: number): number {
  const clean = value.trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(clean)) throw new Error(`Vlr Contábil inválido na linha ${line}.`);
  const amount = Math.round(Number(clean) * 100);
  if (!Number.isSafeInteger(amount)) throw new Error(`Vlr Contábil fora do limite na linha ${line}.`);
  return amount;
}

export function parseTransferHistory(input: string, cfops: TransferCfops, knownBranches: Set<string>): {
  months: Map<string, HistoryMonth>; canceledKeys: string[]; canceledDocuments: string[]; sourceRows: number; transferRows: number; documents: number;
} {
  const iterator = csvRows(input.replace(/^\uFEFF/, ""));
  const header = iterator.next().value;
  if (!header || HISTORY_COLUMNS.some((name, index) => header[index]?.trim() !== name)) throw new Error("Cabeçalho da base histórica inválido.");
  const selected = new Set([...cfops.incoming, ...cfops.outgoing].map(normalizeCfop));
  const incoming = new Set(cfops.incoming.map(normalizeCfop));
  const rowsByMonth = new Map<string, FiscalLine[]>();
  const canceledKeys = new Set<string>(), canceledDocuments = new Set<string>(), seen = new Set<string>();
  let sourceRows = 0, transferRows = 0;
  for (const row of iterator) {
    if (row.length !== HISTORY_COLUMNS.length) throw new Error(`Número de colunas inválido no registro histórico ${sourceRows + 1}.`);
    const [source, signature, filial, entrada, emissao, saida, documento, serie, rawCfop, valor, cancel, item, chave] = row.map((value) => value.trim());
    const sourceRow = Number(source);
    if (!Number.isSafeInteger(sourceRow) || sourceRow < 2 || !/^[a-f0-9]{16}$/i.test(signature)) throw new Error(`Identificação inválida no registro histórico ${sourceRows + 1}.`);
    sourceRows = Math.max(sourceRows, sourceRow - 1);
    // Estas filiais não geram saídas próprias no histórico, mas suas entradas
    // continuam disponíveis para conciliar as saídas das demais filiais.
    if (HISTORY_EXCLUDED_BRANCHES.has(filial) && !incoming.has(normalizeCfop(rawCfop))) continue;
    if (!knownBranches.has(filial)) throw new Error(`Filial ${filial} não cadastrada na linha ${sourceRow}.`);
    if (!documento || !serie) throw new Error(`NF ou série vazia na linha ${sourceRow}.`);
    const emissionDate = date(emissao, "Data Emissão", sourceRow, false);
    if (/\d/.test(cancel)) {
      date(cancel, "Data Cancel", sourceRow, true);
      const identity = datedDocumentIdentity(filial, serie, documento, emissionDate);
      if (identity) canceledDocuments.add(identity);
      if (validNfeKey(chave)) canceledKeys.add(chave);
      continue;
    }
    const cfop = normalizeCfop(rawCfop);
    if (!selected.has(cfop) || serie.toUpperCase() === "R") continue;
    const dataEntrada = date(entrada, "Data Entrada", sourceRow, true)!;
    const dataSaida = date(saida, "Data Saída", sourceRow, false);
    const direction = /^[12]/.test(cfop) ? "Entradas" : "Saídas";
    const month = dataEntrada.slice(0, 7);
    if (seen.has(signature)) continue;
    seen.add(signature);
    const line: FiscalLine = {
      id: `${month}|${signature}`, month, sourceRow, filial, direction, dataEntrada, dataEmissao: emissionDate, dataSaida,
      documento, serie, cliente: "", loja: "", uf: "", cfop, item, produto: "", quantidade: 0,
      chaveNfe: chave, observacao: "", accounting: cents(valor, sourceRow), icmsBase: 0, icms: 0,
      icmsExempt: 0, icmsOther: 0, icmsComplement: 0, ipiBase: 0, ipi: 0,
    };
    const list = rowsByMonth.get(month) ?? []; list.push(line); rowsByMonth.set(month, list);
  }
  const months = new Map<string, HistoryMonth>();
  for (const [month, lines] of rowsByMonth) {
    const included = lines;
    if (!included.length) continue;
    transferRows += included.length;
    months.set(month, { documents: consolidateTransferDocuments(included, cfops),
      branches: [...new Set(included.map((line) => line.filial))].sort() });
  }
  if (!transferRows) throw new Error("A SFT histórica não contém CFOPs de transferência ativos.");
  return { months, canceledKeys: [...canceledKeys], canceledDocuments: [...canceledDocuments], sourceRows, transferRows,
    documents: [...months.values()].reduce((sum, value) => sum + value.documents.length, 0) };
}

export function mergeTransferDocuments(live: TransferDocument[], history: TransferDocument[]): TransferDocument[] {
  const identity = (doc: TransferDocument) => `${doc.direction}|${doc.filial}|${doc.serie.replace(/^0+(?=\d)/, "")}|${doc.documento.replace(/^0+(?=\d)/, "")}|${doc.dataEmissao ?? ""}`;
  const merged = new Map(history.map((doc) => [identity(doc), doc]));
  for (const doc of live) merged.set(identity(doc), doc);
  return [...merged.values()];
}

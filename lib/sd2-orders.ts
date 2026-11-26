import type { ModalityError } from "@/lib/modality-errors";

export type Sd2OrderRecord = {
  key: string;
  lookupKey: string;
  filial: string;
  serie: string;
  numero: string;
  pedido: string;
};

export type Sd2ImportInfo = {
  importId: string;
  filename: string;
  importedAt: string;
  sourceRows: number;
  records: number;
  documents: number;
};

export type Sd2OrderContext = {
  import: Sd2ImportInfo | null;
  apiUpdatedAt: string | null;
  apiFailures: string[];
  ordersByDocument: Record<string, string[]>;
  sellersByDocument: Record<string, { code: string; name: string }[]>;
};

export type ModalityScript = {
  filial: string;
  branchName: string;
  orders: string[];
  documents: string[];
  missingDocuments: string[];
  text: string;
};

export class Sd2CsvError extends Error {}

function normalizeHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]/g, "");
}

function normalizeIdentifier(value: string, width: number): string {
  const compact = value.trim().replace(/\s+/g, "").toUpperCase();
  if (!/^\d+$/.test(compact)) return compact;
  const significant = compact.replace(/^0+(?=\d)/, "");
  return significant.padStart(width, "0");
}

export function sd2LookupKey(filial: string, serie: string, numero: string): string {
  return `${normalizeIdentifier(filial, 4)}|${serie.trim().toUpperCase()}|${normalizeIdentifier(numero, 9)}`;
}

function parseDelimitedRow(line: string): string[] {
  const cells: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index <= line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if ((character === ";" && !quoted) || index === line.length) {
      cells.push(value);
      value = "";
    } else value += character;
  }
  return cells;
}

function selectedFields(line: string, indexes: number[]): string[] {
  const wanted = new Map(indexes.map((column, position) => [column, position]));
  const result = indexes.map(() => "");
  const lastColumn = Math.max(...indexes);
  let column = 0;
  let value = "";
  let quoted = false;
  for (let index = 0; index <= line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if ((character === ";" && !quoted) || index === line.length) {
      const position = wanted.get(column);
      if (position !== undefined) result[position] = value;
      if (column >= lastColumn) break;
      column += 1;
      value = "";
    } else value += character;
  }
  return result;
}

function* csvLines(text: string): Generator<string> {
  let start = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index !== text.length && text[index] !== "\n") continue;
    let end = index;
    if (end > start && text[end - 1] === "\r") end -= 1;
    yield text.slice(start, end);
    start = index + 1;
  }
}

function decodeCsv(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const utf8Bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return new TextDecoder(utf8Bom ? "utf-8" : "windows-1252").decode(bytes);
}

export function parseSd2Csv(buffer: ArrayBuffer): { records: Sd2OrderRecord[]; sourceRows: number; documents: number; skippedRows: number } {
  const lines = csvLines(decodeCsv(buffer));
  let header: string[] | null = null;
  let headerLine = 0;
  let lineNumber = 0;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const next = lines.next();
    if (next.done) break;
    const line = next.value;
    lineNumber += 1;
    const candidate = parseDelimitedRow(line);
    const names = new Set(candidate.map(normalizeHeader));
    if (["filial", "nodopedido", "numdocto", "serie"].every((name) => names.has(name))) {
      header = candidate;
      headerLine = lineNumber;
      break;
    }
  }
  if (!header) throw new Sd2CsvError("Não encontrei na SD2 as colunas Filial, No do Pedido, Num. Docto. e Serie.");

  const normalized = header.map(normalizeHeader);
  const columnIndexes = ["filial", "nodopedido", "numdocto", "serie"].map((name) => normalized.indexOf(name));
  const records = new Map<string, Sd2OrderRecord>();
  const documents = new Set<string>();
  let sourceRows = 0;
  let skippedRows = 0;
  for (const line of lines) {
    lineNumber += 1;
    if (lineNumber <= headerLine || !line.trim()) continue;
    sourceRows += 1;
    const [rawFilial, rawPedido, rawNumero, rawSerie] = selectedFields(line, columnIndexes);
    const filial = normalizeIdentifier(rawFilial, 4);
    const pedido = normalizeIdentifier(rawPedido, 6);
    const numero = normalizeIdentifier(rawNumero, 9);
    const serie = rawSerie.trim().toUpperCase();
    if (!filial || !pedido || !numero || !serie) { skippedRows += 1; continue; }
    if (serie !== "R") continue;
    const lookupKey = sd2LookupKey(filial, serie, numero);
    const key = `${lookupKey}|${pedido}`;
    records.set(key, { key, lookupKey, filial, serie, numero, pedido });
    documents.add(lookupKey);
  }
  if (!records.size) throw new Sd2CsvError("A SD2 não possui linhas válidas com filial, nota, série e pedido.");
  return { records: [...records.values()], sourceRows, documents: documents.size, skippedRows };
}

function joinPtBr(values: string[]): string {
  if (values.length < 2) return values[0] ?? "";
  if (values.length === 2) return `${values[0]} e ${values[1]}`;
  return `${values.slice(0, -1).join(", ")} e ${values.at(-1)}`;
}

function scriptMonth(month: string): string {
  const [year, value] = month.split("-");
  const names = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const name = names[Number(value) - 1];
  return name && /^\d{4}$/.test(year) ? `${name}/${year}` : month;
}

export function buildModalityScripts(
  alerts: ModalityError[],
  ordersByDocument: Record<string, string[]>,
  branches: Record<string, string>,
  month: string,
): ModalityScript[] {
  const groups = new Map<string, { documents: Set<string>; orders: Set<string>; missing: Set<string> }>();
  for (const alert of alerts.filter((item) => item.month === month)) {
    const group = groups.get(alert.filial) ?? { documents: new Set<string>(), orders: new Set<string>(), missing: new Set<string>() };
    const document = `${normalizeIdentifier(alert.documento, 9)}/${alert.serie.toUpperCase()}`;
    const orders = ordersByDocument[sd2LookupKey(alert.filial, alert.serie, alert.documento)] ?? [];
    group.documents.add(document);
    if (!orders.length) group.missing.add(document);
    else orders.forEach((pedido) => group.orders.add(normalizeIdentifier(pedido, 6)));
    groups.set(alert.filial, group);
  }

  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([filial, group]) => {
    const orders = [...group.orders].sort();
    const documents = [...group.documents].sort();
    const missingDocuments = [...group.missing].sort();
    const orderPlural = orders.length !== 1;
    const documentPlural = documents.length !== 1;
    const text = missingDocuments.length ? "" : [
      "Bom dia,",
      "",
      `Estou realizando o fechamento fiscal referente ao mês de ${scriptMonth(month)} e identifiquei uma inconsistência no faturamento.`,
      "",
      orderPlural
        ? `Os pedidos ${joinPtBr(orders)} foram emitidos na série “R”, porém tratam-se de pedidos MOD 1, que deveriam ter sido emitidos na série “2”.`
        : `O pedido ${orders[0]} foi emitido na série “R”, porém trata-se de um pedido MOD 1, que deveria ter sido emitido na série “2”.`,
      "",
      documentPlural
        ? `Precisamos regularizar essa situação. Dessa forma, solicito a exclusão dos documentos e a emissão correta dos mesmos. @financeiro poderia retirar a baixa, por favor, das notas ${joinPtBr(documents)}?`
        : `Precisamos regularizar essa situação. Dessa forma, solicito a exclusão do documento e a emissão correta do mesmo. @financeiro poderia retirar a baixa, por favor, da nota ${documents[0]}?`,
      "",
      "Reforçando a parametrização correta:",
      "MOD 1 e MOD 3 → Série “2”",
      "MOD 2 → Série “R”",
    ].join("\n");
    return { filial, branchName: branches[filial] ?? filial, orders, documents, missingDocuments, text };
  });
}

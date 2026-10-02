export type NfeKeyRecord = { key: string; filial: string; serie: string; numero: string; chave: string };

export class NfeKeyError extends Error {}

export function normalizeNumber(value: string): string {
  const clean = value.trim().replace(/^'|^="|"$/g, "");
  if (!/^\d+$/.test(clean)) return "";
  return clean.replace(/^0+(?=\d)/, "");
}

export function nfeKeyId(filial: string, serie: string, numero: string): string {
  return `${filial}|${normalizeNumber(serie)}|${normalizeNumber(numero)}`;
}

export function validNfeKey(chave: string): boolean {
  if (!/^\d{44}$/.test(chave) || chave.slice(20, 22) !== "55") return false;
  let sum = 0;
  for (let i = 42, weight = 2; i >= 0; i -= 1, weight = weight === 9 ? 2 : weight + 1) sum += Number(chave[i]) * weight;
  const remainder = sum % 11;
  return Number(chave[43]) === (remainder < 2 ? 0 : 11 - remainder);
}

function text(bytes: ArrayBuffer): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

function* rows(input: string, delimiter: string): Generator<string[]> {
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
    else if (char === delimiter) { row.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((value) => value.trim())) yield row;
      row = []; field = "";
    } else field += char;
  }
  if (quoted) throw new NfeKeyError("O CSV termina dentro de um campo entre aspas.");
  row.push(field);
  if (row.some((value) => value.trim())) yield row;
}

function headerName(value: string): string {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function columnIndex(header: string[], names: string[]): number {
  return header.findIndex((name) => names.includes(headerName(name)));
}

export function parseNfeKeyCsv(bytes: ArrayBuffer, branches: Record<string, string>): NfeKeyRecord[] {
  const input = text(bytes).replace(/^\uFEFF/, "");
  const first = input.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", ",", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const iterator = rows(input, delimiter);
  let header: string[] | undefined;
  let headerLine = 0;
  for (let line = 1; line <= 20; line += 1) {
    const candidate = iterator.next().value as string[] | undefined;
    if (!candidate) break;
    if (columnIndex(candidate, ["filial", "codfilial", "codigofilial", "empresa", "estabelecimento"]) >= 0 &&
        columnIndex(candidate, ["chave", "chavenfe", "chaveacesso", "chavedeacesso", "chavedeacessonfe"]) >= 0) {
      header = candidate;
      headerLine = line;
      break;
    }
  }
  if (!header) throw new NfeKeyError("Não encontrei o cabeçalho com Filial e Chave NFe no CSV.");
  const filialColumn = columnIndex(header, ["filial", "codfilial", "codigofilial", "empresa", "estabelecimento"]);
  const numeroColumn = columnIndex(header, ["nf", "nnf", "numero", "numeronf", "numerodanf", "numerodanota", "numeronota", "notafiscal", "docfiscal", "documento"]);
  const serieColumn = columnIndex(header, ["serie", "serienf", "seriedocto", "seriedocumento"]);
  const chaveColumn = columnIndex(header, ["chave", "chavenfe", "chaveacesso", "chavedeacesso", "chavedeacessonfe"]);
  if ([filialColumn, numeroColumn, serieColumn, chaveColumn].some((index) => index < 0)) {
    throw new NfeKeyError("O CSV precisa das colunas Filial, NF, Série e Chave. Envie o modelo para ajustarmos nomes diferentes.");
  }
  const names = new Map(Object.entries(branches).map(([code, name]) => [headerName(name), code]));
  const found = new Map<string, NfeKeyRecord>();
  let line = headerLine;
  for (const row of iterator) {
    line += 1;
    const chave = (row[chaveColumn] ?? "").trim().replace(/^'|^="|"$/g, "");
    // O relatório SF2 também contém notas sem chave; só as NF-e com chave alimentam o banco.
    if (!chave) continue;
    const rawFilial = row[filialColumn]?.trim() ?? "";
    const candidateCode = rawFilial.match(/^(\d{3,4})(?:\D|$)/)?.[1].padStart(4, "0") ?? "";
    const filial = branches[rawFilial] ? rawFilial : branches[candidateCode] ? candidateCode : names.get(headerName(rawFilial)) ?? "";
    const serie = normalizeNumber(row[serieColumn] ?? "");
    const numero = normalizeNumber(row[numeroColumn] ?? "");
    if (!filial || !serie || !numero || !validNfeKey(chave)) throw new NfeKeyError(`Filial, NF, série ou chave inválida na linha ${line}.`);
    if (normalizeNumber(chave.slice(22, 25)) !== serie || normalizeNumber(chave.slice(25, 34)) !== numero) {
      throw new NfeKeyError(`A chave da linha ${line} não corresponde à série e ao número da NF.`);
    }
    const key = nfeKeyId(filial, serie, numero);
    const previous = found.get(key);
    if (previous && previous.chave !== chave) throw new NfeKeyError(`Há duas chaves diferentes para a mesma filial, série e NF (linha ${line}).`);
    found.set(key, { key, filial, serie, numero, chave });
  }
  if (!found.size) throw new NfeKeyError("O CSV não contém chaves de NF-e.");
  return [...found.values()];
}

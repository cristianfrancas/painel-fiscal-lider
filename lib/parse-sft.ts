import type { Cancellation } from "@/lib/dashboard";

const required = [
  "Filial", "Data Entrada", "Data Emissão", "Doc. Fiscal", "Série NF",
  "Cli/Forn.", "Codigo loja", "Estado Ref", "Cod. Fiscal", "Vlr Contábil",
  "Base ICMS", "Valor ICMS", "Valor IPI", "Data Cancel", "Quantidade",
  "Vlr Total", "Valor PIS", "Valor COFINS", "Obs Liv. Fis",
  "Cod. Produto", "Código Item",
];

function csvRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") {
      quoted = true;
    } else if (char === ";") {
      row.push(field); field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((value) => value.trim())) rows.push(row);
      row = []; field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("O CSV termina dentro de um campo entre aspas.");
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function isoDate(value: string, label: string, key: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  let year: number, month: number, day: number;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (br) { day = Number(br[1]); month = Number(br[2]); year = Number(br[3]); }
  else if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
  else throw new Error(`Data inválida em ${label} da NF ${key}: ${raw}`);
  const result = new Date(Date.UTC(year, month - 1, day));
  if (result.getUTCFullYear() !== year || result.getUTCMonth() + 1 !== month || result.getUTCDate() !== day) {
    throw new Error(`Data inválida em ${label} da NF ${key}: ${raw}`);
  }
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
}

function decimal(value: string, field: string, key: string): number {
  const normalized = value.trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  if (!normalized) return 0;
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    throw new Error(`Número inválido em ${field} da NF ${key}: ${value}`);
  }
  const result = Number(normalized);
  if (!Number.isFinite(result)) throw new Error(`Número fora do limite em ${field} da NF ${key}.`);
  return result;
}

function money(value: string, field: string, key: string): number {
  return Math.round(decimal(value, field, key) * 100);
}

export function parseSft(
  bytes: ArrayBuffer,
  branchNames: Record<string, string>,
  existing: Map<string, Cancellation>,
): { records: Cancellation[]; sourceRows: number; inserted: number; updated: number; duplicatesRemoved: number } {
  let input: string;
  try { input = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { input = new TextDecoder("windows-1252").decode(bytes); }
  const allRows = csvRows(input.replace(/^\uFEFF/, ""));
  const headerAt = allRows.findIndex((row) => row[0]?.trim() === "Filial" && row.includes("Data Entrada"));
  if (headerAt < 0) throw new Error("Cabeçalho da SFT não encontrado. Envie o CSV original da SFT.");
  const header = allRows[headerAt].map((value) => value.trim());
  const index = new Map(header.map((name, i) => [name, i]));
  const missing = required.filter((name) => !index.has(name));
  if (missing.length) throw new Error(`A SFT não contém as colunas: ${missing.join(", ")}.`);
  const rows = allRows.slice(headerAt + 1);
  if (!rows.length) throw new Error("A SFT está sem linhas de dados.");
  if (rows.some((row) => row.length !== header.length)) {
    throw new Error("Há linhas com número de colunas diferente do cabeçalho da SFT.");
  }
  const at = (row: string[], name: string) => row[index.get(name)!].trim();
  const groups = new Map<string, string[][]>();
  let duplicatesRemoved = 0;
  for (const row of rows) {
    const filial = at(row, "Filial");
    const serie = at(row, "Série NF");
    const documento = at(row, "Doc. Fiscal");
    if (!filial || !serie || !documento) throw new Error("Há linha sem filial, série ou documento fiscal.");
    if (!branchNames[filial]) throw new Error(`Filial desconhecida: ${filial}.`);
    const key = `${filial}|${serie}|${documento}`;
    const group = groups.get(key) ?? [];
    const itemNumber = at(row, "Código Item");
    const duplicate = itemNumber
      ? group.find((item) => at(item, "Código Item") === itemNumber)
      : group.find((item) => item.every((value, i) => value === row[i]));
    if (duplicate) {
      if (duplicate.some((value, i) => value !== row[i])) {
        throw new Error(`Linhas divergentes para o item ${itemNumber} da NF ${key}.`);
      }
      duplicatesRemoved += 1;
      continue;
    }
    group.push(row);
    groups.set(key, group);
  }
  const records: Cancellation[] = [];
  let inserted = 0;
  let updated = 0;
  for (const [key, group] of groups) {
    const first = group[0];
    const consistent = ["Filial", "Doc. Fiscal", "Série NF", "Data Entrada", "Data Emissão", "Data Cancel", "Cli/Forn.", "Codigo loja", "Estado Ref"];
    for (const field of consistent) {
      if (group.some((row) => at(row, field) !== at(first, field))) {
        throw new Error(`Dados divergentes em ${field} da NF ${key}.`);
      }
    }
    const filial = at(first, "Filial");
    const canceled = isoDate(at(first, "Data Cancel"), "Data Cancel", key);
    if (!canceled) throw new Error(`NF ${key} sem data de cancelamento.`);
    const nfeKeys = index.has("Chave Nfe")
      ? [...new Set(group.map((row) => at(row, "Chave Nfe")).filter(Boolean))]
      : [];
    if (nfeKeys.length > 1) throw new Error(`Chaves NF-e divergentes na NF ${key}.`);
    const prior = existing.get(key);
    if (prior) updated += 1; else inserted += 1;
    const sumMoney = (field: string) => group.reduce((n, row) => n + money(at(row, field), field, key), 0) / 100;
    const orderedItems = [...group].sort((a, b) =>
      Number(at(a, "Código Item")) - Number(at(b, "Código Item")) ||
      at(a, "Código Item").localeCompare(at(b, "Código Item")));
    records.push({
      status: prior?.status ?? "Sim",
      filial,
      nomeFilial: branchNames[filial],
      filialExibicao: `${filial} ${branchNames[filial]}`,
      documento: at(first, "Doc. Fiscal"),
      serie: at(first, "Série NF"),
      dataEntrada: isoDate(at(first, "Data Entrada"), "Data Entrada", key),
      dataEmissao: isoDate(at(first, "Data Emissão"), "Data Emissão", key),
      dataCancelamento: canceled,
      mes: canceled.slice(0, 7),
      cliente: at(first, "Cli/Forn."),
      loja: at(first, "Codigo loja"),
      uf: at(first, "Estado Ref"),
      cfops: [...new Set(group.map((row) => at(row, "Cod. Fiscal")).filter(Boolean))].sort().join(", "),
      qtdItens: group.length,
      quantidade: group.reduce((n, row) => n + decimal(at(row, "Quantidade"), "Quantidade", key), 0),
      valorCancelado: sumMoney("Vlr Contábil"),
      baseIcms: sumMoney("Base ICMS"),
      valorIcms: sumMoney("Valor ICMS"),
      valorIpi: sumMoney("Valor IPI"),
      valorPis: sumMoney("Valor PIS"),
      valorCofins: sumMoney("Valor COFINS"),
      valorCsll: index.has("Valor CSLL") ? sumMoney("Valor CSLL") : header[104] ? group.reduce((n, row) => n + money(row[104], header[104], key), 0) / 100 : 0,
      valorTotalItens: sumMoney("Vlr Total"),
      observacao: [...new Set(group.map((row) => at(row, "Obs Liv. Fis")).filter(Boolean))].sort().join("; "),
      chave: key,
      chaveNfe: nfeKeys[0] ?? prior?.chaveNfe ?? "",
      codigosItens: [...new Set(group.map((row) => at(row, "Cod. Produto")).filter(Boolean))].sort(),
      itensDetalhe: orderedItems.map((row) => ({
        numero: at(row, "Código Item"),
        codigo: at(row, "Cod. Produto"),
      })),
    });
  }
  return { records, sourceRows: rows.length, inserted, updated, duplicatesRemoved };
}

import { unzipSync, strFromU8 } from "fflate";
import { CRM_HEADERS, type CrmRow } from "@/lib/crm-analytics";

function normalizeHeader(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function colNumber(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "";
  let number = 0;
  for (const letter of letters) number = number * 26 + letter.charCodeAt(0) - 64;
  return number - 1;
}

function xlsxRows(bytes: Uint8Array): string[][] {
  const files = unzipSync(bytes);
  const sheet = files["xl/worksheets/sheet1.xml"];
  if (!sheet) throw new Error("A primeira aba da planilha não foi encontrada.");
  const parser = new DOMParser();
  const shared = files["xl/sharedStrings.xml"];
  const strings = shared ? [...parser.parseFromString(strFromU8(shared), "application/xml").getElementsByTagName("si")]
    .map((node) => [...node.getElementsByTagName("t")].map((part) => part.textContent ?? "").join("")) : [];
  const document = parser.parseFromString(strFromU8(sheet), "application/xml");
  if (document.getElementsByTagName("parsererror").length) throw new Error("O arquivo XLSX está inválido.");
  return [...document.getElementsByTagName("row")].map((row) => {
    const values: string[] = [];
    for (const cell of [...row.getElementsByTagName("c")]) {
      const column = colNumber(cell.getAttribute("r") ?? "");
      if (column < 0 || column > 100) continue;
      const type = cell.getAttribute("t") ?? "";
      const raw = cell.getElementsByTagName("v")[0]?.textContent ?? "";
      values[column] = type === "s" ? strings[Number(raw)] ?? "" : type === "inlineStr"
        ? [...cell.getElementsByTagName("t")].map((node) => node.textContent ?? "").join("") : raw;
    }
    return values;
  });
}

function parseAmount(value: string, name: string, line: number): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  const text = trimmed.includes(",") ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed;
  const amount = Number(text);
  if (!Number.isFinite(amount)) throw new Error(`${name} inválido na linha ${line}.`);
  return amount;
}

export async function parseCrmWorkbook(file: File): Promise<{ month: string; rows: CrmRow[] }> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Escolha uma planilha XLSX REP001 ou do modelo Base dados.");
  if (file.size > 20 * 1024 * 1024) throw new Error("A planilha excede 20 MB.");
  const all = xlsxRows(new Uint8Array(await file.arrayBuffer()));
  const expected = CRM_HEADERS.map(normalizeHeader);
  const aliases = expected.map((name) => name === "cpfcnpj" ? ["cpfcnpj", "cpfecnpj", "cgc"] : [name]);
  const headerIndex = all.findIndex((row) => {
    const names = row.map((value) => normalizeHeader(value ?? ""));
    return aliases.every((accepted) => accepted.some((name) => names.includes(name)));
  });
  if (headerIndex < 0) throw new Error("As colunas obrigatórias do CRM não foram encontradas. Envie o REP001 ou o modelo Base dados.");
  const names = all[headerIndex].map((value) => normalizeHeader(value ?? ""));
  const columns = aliases.map((accepted) => names.findIndex((name) => accepted.includes(name)));
  const rows: CrmRow[] = [];
  let month = "";
  for (let index = headerIndex + 1; index < all.length; index++) {
    const raw = all[index];
    const value = (column: number) => raw[columns[column]] ?? "";
    if (!value(0).trim()) continue;
    const current = value(6).replace(/\D/g, "");
    if (!/^20\d{4}$/.test(current) || Number(current.slice(4)) < 1 || Number(current.slice(4)) > 12) throw new Error(`Mês Ref inválido na linha ${index + 1}.`);
    if (month && current !== month) throw new Error("Envie uma planilha de um único mês por atualização.");
    month = current;
    const row: CrmRow = [
      value(0).trim(), value(1).trim(), value(2).trim(),
      value(3).trim(), value(4).trim(), value(5).trim(),
      value(7).trim(), parseAmount(value(8), "Frete", index + 1),
      parseAmount(value(9), "Total", index + 1), parseAmount(value(10), "Total C/ Frete", index + 1),
    ];
    if (!row[1] || !row[5] || !row[6]) throw new Error(`Cliente, documento ou vendedor ausente na linha ${index + 1}.`);
    if (Math.abs(row[7] + row[8] - row[9]) > 0.02) throw new Error(`Total C/ Frete não confere na linha ${index + 1}.`);
    rows.push(row);
  }
  if (!rows.length) throw new Error("A planilha não contém vendas.");
  return { month, rows };
}

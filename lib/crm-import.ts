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
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Escolha uma planilha XLSX como o modelo Base dados.");
  if (file.size > 20 * 1024 * 1024) throw new Error("A planilha excede 20 MB.");
  const all = xlsxRows(new Uint8Array(await file.arrayBuffer()));
  const expected = CRM_HEADERS.map(normalizeHeader);
  const headerIndex = all.findIndex((row) => expected.every((name, index) => normalizeHeader(row[index] ?? "") === name));
  if (headerIndex < 0) throw new Error("As 11 colunas do modelo Base dados não foram encontradas.");
  const rows: CrmRow[] = [];
  let month = "";
  for (let index = headerIndex + 1; index < all.length; index++) {
    const raw = all[index];
    if (!raw[0]?.trim()) continue;
    const current = (raw[6] ?? "").replace(/\D/g, "");
    if (!/^20\d{4}$/.test(current) || Number(current.slice(4)) < 1 || Number(current.slice(4)) > 12) throw new Error(`Mês Ref inválido na linha ${index + 1}.`);
    if (month && current !== month) throw new Error("Envie uma planilha de um único mês por atualização.");
    month = current;
    const row: CrmRow = [
      (raw[0] ?? "").trim(), (raw[1] ?? "").trim(), (raw[2] ?? "").trim(),
      (raw[3] ?? "").trim(), (raw[4] ?? "").trim(), (raw[5] ?? "").trim(),
      (raw[7] ?? "").trim(), parseAmount(raw[8] ?? "", "Frete", index + 1),
      parseAmount(raw[9] ?? "", "Total", index + 1), parseAmount(raw[10] ?? "", "Total C/ Frete", index + 1),
    ];
    if (!row[1] || !row[5] || !row[6]) throw new Error(`Cliente, documento ou vendedor ausente na linha ${index + 1}.`);
    if (Math.abs(row[7] + row[8] - row[9]) > 0.02) throw new Error(`Total C/ Frete não confere na linha ${index + 1}.`);
    rows.push(row);
  }
  if (!rows.length) throw new Error("A planilha não contém vendas.");
  return { month, rows };
}

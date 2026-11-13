/** Converts the read-only Fiscal Book API v1.1 rows to the existing SFT import contract. */
export type FiscalBookRow = {
  branch: string;
  entryDate: string;
  issueDate: string;
  invoice: string;
  series: string;
  partnerCode: string;
  partnerStore: string;
  state: string;
  cfop: string;
  bookNote: string;
  cancelDate: string;
  productCode: string;
  item: string;
  quantity: number;
  total: number;
  accountingValue: number;
  icmsBase: number;
  icms: number;
  icmsExempt: number;
  icmsOther: number;
  icmsComplementary: number;
  ipiBase: number;
  ipi: number;
  pis: number;
  cofins: number;
  csll: number;
  accessKey: string;
  deleted?: boolean;
};

const header = [
  "Filial", "Data Entrada", "Data Emissão", "Doc. Fiscal", "Série NF", "Cli/Forn.",
  "Codigo loja", "Estado Ref", "Cod. Fiscal", "Obs Liv. Fis", "Data Cancel",
  "Cod. Produto", "Código Item", "Quantidade", "Vlr Total", "Vlr Contábil",
  "Base ICMS", "Valor ICMS", "Vlr Isen ICM", "Vlr Out ICMS", "Vlr ICMS Com",
  "Vlr Base IPI", "Valor IPI", "Valor PIS", "Valor COFINS", "Valor CSLL", "Chave Nfe",
];

function date(value: string, field: string): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  const dashed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (compact || dashed) {
    const parts = compact ?? dashed!;
    return `${parts[1]}-${parts[2]}-${parts[3]}`;
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  throw new Error(`Data inválida da API em ${field}: ${raw}.`);
}

function decimal(value: number, field: string): string {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Valor inválido da API em ${field}.`);
  return String(value).replace(".", ",");
}

function field(value: string): string {
  const raw = String(value ?? "");
  return /[;"\r\n]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
}

export function fiscalBookRowsToSftCsv(rows: FiscalBookRow[]): ArrayBuffer {
  const lines = [header.join(";")];
  for (const row of rows) {
    if (row.deleted) continue;
    const values = [
      row.branch, date(row.entryDate, "entryDate"), date(row.issueDate, "issueDate"),
      row.invoice, row.series, row.partnerCode, row.partnerStore, row.state, row.cfop,
      row.bookNote, date(row.cancelDate, "cancelDate"), row.productCode, row.item,
      decimal(row.quantity, "quantity"), decimal(row.total, "total"),
      decimal(row.accountingValue, "accountingValue"), decimal(row.icmsBase, "icmsBase"),
      decimal(row.icms, "icms"), decimal(row.icmsExempt, "icmsExempt"),
      decimal(row.icmsOther, "icmsOther"), decimal(row.icmsComplementary, "icmsComplementary"),
      decimal(row.ipiBase, "ipiBase"), decimal(row.ipi, "ipi"), decimal(row.pis, "pis"),
      decimal(row.cofins, "cofins"), decimal(row.csll, "csll"), row.accessKey,
    ];
    if (!row.branch || !row.invoice || !row.series || !row.cfop) throw new Error("Linha da API sem filial, NF, série ou CFOP.");
    lines.push(values.map(field).join(";"));
  }
  return new TextEncoder().encode(lines.join("\r\n")).buffer;
}

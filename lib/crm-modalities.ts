import { canonicalCrmSeller } from "./crm-analytics.ts";
import type { FiscalBookRow } from "@/lib/sft-api-format";

export const MODALITIES_START = "202611";
export const MODALITY_BRANCH_NAMES: Record<string, string> = {
  "0101": "LIDER MATRIZ", "0102": "LIDER PORTO ALEGRE", "0103": "LIDER JOINVILLE",
  "0104": "LIDER CASCAVEL", "0105": "LIDER ITAJAI", "0106": "LIDER CAMPO GRANDE",
  "0107": "LIDER PONTA GROSSA", "0108": "LIDER CURITIBA", "0109": "LIDER TUBARAO",
  "0110": "LIDER SAO PAULO", "0111": "LIDER FLORIANOPOLIS", "0112": "LIDER LONDRINA",
};
export function modalityBranchesForCrmScope(crmBranches: string[]): string[] {
  if (!crmBranches.length) return Object.keys(MODALITY_BRANCH_NAMES);
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR").replace(/\s+/g, " ").trim();
  const permitted = new Set(crmBranches.map(normalize));
  return Object.entries(MODALITY_BRANCH_NAMES).filter(([, name]) => permitted.has(normalize(name))).map(([code]) => code);
}
export type Modality = "2" | "R";
export type ModalityHeader = {
  branch: string; invoice: string; series: string; issueDate: string; invoiceType?: string;
  customerCode?: string; customerStore?: string; customerName?: string; seller?: string; accessKey?: string; totalValue: number;
  deleted: boolean; cancelDate?: string;
};
export type ModalitySaleItem = {
  invoice: string; series: string; issueDate: string; customerCode: string; customerStore: string;
  cfop: string; sellerCode?: string; sellerName?: string; invoiceTotal: number; icms?: number;
};
export type SellerMonthlyModality = {
  code: string; name: string; modality1: number; modality2: number;
  value1: number; value2: number; rates: { rate: string; invoices: number; value: number }[];
  withoutRate: number;
};
export type BranchMonthlyModalities = {
  version: 4; month: string; branch: string; invoiceCount: number; sftRows: number;
  sellers: SellerMonthlyModality[]; documents: ModalityDocument[];
};
export type ModalityDocument = {
  branch: string; invoice: string; series: Modality; issueDate: string;
  customerCode: string; customerStore: string; customerName: string;
  sellerCode: string; sellerName: string; value: number; cfops: string[];
  rates: { rate: string; value: number }[]; accessKey: string;
};

const digits = (value: string) => String(value ?? "").replace(/\D/g, "");
const monthOf = (value: string) => digits(value).slice(0, 6);
const dayOf = (value: string) => digits(value).slice(0, 8);
const numberOf = (value: string) => digits(value).replace(/^0+(?=\d)/, "");
const seriesOf = (value: string): Modality | null => {
  const normalized = String(value ?? "").trim().toUpperCase();
  return normalized === "R" ? "R" : normalized.replace(/^0+(?=\d)/, "") === "2" ? "2" : null;
};
export function isSaleCfop(value: string, series?: Modality): boolean {
  const cfop = String(value ?? "").replace(/\D/g, "");
  // O Protheus identifica a venda da série R pelo código interno 599.
  if (series === "R" && cfop === "599") return true;
  const number = Number(cfop);
  return /^\d{4}$/.test(cfop) && (
    (number >= 5101 && number <= 5110) || (number >= 5401 && number <= 5405) ||
    (number >= 6101 && number <= 6110) || (number >= 6401 && number <= 6404) ||
    number === 5116 || number === 5117 || number === 6116 || number === 6117 ||
    number === 7101 || number === 7102
  );
}
const isFutureDelivery = (value: string) => ["5116", "5117", "6116", "6117"].includes(String(value ?? "").replace(/\D/g, ""));
const documentKey = (series: Modality, invoice: string, issueDate: string, customer: string, store: string) =>
  [series, numberOf(invoice), dayOf(issueDate), customer.trim(), store.trim()].join("|");

export function buildBranchMonthlyModalities(
  month: string, branch: string, headers: ModalityHeader[], sftRows: FiscalBookRow[],
  salesItems: ModalitySaleItem[], sellerNames: Map<string, string> = new Map(),
): BranchMonthlyModalities {
  if (!/^20\d{4}$/.test(month) || month < MODALITIES_START || !/^\d{4}$/.test(branch)) throw new Error("Período ou filial inválidos.");
  const invoices = new Map<string, ModalityHeader & { series: Modality }>();
  for (const header of headers) {
    const series = seriesOf(header.series);
    if (header.branch !== branch || !series || monthOf(header.issueDate) !== month ||
      (header.invoiceType && header.invoiceType.trim().toUpperCase() !== "N") ||
      header.deleted || Boolean(header.cancelDate?.trim()) ||
      !Number.isFinite(header.totalValue)) continue;
    invoices.set(documentKey(series, header.invoice, header.issueDate, header.customerCode ?? "", header.customerStore ?? ""), { ...header, series });
  }

  const taxedRemittances = new Set<string>();
  for (const row of sftRows) {
    const series = seriesOf(row.series);
    if (row.branch !== branch || !series || monthOf(row.issueDate) !== month ||
      String(row.movementType ?? "S").trim().toUpperCase() !== "S" ||
      (row.invoiceType && row.invoiceType.trim().toUpperCase() !== "N") ||
      row.deleted || Boolean(row.cancelDate?.trim()) || !isFutureDelivery(row.cfop) ||
      !(typeof row.icms === "number" && row.icms > 0)) continue;
    taxedRemittances.add(documentKey(series, row.invoice, row.issueDate, row.partnerCode ?? "", row.partnerStore ?? ""));
  }

  const saleItemsByDocument = new Map<string, { items: number; saleItems: number; saleValue: number; cfops: Set<string>; sellers: Map<string, { code: string; name: string; value: number }> }>();
  for (const item of salesItems) {
    const series = seriesOf(item.series);
    if (!series || monthOf(item.issueDate) !== month || !Number.isFinite(item.invoiceTotal)) continue;
    const key = documentKey(series, item.invoice, item.issueDate, item.customerCode, item.customerStore);
    if (!invoices.has(key)) continue;
    const current = saleItemsByDocument.get(key) ?? { items: 0, saleItems: 0, saleValue: 0, cfops: new Set<string>(), sellers: new Map() };
    current.items += 1;
    if (isSaleCfop(item.cfop, series) && (!isFutureDelivery(item.cfop) ||
      (typeof item.icms === "number" && item.icms > 0) || taxedRemittances.has(key))) {
      current.cfops.add(item.cfop);
      current.saleItems += 1;
      current.saleValue += item.invoiceTotal;
      const code = String(item.sellerCode ?? "").trim();
      const name = String(item.sellerName ?? "").trim();
      const sellerKey = code || name || "__SEM_VENDEDOR__";
      const found = current.sellers.get(sellerKey) ?? { code, name, value: 0 };
      found.value += item.invoiceTotal;
      if (!found.name && name) found.name = name;
      current.sellers.set(sellerKey, found);
    }
    saleItemsByDocument.set(key, current);
  }

  const ratesByDocument = new Map<string, Map<string, number>>();
  const keysByDocument = new Map<string, Set<string>>();
  for (const row of sftRows) {
    const series = seriesOf(row.series);
    if (row.branch !== branch || !series || monthOf(row.issueDate) !== month ||
      String(row.movementType ?? "S").trim().toUpperCase() !== "S" ||
      (row.invoiceType && row.invoiceType.trim().toUpperCase() !== "N") ||
      row.deleted || Boolean(row.cancelDate?.trim())) continue;
    const key = documentKey(series, row.invoice, row.issueDate, row.partnerCode ?? "", row.partnerStore ?? "");
    if (!invoices.has(key)) continue;
    if (series === "2" && /^\d{44}$/.test(row.accessKey?.trim() ?? "")) {
      const keys = keysByDocument.get(key) ?? new Set<string>();
      keys.add(row.accessKey.trim()); keysByDocument.set(key, keys);
    }
    if (series !== "2" || !isSaleCfop(row.cfop, series) ||
      (isFutureDelivery(row.cfop) && !(typeof row.icms === "number" && row.icms > 0))) continue;
    const rate = row.icmsRate;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 100) continue;
    const label = `${Number(rate.toFixed(4))}%`;
    const found = ratesByDocument.get(key) ?? new Map<string, number>();
    found.set(label, (found.get(label) ?? 0) + (Number.isFinite(row.accountingValue) ? row.accountingValue : 0));
    ratesByDocument.set(key, found);
  }

  const bySeller = new Map<string, SellerMonthlyModality>();
  const documents: ModalityDocument[] = [];
  for (const [key, invoice] of invoices) {
    const sale = saleItemsByDocument.get(key);
    if (!sale?.saleItems) continue;
    const primary = [...sale.sellers.values()].sort((a, b) => b.value - a.value)[0];
    const code = primary?.code ?? String(invoice.seller ?? "").trim();
    const rawName = primary?.name?.trim() || sellerNames.get(code)?.trim() ||
      sellerNames.get(code.replace(/^0+(?=\d)/, ""))?.trim();
    const name = rawName ? canonicalCrmSeller(rawName.toLocaleUpperCase("pt-BR")) : code ? `Nome não localizado (${code})` : "Sem vendedor identificado";
    const groupKey = code || "__SEM_VENDEDOR__";
    const current = bySeller.get(groupKey) ?? { code, name, modality1: 0, modality2: 0, value1: 0, value2: 0, rates: [], withoutRate: 0 };
    if (current.name.startsWith("Nome não localizado") && rawName) current.name = name;
    const saleValue = sale.saleItems === sale.items ? invoice.totalValue : sale.saleValue;
    const sftKeys = [...(keysByDocument.get(key) ?? [])];
    const headerKey = invoice.accessKey?.trim() ?? "";
    documents.push({ branch, invoice: invoice.invoice, series: invoice.series, issueDate: invoice.issueDate,
      customerCode: invoice.customerCode ?? "", customerStore: invoice.customerStore ?? "",
      customerName: invoice.customerName ?? "", sellerCode: code, sellerName: name,
      value: saleValue, cfops: [...sale.cfops].sort(),
      rates: [...(ratesByDocument.get(key) ?? new Map<string, number>())].map(([rate, value]) => ({ rate, value })),
      accessKey: invoice.series === "2" ? /^\d{44}$/.test(headerKey) ? headerKey : sftKeys.length === 1 ? sftKeys[0] : "" : "",
    });
    if (invoice.series === "2") {
      current.modality1 += 1;
      current.value1 += saleValue;
      const rates = ratesByDocument.get(key);
      if (!rates?.size) current.withoutRate += 1;
      else for (const [rate, value] of rates) {
        const currentRate = current.rates.find((item) => item.rate === rate);
        if (currentRate) { currentRate.invoices += 1; currentRate.value += value; }
        else current.rates.push({ rate, invoices: 1, value });
      }
    } else {
      current.modality2 += 1;
      current.value2 += saleValue;
    }
    bySeller.set(groupKey, current);
  }
  return { version: 4, month, branch, invoiceCount: documents.length, sftRows: sftRows.length,
    sellers: [...bySeller.values()].map((item) => ({ ...item, rates: item.rates.sort((a, b) => parseFloat(a.rate) - parseFloat(b.rate)) })), documents };
}

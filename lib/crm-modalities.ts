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
  customerCode?: string; customerStore?: string; seller?: string; totalValue: number;
  deleted: boolean; cancelDate?: string;
};
export type SellerMonthlyModality = {
  code: string; name: string; modality1: number; modality2: number;
  value1: number; value2: number; rates: { rate: string; invoices: number }[];
  withoutRate: number;
};
export type BranchMonthlyModalities = {
  month: string; branch: string; invoiceCount: number; sftRows: number;
  sellers: SellerMonthlyModality[];
};

const digits = (value: string) => String(value ?? "").replace(/\D/g, "");
const monthOf = (value: string) => digits(value).slice(0, 6);
const dayOf = (value: string) => digits(value).slice(0, 8);
const numberOf = (value: string) => digits(value).replace(/^0+(?=\d)/, "");
const seriesOf = (value: string): Modality | null => {
  const normalized = String(value ?? "").trim().toUpperCase();
  return normalized === "R" ? "R" : normalized.replace(/^0+(?=\d)/, "") === "2" ? "2" : null;
};
const transferCfops = new Set(["5151", "5152", "6151", "6152"]);
const documentKey = (series: Modality, invoice: string, issueDate: string, customer: string, store: string) =>
  [series, numberOf(invoice), dayOf(issueDate), customer.trim(), store.trim()].join("|");

export function buildBranchMonthlyModalities(
  month: string, branch: string, headers: ModalityHeader[], sftRows: FiscalBookRow[],
  sellerNames: Map<string, string> = new Map(),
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

  const ratesByDocument = new Map<string, Set<string>>();
  const cfopsByDocument = new Map<string, Set<string>>();
  for (const row of sftRows) {
    const series = seriesOf(row.series);
    if (row.branch !== branch || !series || monthOf(row.issueDate) !== month ||
      String(row.movementType ?? "S").trim().toUpperCase() !== "S" ||
      (row.invoiceType && row.invoiceType.trim().toUpperCase() !== "N") ||
      row.deleted || Boolean(row.cancelDate?.trim())) continue;
    const key = documentKey(series, row.invoice, row.issueDate, row.partnerCode ?? "", row.partnerStore ?? "");
    if (!invoices.has(key)) continue;
    const cfop = String(row.cfop ?? "").replace(/\D/g, "");
    if (cfop) {
      const found = cfopsByDocument.get(key) ?? new Set<string>();
      found.add(cfop); cfopsByDocument.set(key, found);
    }
    if (series !== "2") continue;
    const rate = row.icmsRate;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 100) continue;
    const label = `${Number(rate.toFixed(4))}%`;
    const found = ratesByDocument.get(key) ?? new Set<string>();
    found.add(label);
    ratesByDocument.set(key, found);
  }

  const bySeller = new Map<string, SellerMonthlyModality>();
  for (const [key, invoice] of invoices) {
    const cfops = cfopsByDocument.get(key);
    if (cfops?.size && [...cfops].every((cfop) => transferCfops.has(cfop))) continue;
    const code = String(invoice.seller ?? "").trim();
    const rawName = (sellerNames.get(code) ?? sellerNames.get(code.replace(/^0+(?=\d)/, "")))?.trim();
    const name = rawName ? canonicalCrmSeller(rawName.toLocaleUpperCase("pt-BR")) : code ? `Vendedor ${code}` : "Sem vendedor";
    const groupKey = code || "__SEM_VENDEDOR__";
    const current = bySeller.get(groupKey) ?? { code, name, modality1: 0, modality2: 0, value1: 0, value2: 0, rates: [], withoutRate: 0 };
    if (invoice.series === "2") {
      current.modality1 += 1;
      current.value1 += invoice.totalValue;
      const rates = ratesByDocument.get(key);
      if (!rates?.size) current.withoutRate += 1;
      else for (const rate of rates) {
        const currentRate = current.rates.find((item) => item.rate === rate);
        if (currentRate) currentRate.invoices += 1;
        else current.rates.push({ rate, invoices: 1 });
      }
    } else {
      current.modality2 += 1;
      current.value2 += invoice.totalValue;
    }
    bySeller.set(groupKey, current);
  }
  return { month, branch, invoiceCount: [...bySeller.values()].reduce((sum, item) => sum + item.modality1 + item.modality2, 0), sftRows: sftRows.length,
    sellers: [...bySeller.values()].map((item) => ({ ...item, rates: item.rates.sort((a, b) => parseFloat(a.rate) - parseFloat(b.rate)) })) };
}

import { env } from "cloudflare:workers";
import { canonicalCrmSeller, type CrmEntry } from "@/lib/crm-analytics";
import { fiscalBookUrl, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { MODALITY_BRANCH_NAMES, modalityBranchesForCrmScope } from "@/lib/crm-modalities";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

type ApiPage<T> = { data: T[]; meta: { page: number; pageSize: number; totalItems: number; totalPages: number; view?: string } };
type SellerRow = { sellerCode?: string; sellerName?: string };
export type CrmProtheusOrders = {
  count: number;
  previousYear: number;
  currentYear: number;
  from: string;
  to: string;
  checkedAt: string;
};

const normalized = (value: string) => canonicalCrmSeller(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .trim().replace(/\s+/g, " ").toLocaleUpperCase("pt-BR");
const dateEnd = (month: string) => `${month}${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4, 6)), 0)).getUTCDate()).padStart(2, "0")}`;
const shiftMonth = (month: string, shift: number) => {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4, 6)) - 1 + shift, 1));
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};
const authorization = ({ username, password }: FiscalBookCredentials) => {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
};

async function apiPage<T>(base: string, branch: string, from: string, to: string, kind: "orders" | "sellers", page: number,
  credentials: FiscalBookCredentials): Promise<ApiPage<T>> {
  const url = fiscalBookUrl(base, branch, { dateFrom: from, dateTo: to }, page);
  url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", kind === "orders" ?
    "/API_V2_SO/api/v2/sales-orders" : "/API_V2_SO/api/v2/sales");
  for (const key of ["DATEFIELD", "CANCELLED", "DELETED"]) url.searchParams.delete(key);
  url.searchParams.set("VIEW", kind === "orders" ? "ORDERS" : "SUMMARY");
  url.searchParams.set("PAGESIZE", kind === "orders" ? "1" : "200");
  if (kind === "sellers") url.searchParams.set("GROUPBY", "SELLER");
  const response = await fetch(url, {
    method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Pedidos do Protheus: filial ${branch}, HTTP ${response.status}.`);
  const result = await response.json() as ApiPage<T>;
  if (!result || !Array.isArray(result.data) || !result.meta || result.meta.page !== page ||
    result.meta.pageSize !== (kind === "orders" ? 1 : 200) ||
    !Number.isSafeInteger(result.meta.totalItems) || result.meta.totalItems < 0 ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 ||
    (kind === "sellers" && result.meta.totalPages > 100) || result.data.length > (kind === "orders" ? 1 : 200) ||
    result.meta.view !== (kind === "orders" ? "ORDERS" : "SUMMARY")) {
    const meta = result?.meta;
    throw new Error(`Resposta de pedidos inválida na filial ${branch}: página ${String(meta?.page)}, tamanho ${String(meta?.pageSize)}, total ${String(meta?.totalItems)}, páginas ${String(meta?.totalPages)}, visão ${String(meta?.view)}, linhas ${Array.isArray(result?.data) ? result.data.length : "inválidas"}.`);
  }
  return result;
}

async function sellerCodes(base: string, branch: string, seller: string, month: string, credentials: FiscalBookCredentials): Promise<string[]> {
  // O filtro de pedidos usa código de vendedor. A API de vendas associa esse código ao nome exibido no CRM.
  const from = `${shiftMonth(month, -5)}01`;
  const to = dateEnd(month);
  const first = await apiPage<SellerRow>(base, branch, from, to, "sellers", 1, credentials);
  const rows = [...first.data];
  for (let page = 2; page <= first.meta.totalPages; page++) {
    const next = await apiPage<SellerRow>(base, branch, from, to, "sellers", page, credentials);
    if (next.meta.totalItems !== first.meta.totalItems || next.meta.totalPages !== first.meta.totalPages) {
      throw new Error(`Cadastro de vendedores mudou durante a consulta da filial ${branch}.`);
    }
    rows.push(...next.data);
  }
  const codes = [...new Set(rows.filter((row) => typeof row.sellerName === "string" &&
    normalized(row.sellerName) === normalized(seller) && typeof row.sellerCode === "string" && row.sellerCode.trim())
    .map((row) => row.sellerCode!.trim()))];
  if (!codes.length) throw new Error(`Não foi possível relacionar ${seller} ao código do vendedor na filial ${branch}.`);
  return codes;
}

async function countOrders(base: string, branch: string, from: string, to: string, codes: string[], credentials: FiscalBookCredentials): Promise<number> {
  if (!codes.length) return (await apiPage(base, branch, from, to, "orders", 1, credentials)).meta.totalItems;
  let total = 0;
  for (const code of codes) {
    const url = fiscalBookUrl(base, branch, { dateFrom: from, dateTo: to }, 1);
    url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", "/API_V2_SO/api/v2/sales-orders");
    for (const key of ["DATEFIELD", "CANCELLED", "DELETED"]) url.searchParams.delete(key);
    url.searchParams.set("VIEW", "ORDERS");
    url.searchParams.set("PAGESIZE", "1");
    url.searchParams.set("SELLER", code);
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Pedidos do Protheus: filial ${branch}, HTTP ${response.status}.`);
    const result = await response.json() as ApiPage<unknown>;
    if (!result || !Array.isArray(result.data) || result.meta?.page !== 1 || result.meta?.pageSize !== 1 ||
      result.meta?.view !== "ORDERS" || !Number.isSafeInteger(result.meta?.totalItems) || result.meta.totalItems < 0) {
      throw new Error(`Resposta de pedidos inválida na filial ${branch}.`);
    }
    total += result.meta.totalItems;
  }
  return total;
}

export async function getCrmProtheusOrders(fromMonth: string, toMonth: string, branchName: string, seller: string,
  allowedBranches: string[], entries: CrmEntry[]): Promise<CrmProtheusOrders> {
  const today = todayInBrazil().replace(/\D/g, "").slice(0, 6);
  if (!/^20\d{4}$/.test(fromMonth) || !/^20\d{4}$/.test(toMonth) || fromMonth < "202401" ||
    fromMonth > toMonth || toMonth > today) throw new Error("Período de pedidos inválido.");
  const allCodes = modalityBranchesForCrmScope(allowedBranches);
  const branches = branchName ? allCodes.filter((code) => normalized(MODALITY_BRANCH_NAMES[code]) === normalized(branchName)) : allCodes;
  if (!branches.length) throw new Error("Filial não disponível para este acesso.");
  const base = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!base || !credentials) throw new Error("Configure o acesso do Protheus na Administração.");

  const key = `crm_protheus_orders:v1:${fromMonth}:${toMonth}:${branches.join(",")}:${normalized(seller)}`;
  if (env.DB) {
    const stored = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(key).first<{ value: string }>();
    if (stored?.value) {
      const value = JSON.parse(stored.value) as CrmProtheusOrders;
      const maxAge = toMonth === today ? 15 * 60_000 : 24 * 60 * 60_000;
      if (Number.isSafeInteger(value.count) && Date.now() - Date.parse(value.checkedAt) < maxAge) return value;
    }
  }

  const compareYear = Number(toMonth.slice(0, 4));
  const compareEndMonth = toMonth.slice(4);
  const latestSellerMonths = new Map<string, string>();
  if (seller) {
    for (const { mes, row } of entries) {
      if (mes > toMonth || normalized(row[6]) !== normalized(seller)) continue;
      const code = branches.find((item) => normalized(MODALITY_BRANCH_NAMES[item]) === normalized(row[0]));
      if (code && (!latestSellerMonths.has(code) || latestSellerMonths.get(code)! < mes)) latestSellerMonths.set(code, mes);
    }
  }
  const totals = { count: 0, previousYear: 0, currentYear: 0 };
  for (let index = 0; index < branches.length; index += 3) {
    const group = await Promise.all(branches.slice(index, index + 3).map(async (branch) => {
      const latest = latestSellerMonths.get(branch);
      if (seller && !latest) return { count: 0, previousYear: 0, currentYear: 0 };
      const codes = seller ? await sellerCodes(base, branch, seller, latest!, credentials) : [];
      const [count, previousYear, currentYear] = await Promise.all([
        countOrders(base, branch, `${fromMonth}01`, dateEnd(toMonth), codes, credentials),
        countOrders(base, branch, `${compareYear - 1}0101`, dateEnd(`${compareYear - 1}${compareEndMonth}`), codes, credentials),
        countOrders(base, branch, `${compareYear}0101`, dateEnd(toMonth), codes, credentials),
      ]);
      return { count, previousYear, currentYear };
    }));
    for (const item of group) {
      totals.count += item.count;
      totals.previousYear += item.previousYear;
      totals.currentYear += item.currentYear;
    }
  }
  const result = { ...totals, from: fromMonth, to: toMonth, checkedAt: new Date().toISOString() };
  if (env.DB) await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(key, JSON.stringify(result)).run();
  return result;
}

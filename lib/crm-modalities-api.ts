import { env } from "cloudflare:workers";
import { fiscalBookBranches, fiscalBookUrl, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import type { FiscalBookRow } from "@/lib/sft-api-format";
import { buildBranchMonthlyModalities, documentKey, isSaleCfop, MODALITIES_START, seriesOf, type ModalityHeader, type ModalitySaleItem } from "@/lib/crm-modalities";

type ApiPage<T> = { data: T[]; meta: { apiVersion: string; branch?: string; page: number; pageSize: number; totalItems: number; totalPages: number; view?: string } };
type SellerRow = { sellerCode?: string; sellerName?: string };

function monthPeriod(month: string): { from: string; to: string } {
  if (!/^20\d{4}$/.test(month) || month < MODALITIES_START || month > todayInBrazil().replace(/\D/g, "").slice(0, 6)) {
    throw new Error("Escolha um mês a partir de novembro de 2026 e não posterior ao atual.");
  }
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(4, 6));
  if (number < 1 || number > 12) throw new Error("Mês inválido.");
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const today = todayInBrazil().replace(/\D/g, "");
  return { from: `${month}01`, to: month === today.slice(0, 6) ? today : `${month}${String(lastDay).padStart(2, "0")}` };
}

function authorization({ username, password }: FiscalBookCredentials): string {
  if (!username || !password) throw new Error("Guarde o acesso do Protheus na Administração.");
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function apiUrl(base: string, branch: string, from: string, to: string, kind: "sft" | "sf2" | "sales" | "sellers", page: number, allTypes = false): URL {
  const url = fiscalBookUrl(base, branch, { dateFrom: from, dateTo: to }, page);
  if (kind === "sft") {
    url.searchParams.set("DATEFIELD", "ISSUE");
    url.searchParams.set("MOVTYPE", "S");
    url.searchParams.set("CANCELLED", "N");
  } else {
    url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", kind === "sf2" ?
      "/API_V2_NFOU/api/v2/invoices-out" : "/API_V2_SO/api/v2/sales");
    url.searchParams.delete("DATEFIELD");
    url.searchParams.delete("CANCELLED");
    url.searchParams.delete("DELETED");
    if (kind === "sf2") {
      url.searchParams.set("VIEW", "HEADERS");
      if (!allTypes) url.searchParams.set("TYPE", "N");
    } else {
      url.searchParams.set("VIEW", kind === "sales" ? "ITEMS" : "SUMMARY");
      if (kind === "sellers") url.searchParams.set("GROUPBY", "SELLER");
    }
  }
  return url;
}

async function fetchPage<T>(base: string, branch: string, period: { from: string; to: string },
  kind: "sft" | "sf2" | "sales" | "sellers", page: number, credentials: FiscalBookCredentials, allTypes = false): Promise<ApiPage<T>> {
  const response = await fetch(apiUrl(base, branch, period.from, period.to, kind, page, allTypes), {
    method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`API ${kind.toUpperCase()} da filial ${branch}: HTTP ${response.status}.`);
  const result = await response.json() as ApiPage<T>;
  if (!result || !Array.isArray(result.data) || !result.meta || result.meta.page !== page ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 500 ||
    !Number.isSafeInteger(result.meta.totalItems) || result.meta.totalItems < 0 || result.data.length > 200 ||
    ((kind === "sft" || kind === "sf2") && (result.meta.pageSize !== 200 ||
      result.meta.apiVersion !== (kind === "sft" ? "1.1.0" : "1.0.0"))) ||
    (kind === "sft" && result.meta.branch !== branch) ||
    (kind === "sf2" && result.meta.view !== "HEADERS") ||
    (kind === "sales" && result.meta.view && result.meta.view !== "ITEMS") ||
    (kind === "sellers" && result.meta.view && result.meta.view !== "SUMMARY")) {
    throw new Error(`Resposta ${kind.toUpperCase()} inválida na filial ${branch}, página ${page} (versão ${result?.meta?.apiVersion ?? "não informada"}, visão ${result?.meta?.view ?? "não informada"}).`);
  }
  return result;
}

async function fetchAll<T>(base: string, branch: string, period: { from: string; to: string },
  kind: "sft" | "sf2" | "sales" | "sellers", credentials: FiscalBookCredentials, allTypes = false): Promise<T[]> {
  const first = await fetchPage<T>(base, branch, period, kind, 1, credentials, allTypes);
  const rows = [...first.data];
  const count = first.meta.totalItems;
  for (let start = 2; start <= first.meta.totalPages; start += 2) {
    const pages = await Promise.all(Array.from({ length: Math.min(2, first.meta.totalPages - start + 1) }, (_, index) =>
      fetchPage<T>(base, branch, period, kind, start + index, credentials, allTypes)));
    for (const result of pages) {
      if (result.meta.totalItems !== count || result.meta.totalPages !== first.meta.totalPages) {
        throw new Error(`A base ${kind.toUpperCase()} da filial ${branch} mudou durante a consulta; tente novamente.`);
      }
      rows.push(...result.data);
    }
  }
  if (rows.length !== count) throw new Error(`Contagem da API ${kind.toUpperCase()} da filial ${branch} não confere.`);
  return rows;
}

// Diagnóstico agregado: não devolve clientes, chaves ou credenciais ao navegador.
export async function diagnoseCrmModalityBranch(month: string, branch: string) {
  if (!fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial inválida.");
  const base = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!base || !credentials) throw new Error("Configure a API e guarde o acesso do Protheus na Administração.");
  const period = monthPeriod(month);
  const [headers, items] = await Promise.all([
    fetchAll<ModalityHeader>(base, branch, period, "sf2", credentials, true),
    fetchAll<ModalitySaleItem>(base, branch, period, "sales", credentials),
  ]);
  type Sum = { count: number; value: number };
  const zero = (): Sum => ({ count: 0, value: 0 });
  const add = (target: Sum, value: number) => { target.count++; target.value += value; };
  const result = Object.fromEntries(["2", "R"].map((series) => [series, {
    allHeaders: zero(), activeHeaders: zero(), cancelled: zero(), deleted: zero(), otherType: zero(),
    matchedSale: zero(), noSalesItem: zero(), noSaleCfop: zero(), salesItemValue: zero(),
    acceptedEarlier: zero(), acceptedLastDay: zero(),
    cfops: {} as Record<string, Sum>, types: {} as Record<string, Sum>,
  }])) as Record<"2" | "R", {
    allHeaders: Sum; activeHeaders: Sum; cancelled: Sum; deleted: Sum; otherType: Sum;
    matchedSale: Sum; noSalesItem: Sum; noSaleCfop: Sum; salesItemValue: Sum;
    acceptedEarlier: Sum; acceptedLastDay: Sum;
    cfops: Record<string, Sum>; types: Record<string, Sum>;
  }>;
  const itemMap = new Map<string, ModalitySaleItem[]>();
  for (const item of items) {
    const series = seriesOf(item.series);
    if (!series) continue;
    const key = documentKey(series, item.invoice, item.issueDate, item.customerCode, item.customerStore);
    const group = itemMap.get(key) ?? [];
    group.push(item);
    itemMap.set(key, group);
    if (Number.isFinite(item.invoiceTotal)) {
      add(result[series].salesItemValue, item.invoiceTotal);
      const cfop = item.cfop || "vazio";
      add(result[series].cfops[cfop] ??= zero(), item.invoiceTotal);
    }
  }
  for (const header of headers) {
    const series = seriesOf(header.series);
    if (!series || !Number.isFinite(header.totalValue)) continue;
    const group = result[series];
    add(group.allHeaders, header.totalValue);
    add(group.types[header.invoiceType || "vazio"] ??= zero(), header.totalValue);
    if (header.deleted) { add(group.deleted, header.totalValue); continue; }
    if (header.cancelDate?.trim()) { add(group.cancelled, header.totalValue); continue; }
    if (header.invoiceType?.trim().toUpperCase() !== "N") { add(group.otherType, header.totalValue); continue; }
    add(group.activeHeaders, header.totalValue);
    const key = documentKey(series, header.invoice, header.issueDate, header.customerCode ?? "", header.customerStore ?? "");
    const matched = itemMap.get(key);
    if (!matched?.length) { add(group.noSalesItem, header.totalValue); continue; }
    const saleItems = matched.filter((item) => isSaleCfop(item.cfop, series));
    if (!saleItems.length) { add(group.noSaleCfop, header.totalValue); continue; }
    add(group.matchedSale, header.totalValue);
    const value = saleItems.length === matched.length ? header.totalValue :
      saleItems.reduce((sum, item) => sum + item.invoiceTotal, 0);
    const date = String(header.issueDate).replace(/\D/g, "").slice(0, 8);
    add(date === period.to ? group.acceptedLastDay : group.acceptedEarlier, value);
  }
  return { month, branch, period, headers: headers.length, salesItems: items.length, bySeries: result };
}

export async function syncCrmModalityBranch(month: string, branch: string): Promise<{ branch: string; month: string; invoices: number; updatedAt: string }> {
  if (!fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial inválida.");
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const base = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!base || !credentials) throw new Error("Configure a API e guarde o acesso do Protheus na Administração.");
  const period = monthPeriod(month);
  const [headers, sftRows, salesItems] = await Promise.all([
    fetchAll<ModalityHeader>(base, branch, period, "sf2", credentials),
    fetchAll<FiscalBookRow>(base, branch, period, "sft", credentials),
    fetchAll<ModalitySaleItem>(base, branch, period, "sales", credentials),
  ]);
  if (headers.some((row) => row.branch !== branch || typeof row.invoice !== "string" || typeof row.series !== "string" ||
    typeof row.issueDate !== "string" || typeof row.totalValue !== "number" || typeof row.deleted !== "boolean") ||
    sftRows.some((row) => row.branch !== branch || typeof row.invoice !== "string" || typeof row.series !== "string" ||
      typeof row.issueDate !== "string" || (row.icmsRate !== undefined && typeof row.icmsRate !== "number")) ||
    salesItems.some((row) => typeof row.invoice !== "string" || typeof row.series !== "string" ||
      typeof row.issueDate !== "string" || typeof row.customerCode !== "string" ||
      typeof row.customerStore !== "string" || typeof row.cfop !== "string" ||
      typeof row.invoiceTotal !== "number" || !Number.isFinite(row.invoiceTotal))) {
    throw new Error(`Dados inválidos das notas da filial ${branch}; nada foi gravado.`);
  }
  const sellerNames = new Map<string, string>();
  try {
    for (const row of await fetchAll<SellerRow>(base, branch, period, "sellers", credentials)) {
      if (typeof row.sellerCode !== "string" || typeof row.sellerName !== "string" || !row.sellerCode.trim() || !row.sellerName.trim()) continue;
      sellerNames.set(row.sellerCode.trim(), row.sellerName.trim());
      sellerNames.set(row.sellerCode.trim().replace(/^0+(?=\d)/, ""), row.sellerName.trim());
    }
  } catch (error) {
    console.warn(`Consulta complementar de nomes indisponível na filial ${branch}:`, error);
  }
  const payload = buildBranchMonthlyModalities(month, branch, headers, sftRows, salesItems, sellerNames);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare("INSERT INTO crm_modality_months (month, branch, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(month, branch) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at")
    .bind(month, branch, JSON.stringify(payload), updatedAt).run();
  return { branch, month, invoices: payload.invoiceCount, updatedAt };
}

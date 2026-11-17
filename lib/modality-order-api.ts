import { env } from "cloudflare:workers";
import { fiscalBookBranches, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { findInvoiceOrders } from "@/lib/invoice-api";
import { normalizeNumber } from "@/lib/nfe-keys";
import { sd2LookupKey } from "@/lib/sd2-orders";
import type { FiscalBookRow } from "@/lib/sft-api-format";

export type ModalityOrderCandidate = { filial: string; serie: string; documento: string; dataEmissao: string | null };
export type ModalityOrderSnapshot = {
  month: string; branch: string; updatedAt: string; ordersByDocument: Record<string, string[]>; failures: string[];
  sellersByDocument?: Record<string, { code: string; name: string }[]>;
};
type ModalityOrderMatch = { found: boolean; orders: string[]; sellers: { code: string; name: string }[] };

export function modalityCandidatesFromSft(rows: FiscalBookRow[]): ModalityOrderCandidate[] {
  const canceled = new Set(rows.filter((row) => !row.deleted && row.series?.trim().toUpperCase() === "R" &&
    Boolean(row.cancelDate?.trim().replaceAll("/", ""))).map((row) => sd2LookupKey(row.branch, "R", row.invoice)));
  const documents = new Map<string, ModalityOrderCandidate>();
  for (const row of rows) {
    if (row.deleted || row.series?.trim().toUpperCase() !== "R" || Number(row.icms) === 0) continue;
    const key = sd2LookupKey(row.branch, "R", row.invoice);
    if (!canceled.has(key)) documents.set(key, { filial: row.branch, serie: "R", documento: row.invoice, dataEmissao: row.issueDate });
  }
  return [...documents.values()];
}

function apiUrl(baseUrl: string, branch: string, invoice: string, issueDate: string, page: number): URL {
  const url = new URL(baseUrl);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  const day = /^\d{2}\/\d{2}\/20\d{2}$/.test(issueDate)
    ? `${issueDate.slice(6)}${issueDate.slice(3, 5)}${issueDate.slice(0, 2)}` : issueDate.replace(/\D/g, "");
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06") || !fiscalBookBranches.some((code) => code === branch) ||
    !/^20\d{6}$/.test(day) || !/^\d{1,12}$/.test(invoice.trim()) || page < 1 || page > 100) {
    throw new Error("Consulta da SD2 inválida.");
  }
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/API_V2_SO/api/v2/sales`;
  url.searchParams.set("VIEW", "ITEMS");
  url.searchParams.set("DATEFROM", day);
  url.searchParams.set("DATETO", day);
  url.searchParams.set("INVOICE", invoice);
  url.searchParams.set("PAGE", String(page));
  url.searchParams.set("PAGESIZE", "200");
  return url;
}

function authorization(credentials: FiscalBookCredentials): string {
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

async function ordersFromSalesApi(base: string, credentials: FiscalBookCredentials, candidate: ModalityOrderCandidate): Promise<ModalityOrderMatch> {
  if (!candidate.dataEmissao) return { found: false, orders: [], sellers: [] };
  const orders = new Set<string>();
  const sellers = new Map<string, { code: string; name: string }>();
  let found = false;
  let totalPages = 1;
  for (let page = 1; page <= totalPages; page += 1) {
    const response = await fetch(apiUrl(base, candidate.filial, candidate.documento, candidate.dataEmissao, page), {
      method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`API de vendas HTTP ${response.status}`);
    const result = await response.json() as {
      data?: { invoice?: string; series?: string; orderNumber?: string; sellerCode?: string; sellerName?: string }[];
      meta?: { page?: number; totalPages?: number; totalItems?: number };
    };
    const returnedPages = result.meta?.totalPages;
    if (!Array.isArray(result.data) || !result.meta || result.meta.page !== page ||
      typeof returnedPages !== "number" || !Number.isSafeInteger(returnedPages) || returnedPages < 0 || returnedPages > 100 ||
      result.data.length > 200 || result.data.some((row) => typeof row.invoice !== "string" ||
        typeof row.series !== "string" || typeof row.orderNumber !== "string" ||
        (row.sellerCode !== undefined && typeof row.sellerCode !== "string") ||
        (row.sellerName !== undefined && typeof row.sellerName !== "string"))) throw new Error("Resposta da API de vendas inválida.");
    totalPages = Math.max(1, returnedPages);
    for (const row of result.data) {
      if (normalizeNumber(String(row.invoice ?? "")) !== normalizeNumber(candidate.documento) ||
        String(row.series ?? "").trim().toUpperCase() !== "R") continue;
      found = true;
      if (row.orderNumber?.trim()) orders.add(row.orderNumber.trim());
      const code = row.sellerCode?.trim() ?? "";
      const name = row.sellerName?.trim() ?? "";
      const sellerKey = code || name;
      if (sellerKey && (!sellers.has(sellerKey) || (!sellers.get(sellerKey)?.name && name))) {
        sellers.set(sellerKey, { code, name });
      }
    }
  }
  return { found, orders: [...orders], sellers: [...sellers.values()] };
}

async function ordersForCandidate(base: string, credentials: FiscalBookCredentials, candidate: ModalityOrderCandidate): Promise<ModalityOrderMatch> {
  let headerFound = false;
  let headerOrders: string[] = [];
  let headerSellers: ModalityOrderMatch["sellers"] = [];
  try {
    const headers = await findInvoiceOrders(base, candidate.filial, candidate.documento, credentials);
    const matching = headers.filter((row) => row.series.trim().toUpperCase() === "R" && !row.canceled &&
      (!candidate.dataEmissao || row.issueDate.replace(/\D/g, "") === candidate.dataEmissao.replace(/\D/g, "")));
    headerFound = matching.length > 0;
    headerOrders = [...new Set(matching.flatMap((row) => row.orders))];
    headerSellers = [...new Set(matching.map((row) => row.sellerCode?.trim()).filter((code): code is string => Boolean(code)))]
      .map((code) => ({ code, name: "" }));
  } catch (error) {
    console.warn("Consulta da NF de saída indisponível; conferindo os itens de venda:", error);
  }
  try {
    const sales = await ordersFromSalesApi(base, credentials, candidate);
    if (sales.found) return { ...sales, orders: headerOrders.length ? headerOrders : sales.orders,
      sellers: sales.sellers.length ? sales.sellers : headerSellers };
  } catch (error) {
    if (!headerFound) throw error;
    console.warn("Vendedor da NF não localizado na API de vendas; mantendo o pedido da SF2:", error);
  }
  if (headerFound) return { found: true, orders: headerOrders, sellers: headerSellers };
  throw new Error("Nota da série R não encontrada na API.");
}

export async function syncModalityOrders(month: string, branch: string, candidates: ModalityOrderCandidate[],
  base: string, credentials: FiscalBookCredentials): Promise<ModalityOrderSnapshot> {
  if (!env.DB || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !fiscalBookBranches.some((code) => code === branch) ||
    candidates.some((item) => item.filial !== branch || item.serie.toUpperCase() !== "R")) throw new Error("Mês ou filial inválidos para pedidos da modalidade.");
  const storageKey = `sd2_api:${month}:${branch}`;
  const previous = await env.DB.prepare("SELECT value FROM site_state WHERE key = ? LIMIT 1").bind(storageKey).first<{ value: string }>();
  const old = previous?.value ? JSON.parse(previous.value) as ModalityOrderSnapshot : null;
  const ordersByDocument: Record<string, string[]> = {};
  const sellersByDocument: NonNullable<ModalityOrderSnapshot["sellersByDocument"]> = {};
  const failures: string[] = [];
  for (let index = 0; index < candidates.length; index += 4) {
    await Promise.all(candidates.slice(index, index + 4).map(async (candidate) => {
      const key = sd2LookupKey(branch, "R", candidate.documento);
      try {
        const match = await ordersForCandidate(base, credentials, candidate);
        ordersByDocument[key] = match.orders;
        sellersByDocument[key] = match.sellers;
      } catch (error) {
        failures.push(candidate.documento);
        if (old?.ordersByDocument?.[key]) ordersByDocument[key] = old.ordersByDocument[key];
        if (old?.sellersByDocument?.[key]) sellersByDocument[key] = old.sellersByDocument[key];
        console.warn(`Pedido da NF ${candidate.documento} não consultado pela API:`, error);
      }
    }));
  }
  const snapshot: ModalityOrderSnapshot = { month, branch, updatedAt: new Date().toISOString(), ordersByDocument, sellersByDocument, failures };
  await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(storageKey, JSON.stringify(snapshot)).run();
  return snapshot;
}

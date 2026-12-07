import { env } from "cloudflare:workers";
import { BRANCH_NAMES } from "@/lib/portal-access";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { isPricingResaleGroup, isPricingResaleProduct } from "@/lib/pricing-groups";
import { isExternalPricingSupplier } from "@/lib/pricing-purchase";
import { DEFAULT_TRANSFER_BRANCHES } from "@/lib/transfers";

export type PricingProduct = {
  code: string; description: string; group: string; groupName: string;
  unit: string; ncm: string; barcode: string; salesPrice: number | null;
  active: boolean;
};
export type PricingTablePrice = {
  tableCode: string; tableDescription: string; state: string; salePrice: number;
  validFrom: string; active: boolean; usesBasePrice: boolean;
};
export type PricingPurchase = { unitPrice: number; date: string; document: string; supplier: string };

function baseUrl(branch: string): URL {
  if (!BRANCH_NAMES[branch]) throw new Error("Filial inválida.");
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw) throw new Error("A conexão com o Protheus não está configurada.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Conexão com o Protheus inválida.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}`;
  return url;
}

async function apiRead<T>(branch: string, path: string, params?: Record<string, string>, timeoutMs = 25_000): Promise<T> {
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Guarde o acesso ao Protheus em Administração para consultar produtos e preços.");
  const url = baseUrl(branch);
  url.pathname += path;
  for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
  const auth = btoa(String.fromCharCode(...new TextEncoder().encode(`${credentials.username}:${credentials.password}`)));
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Basic ${auth}` },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Consulta ao Protheus indisponível para ${branch} (HTTP ${response.status}).`);
  const body = await response.json() as T;
  if (!body || typeof body !== "object") throw new Error("Resposta inválida do Protheus.");
  return body;
}

function productRow(row: Record<string, unknown>): PricingProduct | null {
  const code = String(row.code ?? "").trim();
  if (!code) return null;
  const price = Number(row.salesPrice);
  return { code, description: String(row.description ?? "").trim(), group: String(row.group ?? "").trim(),
    groupName: String(row.groupName ?? "").trim(), unit: String(row.unit ?? "").trim(),
    ncm: String(row.ncm ?? "").trim(), barcode: String(row.barcode ?? "").trim(),
    salesPrice: Number.isFinite(price) && price > 0 ? price : null, active: row.active !== false };
}

const groupCache = new Map<string, { expiresAt: number; codes: string[] }>();
const catalogCache = new Map<string, { expiresAt: number; products: PricingProduct[] }>();
const catalogLoading = new Map<string, Promise<PricingProduct[]>>();

export async function listPricingGroups(branch: string) {
  const groups: { code: string; name: string; blocked: boolean }[] = [];
  let page = 1;
  while (page <= 5) {
    const body = await apiRead<{ data?: unknown; meta?: { totalPages?: number } }>(branch,
      "/API_V2_PRODUCTS/api/v2/product-groups", { PAGE: String(page), PAGESIZE: "200" });
    if (!Array.isArray(body.data)) throw new Error("A API de grupos não retornou uma lista válida.");
    for (const entry of body.data) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      const code = String(row.code ?? "").trim();
      if (/^[A-Za-z0-9._-]{1,20}$/.test(code)) groups.push({ code, name: String(row.name ?? ""), blocked: row.blocked === true });
    }
    const totalPages = Number(body.meta?.totalPages ?? 1);
    if (page >= totalPages) break;
    if (page === 5) throw new Error("Há mais grupos do que o painel consegue verificar.");
    page += 1;
  }
  return groups;
}

export async function samplePricingGroupProducts(branch: string, group: string) {
  if (!/^[A-Za-z0-9._-]{1,20}$/.test(group)) throw new Error("Grupo inválido.");
  const body = await apiRead<{ data?: unknown; meta?: { totalItems?: number } }>(branch,
    "/API_V2_PRODUCTS/api/v2/products", { GROUP: group, PAGE: "1", PAGESIZE: "5", BLOCKED: "N" });
  if (!Array.isArray(body.data)) throw new Error("A API de produtos não retornou uma lista válida.");
  return { group, total: Number(body.meta?.totalItems ?? 0), products: body.data.map((entry) =>
    entry && typeof entry === "object" ? productRow(entry as Record<string, unknown>) : null)
    .filter((entry): entry is PricingProduct => entry !== null) };
}

async function commercialPricingGroups(branch: string) {
  const cached = groupCache.get(branch);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const groups = await listPricingGroups(branch);
  const codes = [...new Set(groups.filter((item) => !item.blocked && isPricingResaleGroup(item.code, item.name)).map((item) => item.code))];
  if (!codes.length || codes.length > 500) throw new Error("Não foi possível selecionar os grupos de revenda.");
  const result = { codes, expiresAt: Date.now() + 10 * 60_000 };
  groupCache.set(branch, result);
  return result;
}

async function commercialPricingCatalog(branch: string): Promise<PricingProduct[]> {
  const cached = catalogCache.get(branch);
  if (cached && cached.expiresAt > Date.now()) return cached.products;
  const loading = catalogLoading.get(branch);
  if (loading) return loading;
  const task = (async () => {
    const { codes } = await commercialPricingGroups(branch);
    const params = { PAGE: "1", PAGESIZE: "200", BLOCKED: "N", GROUP: codes.join(",") };
    const path = "/API_V2_PRODUCTS/api/v2/products";
    const first = await apiRead<{ data?: unknown; meta?: { totalPages?: number } }>(branch, path, params);
    if (!Array.isArray(first.data)) throw new Error("A API de produtos não retornou uma lista válida.");
    const totalPages = Number(first.meta?.totalPages ?? 1);
    if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 100)
      throw new Error("A API de produtos retornou uma paginação inválida.");
    const rows = [...first.data];
    for (let start = 2; start <= totalPages; start += 3) {
      const pages = await Promise.all(Array.from({ length: Math.min(3, totalPages - start + 1) }, (_, index) =>
        apiRead<{ data?: unknown }>(branch, path, { ...params, PAGE: String(start + index) })));
      for (const page of pages) {
        if (!Array.isArray(page.data)) throw new Error("A API de produtos retornou uma página inválida.");
        rows.push(...page.data);
      }
    }
    const products = rows.map((item) => item && typeof item === "object" ? productRow(item as Record<string, unknown>) : null)
      .filter((item): item is PricingProduct => item !== null && isPricingResaleProduct(item));
    catalogCache.set(branch, { products, expiresAt: Date.now() + 10 * 60_000 });
    return products;
  })();
  catalogLoading.set(branch, task);
  try { return await task; } finally { catalogLoading.delete(branch); }
}

export async function searchPricingProducts(branch: string, query: string, page: number) {
  if (!Number.isInteger(page) || page < 1 || page > 10000 || query.length > 60 || /[^\p{L}\p{N} ._\-\/]/u.test(query))
    throw new Error("Pesquisa inválida. Use até 60 caracteres.");
  const catalog = await commercialPricingCatalog(branch);
  const needle = query.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const matches = needle ? catalog.filter((item) =>
    `${item.code} ${item.description}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().includes(needle)) : catalog;
  const products = matches.slice((page - 1) * 50, page * 50);
  return { products, page, total: matches.length, totalPages: Math.max(1, Math.ceil(matches.length / 50)),
    checkedAt: new Date().toISOString() };
}

export async function latestPricingPurchases(branch: string, codes: string[]) {
  if (!BRANCH_NAMES[branch] || codes.length < 1 || codes.length > 50 ||
    codes.some((code) => !/^[A-Za-z0-9._-]{1,40}$/.test(code))) throw new Error("Lista de produtos inválida.");
  const purchases: Record<string, PricingPurchase> = {};
  let partial = false;
  const unique = [...new Set(codes)];
  const branchCnpjs = DEFAULT_TRANSFER_BRANCHES.map((item) => item.cnpj);
  for (let index = 0; index < unique.length; index += 25) {
    const productCodes = unique.slice(index, index + 25).join(",");
    let page = 1;
    while (page <= 4) {
      const response = await apiRead<{ data?: unknown; meta?: { totalPages?: number } }>(branch,
        "/API_V2_PRDSUP/api/v2/product-suppliers", { PRODUCT: productCodes, LASTBUY: "S", PAGE: String(page), PAGESIZE: "200" }, 12_000);
      if (!Array.isArray(response.data)) throw new Error("A API de compras não retornou uma lista válida.");
      for (const item of response.data) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const code = String(row.productCode ?? "").trim();
        const last = row.lastPurchase;
        if (!unique.includes(code) || !last || typeof last !== "object") continue;
        // A API classifica transferências como D1_TIPO=N. O CNPJ do fornecedor identifica
        // as entradas de outras filiais da mesma empresa, que não são compras externas.
        if (!isExternalPricingSupplier(row.supplierCgc, branchCnpjs)) continue;
        const buy = last as Record<string, unknown>;
        const unitPrice = Number(buy.unitPrice), date = String(buy.date ?? "");
        if (!(unitPrice > 0) || !Number.isFinite(unitPrice) || !/^\d{8}$/.test(date)) continue;
        if (!purchases[code] || date > purchases[code].date) {
          purchases[code] = { unitPrice, date, document: String(buy.document ?? ""),
            supplier: String(row.supplierName ?? "") };
        }
      }
      const totalPages = Number(response.meta?.totalPages ?? 1);
      if (page >= totalPages) break;
      if (page === 4) partial = true;
      page += 1;
    }
  }
  return { purchases, partial, checkedAt: new Date().toISOString() };
}

export async function pricingProductDetails(branch: string, code: string) {
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw new Error("Código de produto inválido.");
  const [rawProduct, rawPrices, rawStock] = await Promise.allSettled([
    apiRead<Record<string, unknown>>(branch, `/API_V2_PRODUCTS/api/v2/products/${encodeURIComponent(code)}`),
    apiRead<{ items?: unknown }>(branch, "/API_V2_PT/api/v2/price-table-items", { product: code, page: "1", pageSize: "100" }),
    apiRead<{ data?: unknown }>(branch, `/API_V2_STOCK/api/v2/stock/${encodeURIComponent(code)}`),
  ]);
  if (rawProduct.status === "rejected") throw rawProduct.reason;
  const product = productRow(rawProduct.value);
  if (!product) throw new Error("Produto não encontrado.");
  if (!isPricingResaleProduct(product)) throw new Error("Produto fora do catálogo de revenda não pertence ao Pricing.");
  const prices: PricingTablePrice[] = rawPrices.status === "fulfilled" && Array.isArray(rawPrices.value.items)
    ? rawPrices.value.items.filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
      .filter((row) => String(row.productCode ?? "").trim() === code && row.active !== false)
      .map((row) => ({ tableCode: String(row.tableCode ?? ""), tableDescription: String(row.tableDescription ?? ""),
        state: String(row.state ?? ""), salePrice: Number(row.salePrice ?? 0), validFrom: String(row.validFrom ?? ""),
        active: true, usesBasePrice: row.usesBasePrice === true })).filter((row) => Number.isFinite(row.salePrice)) : [];
  const stock = rawStock.status === "fulfilled" && Array.isArray(rawStock.value.data)
    ? rawStock.value.data.filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
      .map((row) => ({ warehouse: String(row.warehouse ?? ""), onHand: Number(row.onHand ?? 0), available: Number(row.available ?? 0) })) : [];
  return { product, prices, stock, checkedAt: new Date().toISOString(),
    notices: [rawPrices.status === "rejected" ? "Tabelas de preço indisponíveis nesta filial." : "",
      rawStock.status === "rejected" ? "Estoque indisponível nesta filial." : ""].filter(Boolean) };
}

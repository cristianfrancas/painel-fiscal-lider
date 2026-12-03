import { env } from "cloudflare:workers";
import { BRANCH_NAMES } from "@/lib/portal-access";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export type PricingProduct = {
  code: string; description: string; group: string; groupName: string;
  unit: string; ncm: string; barcode: string; salesPrice: number | null;
  active: boolean;
};
export type PricingTablePrice = {
  tableCode: string; tableDescription: string; state: string; salePrice: number;
  validFrom: string; active: boolean; usesBasePrice: boolean;
};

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

async function apiRead<T>(branch: string, path: string, params?: Record<string, string>): Promise<T> {
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Guarde o acesso ao Protheus em Administração para consultar produtos e preços.");
  const url = baseUrl(branch);
  url.pathname += path;
  for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
  const auth = btoa(String.fromCharCode(...new TextEncoder().encode(`${credentials.username}:${credentials.password}`)));
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Basic ${auth}` },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(25_000) });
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

export async function searchPricingProducts(branch: string, query: string, page: number) {
  if (!Number.isInteger(page) || page < 1 || page > 1000 || query.length > 60 || /[^\p{L}\p{N} ._\-\/]/u.test(query))
    throw new Error("Pesquisa inválida. Use até 60 caracteres.");
  const body = await apiRead<{ data?: unknown; meta?: { totalItems?: number; totalPages?: number } }>(branch,
    "/API_V2_PRODUCTS/api/v2/products", { SEARCH: query, PAGE: String(page), PAGESIZE: "30", BLOCKED: "N" });
  if (!Array.isArray(body.data)) throw new Error("A API de produtos não retornou uma lista válida.");
  const products = body.data.map((item) => item && typeof item === "object" ? productRow(item as Record<string, unknown>) : null)
    .filter((item): item is PricingProduct => item !== null);
  return { products, page, total: Number(body.meta?.totalItems ?? products.length), totalPages: Number(body.meta?.totalPages ?? 1),
    checkedAt: new Date().toISOString() };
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

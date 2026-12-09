import { env } from "cloudflare:workers";
import { fiscalBookBranches } from "./fiscal-book-api";
import { getStoredSftCredentials } from "./sft-api-credentials";

export type FaturaSupplier = { name: string; cnpj: string; code?: string; store?: string };

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const cachePrefix = "fatura_supplier:";
const cacheTtlMs = 12 * 60 * 60 * 1000;

export function isValidFaturaCnpj(input: string): boolean {
  const value = digits(input);
  if (!/^\d{14}$/.test(value) || /^(\d)\1{13}$/.test(value)) return false;
  const check = (length: number, weights: number[]) => {
    const sum = weights.reduce((total, weight, index) => total + Number(value[index]) * weight, 0);
    const remainder = sum % 11;
    return Number(value[length]) === (remainder < 2 ? 0 : 11 - remainder);
  };
  return check(12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) &&
    check(13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}

async function cachedSupplier(branch: string, cnpj: string): Promise<FaturaSupplier | null> {
  if (!env.DB) return null;
  try {
    const row = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`${cachePrefix}${branch}:${cnpj}`)
      .first<{ value: string }>();
    if (!row) return null;
    const cached = JSON.parse(row.value) as { supplier?: FaturaSupplier; checkedAt?: number };
    const supplier = cached.supplier;
    return supplier?.cnpj === cnpj && supplier.name && typeof cached.checkedAt === "number" &&
      Date.now() - cached.checkedAt < cacheTtlMs ? supplier : null;
  } catch { return null; }
}

async function rememberSupplier(branch: string, supplier: FaturaSupplier): Promise<void> {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(`${cachePrefix}${branch}:${supplier.cnpj}`, JSON.stringify({ supplier, checkedAt: Date.now() })).run();
  } catch { /* A consulta funciona mesmo se o cache estiver indisponível. */ }
}

function apiUrl(branch: string, endpoint: string, params: Record<string, string>): URL {
  if (!fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial inválida.");
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw) throw new Error("Acesso à API do Protheus não configurado.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Conexão com o Protheus inválida.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/${endpoint}`;
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

async function apiRead(url: URL, timeoutMs = 15_000): Promise<Record<string, unknown> | null> {
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Acesso à API do Protheus não configurado.");
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Basic ${btoa(binary)}` },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`API de fornecedores indisponível (HTTP ${response.status}).`);
  const data = await response.json() as Record<string, unknown>;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Resposta inválida da API de fornecedores.");
  return data;
}

function matchingSupplier(row: unknown, cnpj: string, supplierFields: "sa2" | "order" | "entry"): FaturaSupplier | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const item = row as Record<string, unknown>;
  const taxId = digits(supplierFields === "sa2" ? item.cnpj : supplierFields === "entry" ? item.supplierTaxId : item.supplierCnpj);
  const name = String(supplierFields === "sa2" ? item.name ?? "" : item.supplierName ?? "").trim();
  if (taxId !== cnpj || !name || (supplierFields === "order" && item.supplierFound === false)) return null;
  const code = String(supplierFields === "sa2" ? item.code ?? "" : item.supplierCode ?? "").trim();
  const store = String(supplierFields === "sa2" ? item.store ?? "" : item.supplierStore ?? "").trim();
  return { name, cnpj, ...(code ? { code } : {}), ...(store ? { store } : {}) };
}

/**
 * A consulta de pedidos usa o cadastro SA2 e filtra CNPJ no Protheus. Ela
 * resolve rapidamente os fornecedores que já têm pedidos, inclusive fechados.
 * A SF1 resolve fornecedores com entradas recentes. A API SA2 atual não filtra
 * CNPJ; percorremos suas páginas somente como último recurso, com limite claro.
 */
export async function lookupFaturaSupplier(branch: string, inputCnpj: string): Promise<FaturaSupplier | null> {
  const cnpj = digits(inputCnpj);
  if (!fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial inválida.");
  if (!isValidFaturaCnpj(cnpj)) throw new Error("Informe um CNPJ válido.");
  const cached = await cachedSupplier(branch, cnpj);
  if (cached) return cached;
  try {
    const orderData = await apiRead(apiUrl(branch, "API_V2_PO/api/v2/purchase-orders", {
      VIEW: "ORDERS", WITHITEMS: "0", CNPJ: cnpj, ONLYOPEN: "0", PAGE: "1", PAGESIZE: "20",
    }));
    if (orderData && Array.isArray(orderData.data)) {
      for (const row of orderData.data) {
        const supplier = matchingSupplier(row, cnpj, "order");
        if (supplier) { await rememberSupplier(branch, supplier); return supplier; }
      }
    }
  } catch { /* A SA2 continua sendo a fonte de validação se esta API falhar. */ }

  const from = new Date(Date.now() - 170 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
  try {
    const entries = await apiRead(apiUrl(branch, "API_V2_NFIN/api/v2/invoices-in", {
      VIEW: "HEADERS", DATEFIELD: "ENTRY", DATEFROM: from, CGC: cnpj, TYPE: "N", DELETED: "N", PAGE: "1", PAGESIZE: "20",
    }));
    if (entries && Array.isArray(entries.data)) {
      for (const row of entries.data) {
        const supplier = matchingSupplier(row, cnpj, "entry");
        if (supplier) { await rememberSupplier(branch, supplier); return supplier; }
      }
    }
  } catch { /* Fallback para a listagem completa do cadastro SA2. */ }

  const endpoint = "API_V2_SUPPLIERS/api/v2/suppliers";
  const pageSize = 200;
  const maxPages = 150;
  const deadline = Date.now() + 60_000;
  let totalPages = 1;
  for (let page = 1; page <= totalPages; page++) {
    if (page > maxPages || Date.now() > deadline) {
      throw new Error("A consulta do cadastro de fornecedores demorou demais. Tente novamente ou peça à TI um filtro por CNPJ na API de fornecedores.");
    }
    const data = await apiRead(apiUrl(branch, endpoint, { PAGE: String(page), PAGESIZE: String(pageSize) }));
    if (!data || !Array.isArray(data.data) || !data.meta || typeof data.meta !== "object") {
      throw new Error("Resposta inválida da API de fornecedores.");
    }
    const meta = data.meta as Record<string, unknown>;
    const count = Number(meta.totalPages);
    if (!Number.isSafeInteger(count) || count < 0 || count > 1000 || data.data.length > pageSize) {
      throw new Error("Paginação inválida na API de fornecedores.");
    }
    if (page === 1) totalPages = count;
    for (const row of data.data) {
      const supplier = matchingSupplier(row, cnpj, "sa2");
      if (supplier) { await rememberSupplier(branch, supplier); return supplier; }
    }
  }
  return null;
}

import { env } from "cloudflare:workers";
import { fiscalBookBranches, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export type CommercialKind = "customers" | "orders" | "sales" | "summary";
export type CommercialPage = { data: Record<string, unknown>[]; meta: { page: number; pageSize: number; totalPages: number; totalItems: number } };

function protheusUrl(branch: string, kind: CommercialKind, page: number, options: { status?: string; customer?: string; store?: string }): URL {
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw) throw new Error("O endereço da API do Protheus não está configurado.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06") || !fiscalBookBranches.some((item) => item === branch)) {
    throw new Error("Endereço ou filial da API do Protheus inválidos.");
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new Error("Página inválida.");
  const prefix = url.pathname.replace(/\/$/, "");
  url.pathname = `${prefix}/${branch}/${kind === "customers" ? "API_V2_CUSTOMERS/api/v2/customers" :
    kind === "orders" ? "API_V2_SO/api/v2/sales-orders" : "API_V2_SO/api/v2/sales"}`;
  url.searchParams.set("PAGE", String(page));
  url.searchParams.set("PAGESIZE", "200");
  if (kind === "customers") {
    url.searchParams.set("FULL", "S");
    url.searchParams.set("BLOCKED", "N");
  } else if (kind === "orders") {
    if (!options.status || !["OPEN", "RELEASED", "BLOCKED", "PENDING"].includes(options.status)) throw new Error("Situação do pedido inválida.");
    url.searchParams.set("VIEW", "ORDERS");
    url.searchParams.set("ORDSTATUS", options.status);
  } else {
    if (kind === "sales" && (!options.customer || !/^[A-Za-z0-9]{1,20}$/.test(options.customer) || !options.store || !/^[A-Za-z0-9]{1,8}$/.test(options.store))) {
      throw new Error("Cliente inválido para consultar as vendas.");
    }
    const today = todayInBrazil().replaceAll("-", "");
    const start = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(4, 6)) - 6, 1));
    const from = `${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, "0")}01`;
    url.searchParams.set("VIEW", kind === "summary" ? "SUMMARY" : "ITEMS");
    url.searchParams.set("DATEFROM", from);
    url.searchParams.set("DATETO", today);
    if (kind === "summary") {
      url.searchParams.set("GROUPBY", "CUSTOMER");
      url.searchParams.set("PERIOD", "MONTH");
    } else {
      url.searchParams.set("CUSTOMER", options.customer!);
      url.searchParams.set("STORE", options.store!);
    }
  }
  return url;
}

function authorization({ username, password }: FiscalBookCredentials): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export async function fetchCommercialPage(branch: string, kind: CommercialKind, page: number,
  options: { status?: string; customer?: string; store?: string }, fetcher: typeof fetch = fetch): Promise<CommercialPage> {
  const url = protheusUrl(branch, kind, page, options);
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Guarde seu acesso ao Protheus na Administração antes de consultar o CRM Comercial.");
  const response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Consulta ${kind === "customers" ? "de clientes" : kind === "orders" ? "de pedidos" : "de vendas"} indisponível na filial ${branch} (HTTP ${response.status}).`);
  const result = await response.json() as CommercialPage;
  if (!result || !Array.isArray(result.data) || !result.meta || result.meta.page !== page ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 1000 ||
    !Number.isSafeInteger(result.meta.totalItems) || result.meta.totalItems < 0 || result.data.length > 200 ||
    result.data.some((item) => !item || typeof item !== "object")) throw new Error("A API retornou dados incompletos; tente novamente.");
  return result;
}

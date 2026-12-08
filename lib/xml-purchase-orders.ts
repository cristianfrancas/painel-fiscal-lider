import { env } from "cloudflare:workers";
import { fiscalBookBranches } from "./fiscal-book-api";
import { getStoredSftCredentials } from "./sft-api-credentials";

export type PurchaseOrder = {
  number: string;
  supplierCnpj: string;
  supplierName: string;
  approvalStatus: "L" | "B" | "R" | "unknown";
  status: string;
  total: number | null;
  openValue: number | null;
  issueDate: string;
};

export function purchaseApproval(value: unknown): PurchaseOrder["approvalStatus"] {
  return value === "L" || value === "B" || value === "R" ? value : "unknown";
}

export function digits(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

export function supplierMatches(invoiceCnpj: string, orderCnpj: string): boolean {
  const invoice = digits(invoiceCnpj);
  const order = digits(orderCnpj);
  return invoice.length === 14 && order.length === 14 && invoice === order;
}

function purchaseApiUrl(branch: string, path: string, params?: Record<string, string>): URL {
  if (!fiscalBookBranches.some((item) => item === branch)) throw new Error("Filial inválida.");
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw) throw new Error("Acesso à API do Protheus não configurado.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Conexão com o Protheus inválida.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/API_V2_PO/api/v2/purchase-orders${path}`;
  for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
  return url;
}

async function purchaseApiRead(url: URL): Promise<Record<string, unknown> | null> {
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Acesso à API do Protheus não configurado.");
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Basic ${btoa(binary)}` },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`API de pedidos indisponível (HTTP ${response.status}).`);
  const data = await response.json() as Record<string, unknown>;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Resposta inválida da API de pedidos.");
  return data;
}

function finiteAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function normalizeOrder(data: Record<string, unknown>): PurchaseOrder | null {
  const number = String(data.number ?? "").trim();
  if (!/^\d{1,12}$/.test(number)) return null;
  return { number, supplierCnpj: digits(data.supplierCnpj), supplierName: String(data.supplierName ?? "").trim(),
    approvalStatus: purchaseApproval(data.approvalStatus), status: String(data.status ?? "").trim(),
    total: finiteAmount(data.total), openValue: finiteAmount(data.openValue), issueDate: String(data.issueDate ?? "").trim() };
}

export async function fetchPurchaseOrder(branch: string, number: string): Promise<PurchaseOrder> {
  if (!/^\d{1,12}$/.test(number)) throw new Error("Número do pedido inválido.");
  const data = await purchaseApiRead(purchaseApiUrl(branch, `/${number}`));
  if (!data) throw new Error(`Pedido ${number} não encontrado na filial ${branch}.`);
  const order = normalizeOrder(data);
  if (!order || Number(order.number) !== Number(number)) throw new Error("A API retornou um pedido diferente do consultado.");
  return order;
}

export async function fetchPurchaseOrders(branch: string, numbers: string[]): Promise<PurchaseOrder[]> {
  const orders: PurchaseOrder[] = [];
  for (let index = 0; index < numbers.length; index += 3) {
    orders.push(...await Promise.all(numbers.slice(index, index + 3).map((number) => fetchPurchaseOrder(branch, number))));
  }
  return orders;
}

export async function listAvailablePurchaseOrders(branch: string, supplierCnpj: string, page: number): Promise<{
  orders: PurchaseOrder[]; page: number; totalPages: number; totalItems: number;
}> {
  const cnpj = digits(supplierCnpj);
  if (cnpj.length !== 14 || !Number.isSafeInteger(page) || page < 1 || page > 100) throw new Error("Fornecedor ou página inválidos.");
  const data = await purchaseApiRead(purchaseApiUrl(branch, "", { VIEW: "ORDERS", WITHITEMS: "0", CNPJ: cnpj,
    ONLYOPEN: "1", CLOSED: "0", PAGE: String(page), PAGESIZE: "50" }));
  if (!data || !Array.isArray(data.data) || !data.meta || typeof data.meta !== "object") throw new Error("A API não retornou a lista de pedidos esperada.");
  const meta = data.meta as Record<string, unknown>;
  const totalPages = Number(meta.totalPages);
  const totalItems = Number(meta.totalItems);
  if (!Number.isSafeInteger(totalPages) || totalPages < 0 || totalPages > 10000 ||
    !Number.isSafeInteger(totalItems) || totalItems < 0 || totalItems > 1_000_000 || data.data.length > 50) {
    throw new Error("Paginação inválida na API de pedidos.");
  }
  const orders = data.data.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row))
    .map(normalizeOrder).filter((row): row is PurchaseOrder => Boolean(row))
    .filter((row) => supplierMatches(cnpj, row.supplierCnpj) && (row.status === "OPEN" || row.status === "PARTIAL"));
  return { orders, page, totalPages, totalItems };
}

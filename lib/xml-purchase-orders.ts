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

export async function fetchPurchaseOrder(branch: string, number: string): Promise<PurchaseOrder> {
  if (!fiscalBookBranches.some((item) => item === branch) || !/^\d{1,12}$/.test(number)) throw new Error("Filial ou pedido inválido.");
  const raw = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!raw || !credentials) throw new Error("Acesso à API do Protheus não configurado.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Conexão com o Protheus inválida.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/API_V2_PO/api/v2/purchase-orders/${number}`;
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Basic ${btoa(binary)}` },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) throw new Error(`Pedido ${number} não encontrado na filial ${branch}.`);
  if (!response.ok) throw new Error(`API de pedidos indisponível na filial ${branch} (HTTP ${response.status}).`);
  const data = await response.json() as Record<string, unknown>;
  if (!data || typeof data !== "object" || Array.isArray(data) || !/^\d{1,12}$/.test(String(data.number ?? "")) ||
    Number(data.number) !== Number(number)) throw new Error("A API retornou um pedido diferente do consultado.");
  const total = Number(data.total);
  return { number: String(data.number), supplierCnpj: digits(data.supplierCnpj), supplierName: String(data.supplierName ?? "").trim(),
    approvalStatus: purchaseApproval(data.approvalStatus), status: String(data.status ?? "").trim(),
    total: Number.isFinite(total) && total >= 0 ? total : null };
}

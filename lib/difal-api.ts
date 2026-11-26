import { env } from "cloudflare:workers";
import { fiscalBookBranches, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { branchStates } from "@/lib/fiscal-agenda";
import { modalDestinationRates, simulateDifal, type DifalOrderItem } from "@/lib/difal-simulation";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

type ApiOrder = {
  number?: string; issueDate?: string; customerCode?: string; customerStore?: string;
  customerName?: string; customerState?: string; freight?: number; status?: string;
  deliveryAddress?: { state?: string; city?: string }; items?: Array<{
    item?: string; productCode?: string; description?: string; cfop?: string; tes?: string;
    total?: number; invoice?: string; series?: string;
  }>;
};
type ApiCustomer = { code?: string; store?: string; name?: string; taxId?: string;
  state?: string; stateRegistration?: string; icmsTaxpayer?: string };
type ApiProduct = { code?: string; ncm?: string; origin?: string };

function apiBase(branch: string): URL {
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw || !fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial ou conexão com o Protheus indisponível.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Conexão com o Protheus inválida.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}`;
  return url;
}

function auth(credentials: FiscalBookCredentials): string {
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

async function readApi<T>(url: URL, authorization: string, notFoundMessage?: string): Promise<T> {
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: authorization },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (response.status === 404 && notFoundMessage) throw new Error(notFoundMessage);
  if (!response.ok) throw new Error(`Protheus não respondeu à consulta (HTTP ${response.status}).`);
  const data = await response.json() as T;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Resposta incompleta do Protheus.");
  return data;
}

export async function analyzeOrderDifal(branch: string, number: string) {
  if (!fiscalBookBranches.some((code) => code === branch) || !/^\d{1,12}$/.test(number) || !branchStates[branch])
    throw new Error("Informe uma filial e um pedido válidos.");
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Guarde seu acesso ao Protheus em Administração antes da consulta.");
  const authorization = auth(credentials);
  const base = apiBase(branch);
  const orderUrl = new URL(base);
  orderUrl.pathname += `/API_V2_SO/api/v2/sales-orders/${number}`;
  const order = await readApi<ApiOrder>(orderUrl, authorization, `Pedido ${number} não localizado na filial ${branch}.`);
  if (!order.number || !order.customerCode || !order.customerStore || !Array.isArray(order.items) || !order.items.length ||
    order.items.length > 150 || order.items.some((item) => !item.item || !item.productCode || !Number.isFinite(item.total) || Number(item.total) < 0))
    throw new Error("O pedido não trouxe cliente, itens ou valores válidos.");

  const customerUrl = new URL(base);
  customerUrl.pathname += `/API_V2_CUSTOMERS/api/v2/customers/${encodeURIComponent(order.customerCode)}/${encodeURIComponent(order.customerStore)}`;
  const customer = await readApi<ApiCustomer>(customerUrl, authorization, "Cliente do pedido não localizado no Protheus.");
  if (typeof customer.icmsTaxpayer !== "string") throw new Error("O cadastro do cliente não trouxe a condição de contribuinte.");
  const destinationState = (order.deliveryAddress?.state || order.customerState || customer.state || "").trim().toUpperCase();
  const originState = branchStates[branch];
  const status = customer.icmsTaxpayer.trim() !== "2" ? "contribuinte" :
    !/^[A-Z]{2}$/.test(destinationState) ? "sem-destino" :
    destinationState === originState ? "interna" :
    !modalDestinationRates[destinationState] ? "sem-aliquota" : "simulavel";

  const uniqueProducts = [...new Set(order.items.map((item) => item.productCode!.trim()))];
  const products = new Map<string, ApiProduct>();
  if (status === "simulavel" && uniqueProducts.length <= 60) {
    for (let index = 0; index < uniqueProducts.length; index += 5) {
      await Promise.all(uniqueProducts.slice(index, index + 5).map(async (code) => {
        if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) return;
        const url = new URL(base);
        url.pathname += `/API_V2_PRODUCTS/api/v2/products/${encodeURIComponent(code)}`;
        try { products.set(code, await readApi<ApiProduct>(url, authorization)); } catch { /* A simulação mostra o item sem origem. */ }
      }));
    }
  }
  const items: DifalOrderItem[] = order.items.map((item) => {
    const product = products.get(item.productCode!.trim());
    const productOrigin = typeof product?.origin === "string" ? product.origin.trim() : "";
    const productNcm = typeof product?.ncm === "string" ? product.ncm.trim() : "";
    return { item: item.item!.trim(), productCode: item.productCode!.trim(), description: item.description?.trim() || "Produto",
      cfop: item.cfop?.trim() || "", tes: item.tes?.trim() || "", total: Number(item.total),
      origin: productOrigin || null, ncm: productNcm || null };
  });
  const freight = Number.isFinite(order.freight) && Number(order.freight) >= 0 ? Number(order.freight) : 0;
  const simulation = status === "simulavel" ? simulateDifal(originState, destinationState, items, freight) : null;
  return { branch, originState, destinationState, status, order: { number: order.number, issueDate: order.issueDate || "",
    status: order.status || "", freight, customerName: order.customerName || customer.name || "",
    deliveryCity: order.deliveryAddress?.city || "", items: items.length },
    customer: { code: order.customerCode, store: order.customerStore, taxId: customer.taxId || "",
      stateRegistration: customer.stateRegistration || "", icmsTaxpayer: customer.icmsTaxpayer.trim() },
    modalRate: modalDestinationRates[destinationState] || null, simulation };
}

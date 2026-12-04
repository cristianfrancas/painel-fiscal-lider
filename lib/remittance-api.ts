import { env } from "cloudflare:workers";
import { fiscalBookBranches, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { findInvoiceOrders, type InvoiceOrders } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

type OrderItem = { contract?: string; contractItem?: string; generatesReceivable?: boolean; invoice?: string; series?: string };
type Order = { number?: string; customerCode?: string; customerStore?: string; items?: OrderItem[] };
export type ContractItem = {
  contractItem: string; productCode?: string; description?: string; unit?: string;
  contractedQuantity?: number; billedInvoicedQuantity?: number; shippedInvoicedQuantity?: number;
  residueQuantity?: number; returnedQuantity?: number; awaitingInvoiceQuantity?: number;
  balanceToDeliver?: number; netBalance?: number; netBalanceValue?: number;
};
type ContractOrder = {
  number: string; role: string; quantity?: number; invoicedQuantity?: number;
  items?: { contractItem?: string; invoicedQuantity?: number }[];
  invoices?: { invoice: string; series: string; issueDate?: string }[];
};
export type Contract = {
  contract: string; customerCode?: string; customerStore?: string; customerName?: string;
  items: ContractItem[]; orders: ContractOrder[];
};
export type RemittanceSnapshot = {
  checkedAt: string; canceled: boolean; ambiguous: boolean; inconsistent: boolean;
  items: ContractItem[]; orders: ContractOrder[];
  balanceValue: number; remittedValueAvailable: boolean;
};
export type TrackedRemittance = {
  key: string; branch: string; invoice: string; series: string; issueDate: string;
  accessKey: string; customerName: string; customerCode: string; customerStore: string;
  contract: string; contractItems: string[]; billingOrders: string[];
  assignee: string; coAssignee?: string; createdAt: string; note: string; expectedDate: string; customerOrder: string;
  snapshot: RemittanceSnapshot | null;
};
export type StockBalance = {
  onHand: number | null; unit: string;
  warehouses: { code: string; onHand: number }[];
  error?: boolean;
};

const cleanNumber = (value: string) => value.replace(/^0+(?=\d)/, "");
const sameNumber = (a: string, b: string) => cleanNumber(a) === cleanNumber(b);
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;

function baseFor(branch: string): URL {
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw || !fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial ou conexão com o Protheus indisponível.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Conexão com o Protheus inválida.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/API_V2_SO/api/v2`;
  return url;
}

function stockBaseFor(branch: string): URL {
  const url = baseFor(branch);
  url.pathname = url.pathname.replace("/API_V2_SO/api/v2", "/API_V2_STOCK/api/v2");
  return url;
}

function auth(credentials: FiscalBookCredentials): string {
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

async function read<T>(branch: string, path: string, credentials: FiscalBookCredentials): Promise<T> {
  const url = baseFor(branch);
  url.pathname += path;
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: auth(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Consulta do Protheus indisponível na filial ${branch} (HTTP ${response.status}).`);
  const data = await response.json() as T;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Resposta incompleta do Protheus.");
  return data;
}

async function credentials(): Promise<FiscalBookCredentials> {
  const saved = await getStoredSftCredentials();
  if (!saved) throw new Error("Guarde o acesso do Protheus em Administração antes de acompanhar remessas.");
  return saved;
}

async function stockForProduct(branch: string, product: string, saved: FiscalBookCredentials): Promise<StockBalance> {
  const url = stockBaseFor(branch);
  url.pathname += `/stock/${encodeURIComponent(product)}`;
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: auth(saved) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(12_000) });
  if (response.status === 404) {
    const message = (await response.text()).slice(0, 1000);
    if (/estoque\s*\/\s*produto\s+n[aã]o\s+encontrado/i.test(message)) {
      return { onHand: null, unit: "", warehouses: [] };
    }
    throw new Error("API de estoque não localizada nessa filial.");
  }
  if (!response.ok) throw new Error(`API de estoque indisponível na filial ${branch} (HTTP ${response.status}).`);
  const result = await response.json() as { data?: { productCode?: unknown; warehouse?: unknown; onHand?: unknown; unit?: unknown }[] };
  if (!Array.isArray(result.data) || result.data.length > 200 || result.data.some((row) =>
    row.productCode !== product || typeof row.warehouse !== "string" || typeof row.onHand !== "number" ||
    !Number.isFinite(row.onHand) || typeof row.unit !== "string")) {
    throw new Error("Resposta da API de estoque inválida.");
  }
  if (!result.data.length) return { onHand: null, unit: "", warehouses: [] };
  const seen = new Set<string>();
  const warehouses = result.data.map((row) => {
    const code = (row.warehouse as string).trim();
    if (!code || seen.has(code)) throw new Error("Armazéns duplicados ou inválidos na API de estoque.");
    seen.add(code);
    return { code, onHand: row.onHand as number };
  });
  const units = new Set(result.data.map((row) => (row.unit as string).trim()).filter(Boolean));
  if (units.size > 1) throw new Error("Unidades divergentes na API de estoque.");
  return { onHand: warehouses.reduce((total, row) => total + row.onHand, 0), unit: [...units][0] ?? "", warehouses };
}

export async function stockForTrackedItems(branch: string, products: string[]): Promise<Record<string, StockBalance>> {
  if (!fiscalBookBranches.some((code) => code === branch) || !products.length || products.length > 15 ||
    products.some((code) => !/^[A-Za-z0-9._\/-]{1,60}$/.test(code)) || new Set(products).size !== products.length) {
    throw new Error("Produtos inválidos para consulta de estoque.");
  }
  const saved = await credentials();
  const balances: Record<string, StockBalance> = Object.create(null);
  for (let index = 0; index < products.length; index += 4) {
    const batch = products.slice(index, index + 4);
    const results = await Promise.allSettled(batch.map((code) => stockForProduct(branch, code, saved)));
    results.forEach((result, position) => {
      balances[batch[position]] = result.status === "fulfilled" ? result.value :
        { onHand: null, unit: "", warehouses: [], error: true };
    });
  }
  return balances;
}

async function order(branch: string, number: string, saved: FiscalBookCredentials): Promise<Order> {
  const result = await read<Order>(branch, `/sales-orders/${encodeURIComponent(number)}`, saved);
  if (!Array.isArray(result.items) || !result.items.length) throw new Error("Pedido sem itens disponíveis no Protheus.");
  return result;
}

async function contract(branch: string, number: string, saved: FiscalBookCredentials): Promise<Contract> {
  const result = await read<Contract>(branch, `/future-sales/${encodeURIComponent(number)}`, saved);
  if (!Array.isArray(result.items) || !Array.isArray(result.orders) || !result.contract) {
    throw new Error("Contrato de venda futura sem itens ou pedidos válidos.");
  }
  return result;
}

type SaleRow = {
  invoice?: string; series?: string; orderNumber?: string; contract?: string;
  contractItem?: string; futureDelivery?: string;
};

async function billedItemsOfInvoice(branch: string, invoice: InvoiceOrders, saved: FiscalBookCredentials): Promise<SaleRow[]> {
  const day = invoice.issueDate.replace(/\D/g, "");
  if (!/^20\d{6}$/.test(day)) throw new Error("A nota não trouxe uma data de emissão válida.");
  const url = baseFor(branch);
  url.pathname += "/sales";
  url.searchParams.set("VIEW", "ITEMS");
  url.searchParams.set("DATEFROM", day);
  url.searchParams.set("DATETO", day);
  url.searchParams.set("INVOICE", invoice.invoice);
  url.searchParams.set("PAGE", "1");
  url.searchParams.set("PAGESIZE", "200");
  const rows: SaleRow[] = [];
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    url.searchParams.set("PAGE", String(page));
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: auth(saved) },
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Consulta dos itens da nota indisponível (HTTP ${response.status}).`);
    const result = await response.json() as { data?: SaleRow[]; meta?: { totalPages?: number } };
    if (!Array.isArray(result.data) || !Number.isSafeInteger(result.meta?.totalPages) ||
      !result.meta?.totalPages || result.meta.totalPages > 10) throw new Error("Resposta dos itens da nota inválida ou muito extensa.");
    pages = result.meta.totalPages;
    rows.push(...result.data);
  }
  return rows.filter((row) => row.invoice && sameNumber(row.invoice, invoice.invoice) &&
    row.series === invoice.series && row.futureDelivery === "BILLING" &&
    row.contract?.trim() && row.contractItem?.trim() && row.orderNumber?.trim());
}

export function snapshotFor(record: Pick<TrackedRemittance, "contractItems" | "invoice" | "series" | "billingOrders">,
  detail: Contract, canceled: boolean): RemittanceSnapshot {
  const selected = new Set(record.contractItems);
  const items = detail.items.filter((item) => selected.has(item.contractItem));
  const orders = detail.orders.filter((entry) =>
    Array.isArray(entry.items) && entry.items.some((item) => item.contractItem && selected.has(item.contractItem)));
  const billing = orders.filter((entry) => entry.role === "BILLING" && (entry.invoices?.length ?? 0) > 0);
  const otherBilling = billing.some((entry) => !record.billingOrders.some((number) => sameNumber(number, entry.number)) ||
    entry.invoices?.some((note) => !sameNumber(note.invoice, record.invoice) || note.series !== record.series));
  const inconsistent = items.some((item) => {
    const fields = [item.contractedQuantity, item.shippedInvoicedQuantity, item.residueQuantity,
      item.returnedQuantity, item.netBalance];
    return fields.some((value) => typeof value !== "number" || !Number.isFinite(value)) ||
      Math.abs(item.contractedQuantity! - item.shippedInvoicedQuantity! - item.residueQuantity! +
        item.returnedQuantity! - item.netBalance!) > 0.001;
  });
  return {
    checkedAt: new Date().toISOString(), canceled, ambiguous: otherBilling || items.length !== selected.size, inconsistent,
    items, orders, balanceValue: items.reduce((sum, item) => sum + finite(item.netBalanceValue), 0),
    remittedValueAvailable: items.every((item) => typeof item.netBalanceValue === "number"),
  };
}

export async function lookupFutureRemittance(branch: string, mode: "order" | "invoice", number: string, series: string) {
  if (!fiscalBookBranches.some((code) => code === branch) || !/^\d{1,12}$/.test(number) ||
    (series && !/^[A-Za-z0-9]{1,5}$/.test(series))) throw new Error("Informe uma filial e um número válidos.");
  const saved = await credentials();
  let invoice: InvoiceOrders | undefined;
  let contractNumber = "";
  if (mode === "invoice") {
    const notes = (await findInvoiceOrders(env.SFT_API_BASE_URL!, branch, number, saved))
      .filter((note) => !note.canceled && (!series || note.series.toUpperCase() === series.toUpperCase()));
    if (notes.length !== 1) throw new Error(notes.length ? "Informe a série para identificar uma única nota." : "Nota ativa não localizada nessa filial.");
    invoice = notes[0];
  } else {
    const salesOrder = await order(branch, number, saved);
    const contracts = [...new Set(salesOrder.items?.filter((item) => item.generatesReceivable === true && item.contract?.trim())
      .map((item) => item.contract!) ?? [])];
    if (contracts.length !== 1) throw new Error(contracts.length ? "O pedido envolve mais de um contrato; pesquise pela nota." : "Pedido sem contrato de venda futura faturada.");
    contractNumber = contracts[0];
    const detail = await contract(branch, contractNumber, saved);
    const notes = detail.orders.filter((entry) => entry.role === "BILLING" && sameNumber(entry.number, number))
      .flatMap((entry) => entry.invoices ?? []);
    const unique = [...new Map(notes.map((note) => [`${cleanNumber(note.invoice)}|${note.series}`, note])).values()];
    if (unique.length !== 1) throw new Error("O pedido tem zero ou várias notas. Pesquise pelo número e série da NF para escolher a nota.");
    const activeInvoice = (await findInvoiceOrders(env.SFT_API_BASE_URL!, branch, unique[0].invoice, saved))
      .find((note) => note.series === unique[0].series && !note.canceled);
    if (!activeInvoice) throw new Error("A nota principal do pedido não está ativa na SF2.");
    invoice = activeInvoice;
  }
  if (!invoice) throw new Error("Nota principal não localizada.");
  const saleRows = await billedItemsOfInvoice(branch, invoice, saved);
  const contracts = [...new Set(saleRows.map((row) => row.contract!))];
  if (contracts.length !== 1 || (contractNumber && contractNumber !== contracts[0])) {
    throw new Error(contracts.length ? "A nota envolve mais de um contrato ou não corresponde ao pedido informado." : "A nota não possui itens de venda futura na API de vendas.");
  }
  contractNumber = contracts[0];
  const detail = await contract(branch, contractNumber, saved);
  const billingOrders = [...new Set(saleRows.map((row) => row.orderNumber!))];
  if (!detail.orders.some((entry) => entry.role === "BILLING" && billingOrders.some((number) => sameNumber(number, entry.number)) &&
    entry.invoices?.some((note) => sameNumber(note.invoice, invoice!.invoice) && note.series === invoice!.series))) {
    throw new Error("A nota não aparece vinculada ao contrato como faturamento da venda futura.");
  }
  const selectedItems = [...new Set(saleRows.map((row) => row.contractItem!))];
  const record: TrackedRemittance = {
    key: `remittance:${branch}:${invoice.series}:${cleanNumber(invoice.invoice)}`, branch,
    invoice: invoice.invoice, series: invoice.series, issueDate: invoice.issueDate, accessKey: invoice.accessKey,
    customerName: invoice.customerName || detail.customerName || "", customerCode: detail.customerCode || "",
    customerStore: detail.customerStore || "", contract: contractNumber, contractItems: selectedItems,
    billingOrders, assignee: "", createdAt: "", note: "", expectedDate: "", customerOrder: "",
    snapshot: null,
  };
  record.snapshot = snapshotFor(record, detail, false);
  return record;
}

export async function refreshFutureRemittance(record: TrackedRemittance): Promise<TrackedRemittance> {
  const saved = await credentials();
  const [detail, notes] = await Promise.all([
    contract(record.branch, record.contract, saved),
    findInvoiceOrders(env.SFT_API_BASE_URL!, record.branch, record.invoice, saved),
  ]);
  const active = notes.some((note) => note.series === record.series && !note.canceled && note.accessKey === record.accessKey);
  return { ...record, snapshot: snapshotFor(record, detail, !active) };
}

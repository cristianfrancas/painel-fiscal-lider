import { fiscalBookBranches, type FiscalBookCredentials } from "./fiscal-book-api.ts";
import { normalizeNumber, nfeKeyId, validNfeKey, type NfeKeyRecord } from "./nfe-keys.ts";

export type InvoiceKind = "sf1" | "sf2";
export type InvoiceHeader = {
  branch: string; invoice: string; series: string; issueDate: string; entryDate?: string;
  accessKey: string; totalValue: number; deleted: boolean; cancelDate?: string;
  supplierTaxId?: string; customerTaxId?: string; classified?: boolean; preInvoiceItems?: number;
};
export type Sf1Header = InvoiceHeader & {
  supplierName?: string; classified: boolean; itemCount: number; preInvoiceItems: number;
};
type InvoiceResponse<T = InvoiceHeader> = { apiVersion: string; data: T[] };
type InvoicePage<T = InvoiceHeader> = { data: T[]; meta: { apiVersion: string; branch?: string; page: number; pageSize: number; totalItems: number; totalPages: number; view: string } };
function sf2Version(version: string): boolean { return version === "1.0.0" || version === "1.1.0"; }
type Sf2OrderItem = { branch: string; invoice: string; series: string; issueDate: string; salesOrder: string;
  item: string; customerName: string; deleted: boolean; cancelDate: string };
export type OrderInvoice = { invoice: string; series: string; issueDate: string; customerName: string; items: number; canceled: boolean };
export type InvoiceOrders = { invoice: string; series: string; issueDate: string; accessKey: string; totalValue: number;
  customerName: string; orders: string[]; sellerCode?: string; canceled: boolean };

function invoiceBase(baseUrl: string, kind: InvoiceKind, branch: string): URL {
  const url = new URL(baseUrl);
  const dnsHostname = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dnsHostname);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/$/, "").endsWith("/rest/06") || !fiscalBookBranches.some((code) => code === branch)) {
    throw new Error("Endereço ou filial da API de notas inválidos.");
  }
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/${kind === "sf1" ? "API_V2_NFIN/api/v2/invoices-in" : "API_V2_NFOU/api/v2/invoices-out"}`;
  return url;
}

function basicHeader(credentials: FiscalBookCredentials): string {
  if (!credentials.username || !credentials.password) throw new Error("Acesso do Protheus não configurado.");
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

async function readResponse(url: URL, credentials: FiscalBookCredentials, fetcher: typeof fetch): Promise<unknown | null> {
  const response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", Authorization: basicHeader(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`API ${url.pathname.includes("NFIN") ? "SF1" : "SF2"}: filial ${url.pathname.split("/")[3]}, HTTP ${response.status}.`);
  return response.json();
}

function validHeader(row: InvoiceHeader, branch: string): boolean {
  return Boolean(row && row.branch === branch && /^\d{1,12}$/.test(row.invoice?.trim()) &&
    /^[A-Za-z0-9]{1,5}$/.test(row.series?.trim()) && typeof row.accessKey === "string" &&
    typeof row.totalValue === "number" && Number.isFinite(row.totalValue) && typeof row.deleted === "boolean");
}

export async function findInvoice(base: string, kind: InvoiceKind, branch: string, invoice: string, series: string,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<InvoiceHeader[]> {
  if (!/^\d{1,12}$/.test(invoice) || !/^[A-Za-z0-9]{1,5}$/.test(series)) throw new Error("NF ou série inválida.");
  const url = invoiceBase(base, kind, branch);
  url.pathname += `/${invoice}`;
  url.searchParams.set("SERIES", series);
  url.searchParams.set("DELETED", "N");
  const result = await readResponse(url, credentials, fetcher) as InvoiceResponse | null;
  if (result === null) return [];
  if (!(kind === "sf2" ? sf2Version(result.apiVersion) : result.apiVersion === "1.0.0") ||
    !Array.isArray(result.data) || result.data.length > 20 ||
    result.data.some((row) => !validHeader(row, branch) || normalizeNumber(row.invoice) !== normalizeNumber(invoice) || row.series.trim() !== series)) {
    throw new Error(`Resposta ${kind.toUpperCase()} inválida para a filial ${branch}.`);
  }
  return result.data.map(({ branch: code, invoice: number, series: invoiceSeries, issueDate, entryDate, accessKey, totalValue,
    deleted, cancelDate, supplierTaxId, customerTaxId, classified, preInvoiceItems }) => ({ branch: code, invoice: number, series: invoiceSeries, issueDate,
    entryDate, accessKey, totalValue, deleted, cancelDate, supplierTaxId, customerTaxId,
    classified: typeof classified === "boolean" ? classified : undefined,
    preInvoiceItems: Number.isSafeInteger(preInvoiceItems) ? preInvoiceItems : undefined }));
}

/** Consulta somente o número da NF na SF1; a chave decide qual registro pertence ao XML. */
export async function findSf1HeadersByNumber(base: string, branch: string, invoice: string,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<Sf1Header[]> {
  if (!/^\d{1,12}$/.test(invoice)) throw new Error("Número da NF de entrada inválido.");
  const url = invoiceBase(base, "sf1", branch);
  url.pathname += `/${invoice}`;
  url.searchParams.set("DELETED", "N");
  const result = await readResponse(url, credentials, fetcher) as InvoiceResponse<Sf1Header> | null;
  if (result === null) return [];
  if (result.apiVersion !== "1.0.0" || !Array.isArray(result.data) || result.data.length > 20 ||
    result.data.some((row) => !row || row.branch !== branch || typeof row.invoice !== "string" ||
      normalizeNumber(row.invoice) !== normalizeNumber(invoice) || typeof row.series !== "string" ||
      typeof row.accessKey !== "string" || typeof row.totalValue !== "number" || !Number.isFinite(row.totalValue) ||
      typeof row.deleted !== "boolean" || typeof row.classified !== "boolean" ||
      !Number.isSafeInteger(row.itemCount) || row.itemCount < 0 ||
      !Number.isSafeInteger(row.preInvoiceItems) || row.preInvoiceItems < 0)) {
    throw new Error(`Resposta SF1 inválida para a filial ${branch} e NF ${invoice}.`);
  }
  return result.data.filter((row) => !row.deleted);
}

/** Faturas podem ter número alfanumérico; a SF1 aceita esse formato na rota de consulta individual. */
export async function findSf1FaturaByNumber(base: string, branch: string, invoice: string,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<Sf1Header[]> {
  if (!/^[A-Za-z0-9._/-]{1,20}$/.test(invoice)) throw new Error("Número da fatura inválido.");
  const url = invoiceBase(base, "sf1", branch);
  url.pathname += `/${encodeURIComponent(invoice)}`;
  url.searchParams.set("DELETED", "N");
  const result = await readResponse(url, credentials, fetcher) as InvoiceResponse<Sf1Header> | null;
  if (result === null) return [];
  const normalized = (value: string) => /^\d+$/.test(value.trim()) ? normalizeNumber(value.trim()) : value.trim().toUpperCase();
  if (result.apiVersion !== "1.0.0" || !Array.isArray(result.data) || result.data.length > 20 ||
    result.data.some((row) => !row || row.branch !== branch || typeof row.invoice !== "string" ||
      normalized(row.invoice) !== normalized(invoice) || typeof row.supplierTaxId !== "string" ||
      typeof row.totalValue !== "number" || !Number.isFinite(row.totalValue) ||
      typeof row.deleted !== "boolean" || typeof row.classified !== "boolean" ||
      typeof row.entryDate !== "string")) {
    throw new Error(`Resposta SF1 inválida para a fatura ${invoice} da filial ${branch}.`);
  }
  return result.data.filter((row) => !row.deleted);
}

export async function listSf1HeadersPage(base: string, branch: string, from: string, to: string, page: number,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<{ records: Sf1Header[]; totalPages: number; totalItems: number }> {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(from) || !/^20\d{2}-\d{2}-\d{2}$/.test(to) || from > to ||
    !Number.isSafeInteger(page) || page < 1 || page > 100) throw new Error("Período ou página inválidos.");
  const url = invoiceBase(base, "sf1", branch);
  url.searchParams.set("VIEW", "HEADERS");
  url.searchParams.set("DATEFIELD", "ISSUE");
  url.searchParams.set("DATEFROM", from.replaceAll("-", ""));
  url.searchParams.set("DATETO", to.replaceAll("-", ""));
  url.searchParams.set("DELETED", "N");
  url.searchParams.set("PAGE", String(page));
  url.searchParams.set("PAGESIZE", "200");
  const result = await readResponse(url, credentials, fetcher) as InvoicePage<Sf1Header> | null;
  // A SF1 inclui documentos sem série. A chave continua sendo a identificação principal da NF-e.
  const invalidRow = Array.isArray(result?.data) ? result.data.find((row) => !row || row.branch !== branch ||
    typeof row.invoice !== "string" || !/^\d{1,12}$/.test(row.invoice.trim()) || typeof row.series !== "string" ||
    typeof row.accessKey !== "string" || typeof row.totalValue !== "number" || !Number.isFinite(row.totalValue) ||
    typeof row.deleted !== "boolean" || typeof row.issueDate !== "string" ||
    typeof row.classified !== "boolean" || !Number.isSafeInteger(row.itemCount) || row.itemCount < 0 ||
    !Number.isSafeInteger(row.preInvoiceItems) || row.preInvoiceItems < 0) : undefined;
  if (!result || !Array.isArray(result.data) || !result.meta || result.meta.apiVersion !== "1.0.0" ||
    result.meta.view !== "HEADERS" || ("dateField" in result.meta && result.meta.dateField !== "ISSUE") ||
    result.meta.page !== page || result.meta.pageSize !== 200 ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 100 ||
    !Number.isSafeInteger(result.meta.totalItems) || result.data.length > 200 ||
    invalidRow) {
    console.error("Formato da página SF1:", {
      hasData: Array.isArray(result?.data), dataLength: Array.isArray(result?.data) ? result.data.length : null,
      meta: result?.meta ? { apiVersion: result.meta.apiVersion, view: result.meta.view, page: result.meta.page,
        pageSize: result.meta.pageSize, totalPages: result.meta.totalPages, totalItems: result.meta.totalItems,
        dateField: "dateField" in result.meta ? result.meta.dateField : undefined } : null,
      invalidRow: invalidRow ? { branchMatches: invalidRow.branch === branch, invoiceNumeric: /^\d{1,12}$/.test(invalidRow.invoice?.trim()),
        seriesValid: /^[A-Za-z0-9]{1,5}$/.test(invalidRow.series?.trim()), accessKeyType: typeof invalidRow.accessKey,
        totalValueType: typeof invalidRow.totalValue, deletedType: typeof invalidRow.deleted, issueDateType: typeof invalidRow.issueDate,
        classifiedType: typeof invalidRow.classified, itemCountType: typeof invalidRow.itemCount,
        preInvoiceItemsType: typeof invalidRow.preInvoiceItems } : null,
    });
    throw new Error(`Resposta SF1 inválida para a filial ${branch}, página ${page}.`);
  }
  return { records: result.data.filter((row) => !row.deleted), totalPages: result.meta.totalPages, totalItems: result.meta.totalItems };
}

export async function findInvoiceOrders(base: string, branch: string, invoice: string,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<InvoiceOrders[]> {
  if (!/^\d{1,12}$/.test(invoice)) throw new Error("Número da NF inválido.");
  const url = invoiceBase(base, "sf2", branch);
  url.pathname += `/${invoice}`;
  url.searchParams.set("DELETED", "N");
  const result = await readResponse(url, credentials, fetcher) as InvoiceResponse<InvoiceHeader & {
    customerName: string; seller?: string; items: { salesOrder: string }[] }> | null;
  if (result === null) return [];
  if (!sf2Version(result.apiVersion) || !Array.isArray(result.data) || result.data.length > 20 ||
    result.data.some((row) => !validHeader(row, branch) || normalizeNumber(row.invoice) !== normalizeNumber(invoice) ||
      !Array.isArray(row.items) || row.items.length > 999 || row.items.some((item) => typeof item.salesOrder !== "string"))) {
    throw new Error(`Resposta SF2 inválida para a filial ${branch}.`);
  }
  return result.data.filter((row) => !row.deleted).map((row) => ({ invoice: row.invoice, series: row.series,
    issueDate: row.issueDate, accessKey: row.accessKey, totalValue: row.totalValue,
    customerName: typeof row.customerName === "string" ? row.customerName : "",
    orders: [...new Set(row.items.map((item) => item.salesOrder.trim()).filter(Boolean))],
    sellerCode: typeof row.seller === "string" ? row.seller.trim() : "",
    canceled: Boolean(row.cancelDate),
  }));
}

export async function findOrderInvoicesPage(base: string, branch: string, order: string, year: number, half: 1 | 2,
  page: number, credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<{
  invoices: OrderInvoice[]; totalPages: number; totalItems: number;
}> {
  if (!/^\d{1,12}$/.test(order) || !Number.isSafeInteger(year) || year < 2020 || year > 2100 ||
    (half !== 1 && half !== 2) || !Number.isSafeInteger(page) || page < 1 || page > 100) {
    throw new Error("Pedido, ano ou página inválidos.");
  }
  const url = invoiceBase(base, "sf2", branch);
  url.searchParams.set("VIEW", "ITEMS");
  url.searchParams.set("ORDERNUM", order);
  url.searchParams.set("DATEFROM", `${year}${half === 1 ? "0101" : "0701"}`);
  url.searchParams.set("DATETO", `${year}${half === 1 ? "0630" : "1231"}`);
  url.searchParams.set("DELETED", "N");
  url.searchParams.set("PAGE", String(page));
  url.searchParams.set("PAGESIZE", "200");
  const result = await readResponse(url, credentials, fetcher) as InvoicePage<Sf2OrderItem> | null;
  if (!result || !Array.isArray(result.data) || !result.meta || !sf2Version(result.meta.apiVersion) ||
    result.meta.view !== "ITEMS" || result.meta.page !== page || result.meta.pageSize !== 200 ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 100 ||
    !Number.isSafeInteger(result.meta.totalItems) || result.data.length > 200 ||
    result.data.some((row) => row.branch !== branch || typeof row.invoice !== "string" || !/^\d{1,12}$/.test(row.invoice.trim()) ||
      typeof row.salesOrder !== "string" || normalizeNumber(row.salesOrder) !== normalizeNumber(order) ||
      typeof row.series !== "string" || typeof row.issueDate !== "string" || typeof row.deleted !== "boolean")) {
    throw new Error(`Resposta SF2 inválida para o pedido ${order} da filial ${branch}.`);
  }
  const found = new Map<string, OrderInvoice>();
  for (const row of result.data) {
    if (row.deleted) continue;
    const key = `${row.invoice}|${row.series}|${row.issueDate}`;
    const current = found.get(key);
    if (current) current.items += 1;
    else found.set(key, { invoice: row.invoice, series: row.series, issueDate: row.issueDate,
      customerName: typeof row.customerName === "string" ? row.customerName : "", items: 1, canceled: Boolean(row.cancelDate) });
  }
  return { invoices: [...found.values()], totalPages: result.meta.totalPages, totalItems: result.meta.totalItems };
}

export async function listSf2KeysPage(base: string, branch: string, month: string, page: number,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<{ records: NfeKeyRecord[]; totalPages: number; totalItems: number; skipped: number }> {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !Number.isSafeInteger(page) || page < 1 || page > 20000) {
    throw new Error("Mês ou página inválidos.");
  }
  const url = invoiceBase(base, "sf2", branch);
  const [year, number] = month.split("-").map(Number);
  url.searchParams.set("DATEFROM", `${year}${String(number).padStart(2, "0")}01`);
  url.searchParams.set("DATETO", `${year}${String(number).padStart(2, "0")}${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, "0")}`);
  url.searchParams.set("VIEW", "HEADERS");
  url.searchParams.set("DELETED", "N");
  url.searchParams.set("PAGE", String(page));
  url.searchParams.set("PAGESIZE", "200");
  const result = await readResponse(url, credentials, fetcher) as InvoicePage | null;
  if (!result || !Array.isArray(result.data) || !result.meta) {
    throw new Error(`Resposta da SF2 sem lista ou metadados para a filial ${branch}, página ${page}.`);
  }
  const meta = result.meta;
  const issues = [
    !sf2Version(meta.apiVersion) && `versão ${String(meta.apiVersion ?? "ausente").slice(0, 20)}`,
    meta.view !== "HEADERS" && `visão ${String(meta.view ?? "ausente").slice(0, 20)}`,
    meta.page !== page && `página ${String(meta.page ?? "ausente").slice(0, 20)}`,
    meta.pageSize !== 200 && `tamanho ${String(meta.pageSize ?? "ausente").slice(0, 20)}`,
    (!Number.isSafeInteger(meta.totalPages) || meta.totalPages < 0 || meta.totalPages > 20000) &&
      `total de páginas ${String(meta.totalPages ?? "ausente").slice(0, 20)}`,
    !Number.isSafeInteger(meta.totalItems) && `total de registros ${String(meta.totalItems ?? "ausente").slice(0, 20)}`,
    result.data.length > 200 && `linhas na página ${result.data.length}`,
  ].filter(Boolean);
  if (issues.length) {
    console.error("Metadados incompatíveis da SF2", { branch, page, issues });
    throw new Error(`Metadados da SF2 inválidos para a filial ${branch}, página ${page}: ${issues.join(", ")}.`);
  }
  if (result.meta.branch && result.meta.branch !== branch || result.data.some((row) => !row || row.branch !== branch)) {
    throw new Error(`A SF2 retornou registros de outra filial para ${branch}, página ${page}.`);
  }
  const records: NfeKeyRecord[] = [];
  let skipped = 0;
  for (const row of result.data) {
    // A SF2 também contém documentos sem chave, sem série ou com número não numérico.
    // Eles não são NF-e aptas a preencher o C100 do SPED.
    const chave = typeof row.accessKey === "string" ? row.accessKey.trim() : "";
    const serie = typeof row.series === "string" ? normalizeNumber(row.series) : "";
    const numero = typeof row.invoice === "string" ? normalizeNumber(row.invoice) : "";
    if (!validNfeKey(chave) || !serie || !numero ||
      normalizeNumber(chave.slice(22, 25)) !== serie || normalizeNumber(chave.slice(25, 34)) !== numero ||
      row.deleted !== false || row.cancelDate) { skipped += 1; continue; }
    records.push({ key: nfeKeyId(branch, serie, numero), filial: branch, serie, numero, chave });
  }
  return { records, totalPages: result.meta.totalPages, totalItems: result.meta.totalItems, skipped };
}

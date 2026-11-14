import { fiscalBookBranches, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { normalizeNumber, nfeKeyId, validNfeKey, type NfeKeyRecord } from "@/lib/nfe-keys";

export type InvoiceKind = "sf1" | "sf2";
export type InvoiceHeader = {
  branch: string; invoice: string; series: string; issueDate: string; entryDate?: string;
  accessKey: string; totalValue: number; deleted: boolean; cancelDate?: string;
  supplierTaxId?: string; customerTaxId?: string;
};
type InvoiceResponse = { apiVersion: string; data: InvoiceHeader[] };
type InvoicePage = { data: InvoiceHeader[]; meta: { apiVersion: string; branch?: string; page: number; pageSize: number; totalItems: number; totalPages: number; view: string } };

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
  if (result.apiVersion !== "1.0.0" || !Array.isArray(result.data) || result.data.length > 20 ||
    result.data.some((row) => !validHeader(row, branch) || normalizeNumber(row.invoice) !== normalizeNumber(invoice) || row.series.trim() !== series)) {
    throw new Error(`Resposta ${kind.toUpperCase()} inválida para a filial ${branch}.`);
  }
  return result.data.map(({ branch: code, invoice: number, series: invoiceSeries, issueDate, entryDate, accessKey, totalValue,
    deleted, cancelDate, supplierTaxId, customerTaxId }) => ({ branch: code, invoice: number, series: invoiceSeries, issueDate,
    entryDate, accessKey, totalValue, deleted, cancelDate, supplierTaxId, customerTaxId }));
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
  if (!result || !Array.isArray(result.data) || !result.meta || result.meta.apiVersion !== "1.0.0" ||
    result.meta.view !== "HEADERS" || result.meta.page !== page || result.meta.pageSize !== 200 ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 20000 ||
    !Number.isSafeInteger(result.meta.totalItems) || result.data.length > 200 ||
    result.data.some((row) => !validHeader(row, branch))) throw new Error(`Resposta SF2 inválida para a filial ${branch}, página ${page}.`);
  const records: NfeKeyRecord[] = [];
  let skipped = 0;
  for (const row of result.data) {
    const chave = row.accessKey.trim();
    const serie = normalizeNumber(row.series);
    const numero = normalizeNumber(row.invoice);
    if (!validNfeKey(chave) || normalizeNumber(chave.slice(22, 25)) !== serie ||
      normalizeNumber(chave.slice(25, 34)) !== numero || row.deleted || row.cancelDate) { skipped += 1; continue; }
    records.push({ key: nfeKeyId(branch, serie, numero), filial: branch, serie, numero, chave });
  }
  return { records, totalPages: result.meta.totalPages, totalItems: result.meta.totalItems, skipped };
}

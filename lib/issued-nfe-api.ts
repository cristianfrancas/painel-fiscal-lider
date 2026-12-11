import { fiscalBookUrl, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { normalizeNumber, validNfeKey } from "@/lib/nfe-keys";

export type IssuedNfe = {
  invoice: string; series: string; issueDate: string; species: string; accessKey: string;
  customerCode: string; customerStore: string; deletedInProtheus: boolean;
  foundInTss: boolean; authorized: boolean; protocol: string; canceled: boolean;
  cancelProtocol: string; xmlBase64: string; error: string;
};
export type IssuedHeader = {
  branch: string; invoice: string; series: string; issueDate: string; accessKey: string;
  customerName: string; customerCode: string; totalValue: number; deleted: boolean; cancelDate: string;
};
export type IssuedMonitorHeader = IssuedHeader & { species: string; nfeStatusCode: string; customerStore?: string };
export class IssuedXmlValidationError extends Error {}

function authorization(credentials: FiscalBookCredentials): string {
  if (!credentials.username || !credentials.password) throw new Error("Acesso do Protheus não configurado.");
  const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function issuedUrl(base: string, branch: string, invoice: string, series: string): URL {
  if (!/^\d{1,12}$/.test(invoice) || !/^[A-Za-z0-9]{1,5}$/.test(series)) throw new Error("Número ou série da NF-e inválidos.");
  const url = fiscalBookUrl(base, branch, { dateFrom: "20260101", dateTo: "20260101" }, 1);
  url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", `/API_V2_NFEXML/api/v2/nfe-xml/${invoice}`);
  url.search = "";
  url.searchParams.set("SERIES", series);
  return url;
}

export async function fetchIssuedNfe(base: string, branch: string, invoice: string, series: string,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<IssuedNfe | null> {
  const url = issuedUrl(base, branch, invoice, series);
  const response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(40_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`API de XML emitido: filial ${branch}, HTTP ${response.status}.`);
  const payload = await response.json().catch(() => null) as { apiVersion?: unknown; branch?: unknown; data?: unknown } | null;
  if (payload?.apiVersion !== "1.0.1" || payload.branch !== branch || !Array.isArray(payload.data) || payload.data.length !== 1) {
    throw new Error(`Resposta da API de XML emitido inválida para a filial ${branch}.`);
  }
  const row = payload.data[0] as Partial<IssuedNfe>;
  if (!row || normalizeNumber(String(row.invoice ?? "")) !== normalizeNumber(invoice) ||
    normalizeNumber(String(row.series ?? "")) !== normalizeNumber(series) ||
    typeof row.accessKey !== "string" || typeof row.xmlBase64 !== "string" ||
    typeof row.foundInTss !== "boolean" || typeof row.authorized !== "boolean" ||
    typeof row.canceled !== "boolean" || typeof row.deletedInProtheus !== "boolean" ||
    typeof row.error !== "string") {
    throw new Error(`Dados da API de XML emitido incompatíveis para a filial ${branch}.`);
  }
  return row as IssuedNfe;
}

export function validatedIssuedXml(note: IssuedNfe, issuerCnpj: string, expectedKey?: string): Uint8Array<ArrayBuffer> {
  if (note.deletedInProtheus || note.canceled || !note.authorized || !note.foundInTss ||
    !validNfeKey(note.accessKey) || (expectedKey && note.accessKey !== expectedKey) ||
    note.accessKey.slice(6, 20) !== issuerCnpj || note.xmlBase64.length < 100 || note.xmlBase64.length > 7_000_000 ||
    !/^[A-Za-z0-9+/=]+$/.test(note.xmlBase64)) throw new IssuedXmlValidationError("O XML autorizado desta NF-e não está disponível ou não corresponde à filial.");
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = Uint8Array.from(atob(note.xmlBase64), (value) => value.charCodeAt(0)); }
  catch { throw new IssuedXmlValidationError("XML emitido retornado em formato inválido."); }
  if (bytes.byteLength > 5_000_000) throw new IssuedXmlValidationError("XML emitido excede o tamanho permitido.");
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const issuer = xml.match(/<(?:\w+:)?emit\b[^>]*>[\s\S]*?<(?:\w+:)?CNPJ>(\d{14})<\/(?:\w+:)?CNPJ>/)?.[1];
  if (!/<(?:\w+:)?nfeProc\b/.test(xml) ||
    !(xml.includes(`Id="NFe${note.accessKey}"`) || xml.includes(`Id='NFe${note.accessKey}'`)) || issuer !== issuerCnpj) {
    throw new IssuedXmlValidationError("O conteúdo do XML emitido não corresponde à chave ou ao CNPJ da filial.");
  }
  return bytes;
}

export async function listIssuedHeadersPage(base: string, branch: string, month: string, page: number,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<{ records: IssuedHeader[]; totalPages: number; totalItems: number }> {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !Number.isSafeInteger(page) || page < 1 || page > 2000) {
    throw new Error("Mês ou página inválidos.");
  }
  const [year, number] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const url = fiscalBookUrl(base, branch, {
    dateFrom: `${year}${String(number).padStart(2, "0")}01`,
    dateTo: `${year}${String(number).padStart(2, "0")}${String(lastDay).padStart(2, "0")}`,
  }, page);
  url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", "/API_V2_NFOU/api/v2/invoices-out");
  url.searchParams.delete("DATEFIELD");
  url.searchParams.delete("CANCELLED");
  url.searchParams.set("VIEW", "HEADERS");
  const response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`API SF2: filial ${branch}, HTTP ${response.status}.`);
  const result = await response.json().catch(() => null) as { data?: IssuedHeader[]; meta?: {
    apiVersion?: string; branch?: string; view?: string; page?: number; pageSize?: number; totalPages?: number; totalItems?: number;
  } } | null;
  if (!result || !Array.isArray(result.data) || !result.meta ||
    !["1.0.0", "1.1.0"].includes(result.meta.apiVersion ?? "") || result.meta.view !== "HEADERS" ||
    result.meta.page !== page || result.meta.pageSize !== 200 ||
    !Number.isSafeInteger(result.meta.totalPages) || (result.meta.totalPages ?? 0) < 0 ||
    !Number.isSafeInteger(result.meta.totalItems) || (result.meta.totalItems ?? 0) < 0 ||
    result.data.length > 200 || result.data.some((row) => row.branch !== branch || typeof row.invoice !== "string" ||
      typeof row.series !== "string" || typeof row.issueDate !== "string" || typeof row.accessKey !== "string" ||
      typeof row.totalValue !== "number" || !Number.isFinite(row.totalValue) || typeof row.deleted !== "boolean")) {
    throw new Error(`Resposta SF2 inválida para a filial ${branch}, página ${page}.`);
  }
  return { records: result.data.filter((row) => !row.deleted && !row.cancelDate && validNfeKey(row.accessKey)),
    totalPages: result.meta.totalPages!, totalItems: result.meta.totalItems! };
}

/** Lê a legenda da SF2 sem descartar notas ainda sem chave de acesso. */
export async function listIssuedMonitorPage(base: string, branch: string, date: string, page: number,
  credentials: FiscalBookCredentials, fetcher: typeof fetch = fetch): Promise<{ records: IssuedMonitorHeader[]; totalPages: number; totalItems: number }> {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(page) || page < 1 || page > 2000) {
    throw new Error("Data ou página inválida para o Monitor.");
  }
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) {
    throw new Error("Data inválida para o Monitor.");
  }
  const digits = date.replace(/-/g, "");
  const url = fiscalBookUrl(base, branch, { dateFrom: digits, dateTo: digits }, page);
  url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", "/API_V2_NFOU/api/v2/invoices-out");
  url.searchParams.delete("DATEFIELD");
  url.searchParams.delete("CANCELLED");
  url.searchParams.set("VIEW", "HEADERS");
  const response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`API SF2: filial ${branch}, HTTP ${response.status}.`);
  const result = await response.json().catch(() => null) as { data?: IssuedMonitorHeader[]; meta?: {
    apiVersion?: string; branch?: string; view?: string; page?: number; pageSize?: number; totalPages?: number; totalItems?: number;
  } } | null;
  if (!result || !Array.isArray(result.data) || !result.meta ||
    !["1.0.0", "1.1.0"].includes(result.meta.apiVersion ?? "") || result.meta.branch !== branch || result.meta.view !== "HEADERS" ||
    result.meta.page !== page || result.meta.pageSize !== 200 ||
    !Number.isSafeInteger(result.meta.totalPages) || (result.meta.totalPages ?? 0) < 0 ||
    !Number.isSafeInteger(result.meta.totalItems) || (result.meta.totalItems ?? 0) < 0 ||
    result.data.length > 200 || result.data.some((row) => row.branch !== branch || typeof row.invoice !== "string" ||
      typeof row.series !== "string" || typeof row.issueDate !== "string" || typeof row.species !== "string" ||
      typeof row.nfeStatusCode !== "string" || typeof row.accessKey !== "string" ||
      typeof row.totalValue !== "number" || !Number.isFinite(row.totalValue) || typeof row.deleted !== "boolean" ||
      typeof row.cancelDate !== "string")) {
    throw new Error(`Resposta SF2 inválida para o Monitor da filial ${branch}, página ${page}.`);
  }
  return { records: result.data, totalPages: result.meta.totalPages!, totalItems: result.meta.totalItems! };
}

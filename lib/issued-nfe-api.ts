import { fiscalBookUrl, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { normalizeNumber, validNfeKey } from "@/lib/nfe-keys";

export type IssuedNfe = {
  invoice: string; series: string; issueDate: string; species: string; accessKey: string;
  customerCode: string; customerStore: string; deletedInProtheus: boolean;
  foundInTss: boolean; authorized: boolean; protocol: string; canceled: boolean;
  cancelProtocol: string; xmlBase64: string; error: string;
};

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
    !/^[A-Za-z0-9+/=]+$/.test(note.xmlBase64)) throw new Error("O XML autorizado desta NF-e não está disponível ou não corresponde à filial.");
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = Uint8Array.from(atob(note.xmlBase64), (value) => value.charCodeAt(0)); }
  catch { throw new Error("XML emitido retornado em formato inválido."); }
  if (bytes.byteLength > 5_000_000) throw new Error("XML emitido excede o tamanho permitido.");
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const issuer = xml.match(/<(?:\w+:)?emit\b[^>]*>[\s\S]*?<(?:\w+:)?CNPJ>(\d{14})<\/(?:\w+:)?CNPJ>/)?.[1];
  if (!/<(?:\w+:)?nfeProc\b/.test(xml) ||
    !(xml.includes(`Id="NFe${note.accessKey}"`) || xml.includes(`Id='NFe${note.accessKey}'`)) || issuer !== issuerCnpj) {
    throw new Error("O conteúdo do XML emitido não corresponde à chave ou ao CNPJ da filial.");
  }
  return bytes;
}

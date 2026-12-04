import type { FiscalBookRow } from "./sft-api-format";

export const fiscalBookBranches = [
  "0101", "0102", "0103", "0104", "0105", "0106", "0107", "0108", "0109", "0110", "0111", "0112",
] as const;

export type FiscalBookPeriod = { dateFrom: string; dateTo: string };
export type FiscalBookCredentials = { username: string; password: string };
export type FiscalBookPage = {
  data: FiscalBookRow[];
  meta: { apiVersion: string; branch: string; page: number; pageSize: number; totalItems: number; totalPages: number };
};

export function supportedFiscalBookVersion(version: unknown): boolean {
  // Versões 1.x a partir de 1.1 mantêm o contrato das linhas; os campos
  // necessários são conferidos abaixo antes de qualquer importação.
  return typeof version === "string" && /^1\.(?:[1-9]\d*)\.\d+$/.test(version);
}

function validFiscalBookRow(row: unknown, branch: string): row is FiscalBookRow {
  if (!row || typeof row !== "object") return false;
  const data = row as Record<string, unknown>;
  const textFields = ["entryDate", "issueDate", "invoice", "series", "partnerCode", "partnerStore", "state",
    "cfop", "bookNote", "cancelDate", "productCode", "item", "accessKey"];
  const numericFields = ["quantity", "total", "accountingValue", "icmsBase", "icms", "icmsExempt",
    "icmsOther", "icmsComplementary", "ipiBase", "ipi", "pis", "cofins", "csll"];
  return data.branch === branch && textFields.every((key) => typeof data[key] === "string")
    && numericFields.every((key) => typeof data[key] === "number" && Number.isFinite(data[key]));
}

function validDate(value: string): boolean {
  if (!/^20\d{6}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

export function fiscalBookUrl(gatewayBaseUrl: string, branch: string, period: FiscalBookPeriod, page: number): URL {
  const base = new URL(gatewayBaseUrl);
  const dnsHostname = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(base.hostname) && !base.hostname.includes("..");
  const approvedHttp = base.protocol === "http:" && base.port === "2999" && (base.hostname === "200.187.72.81" || dnsHostname);
  if (!(base.protocol === "https:" || approvedHttp) || base.username || base.password || base.search || base.hash) {
    throw new Error("Endereço da API da SFT não autorizado.");
  }
  if (!/^01\d{2}$/.test(branch) || !validDate(period.dateFrom) || !validDate(period.dateTo) || period.dateFrom > period.dateTo
    || !Number.isSafeInteger(page) || page < 1) throw new Error("Filial, período ou página inválidos para a API da SFT.");
  const path = base.pathname.replace(/\/$/, "");
  if (!path.endsWith("/rest/06")) throw new Error("A URL base deve terminar em /rest/06.");
  base.pathname = `${path}/${branch}/API_V2_LFIS/api/v2/fiscal-book`;
  base.searchParams.set("DATEFROM", period.dateFrom);
  base.searchParams.set("DATETO", period.dateTo);
  base.searchParams.set("DATEFIELD", "ENTRY");
  base.searchParams.set("CANCELLED", "ALL");
  base.searchParams.set("DELETED", "N");
  base.searchParams.set("PAGE", String(page));
  base.searchParams.set("PAGESIZE", "200");
  return base;
}

function basicHeader({ username, password }: FiscalBookCredentials): string {
  if (!username || !password) throw new Error("Credenciais da API da SFT não configuradas.");
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export async function fetchFiscalBookPage(
  gatewayBaseUrl: string, branch: string, period: FiscalBookPeriod, page: number,
  credentials: FiscalBookCredentials, fetchPage: typeof fetch = fetch,
  filters?: { invoice?: string; series?: string },
): Promise<FiscalBookPage> {
  const authorization = basicHeader(credentials);
  const url = fiscalBookUrl(gatewayBaseUrl, branch, period, page);
  if (filters?.invoice) {
    if (!/^\d{1,12}$/.test(filters.invoice)) throw new Error("Número da NF inválido para a consulta fiscal.");
    url.searchParams.set("INVOICE", filters.invoice);
  }
  if (filters?.series) {
    if (!/^[A-Za-z0-9]{1,5}$/.test(filters.series)) throw new Error("Série inválida para a consulta fiscal.");
    url.searchParams.set("SERIES", filters.series);
  }
  const response = await fetchPage(url, {
      method: "GET", headers: { Accept: "application/json", Authorization: authorization },
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const raw = (await response.text()).slice(0, 2000);
    if (response.status === 403 && /error code:\s*1003\b/i.test(raw)) {
      throw new Error("A hospedagem bloqueou a consulta ao IP direto da API. Para conectar a SFT, a TI precisa informar um endereço de domínio que aponte para o servidor do Protheus; usuário e senha não resolvem este bloqueio. Nenhum dado foi alterado.");
    }
    let detail = "";
    try {
      const body = JSON.parse(raw) as Record<string, unknown>;
      const found = [body.message, body.errorMessage, body.error, body.detail].find((value) => typeof value === "string");
      detail = typeof found === "string" ? found : "";
    } catch { detail = raw.startsWith("<") ? "" : raw; }
    detail = detail.replace(/[\r\n\t]+/g, " ").slice(0, 350);
    throw new Error(`API da SFT: filial ${branch}, HTTP ${response.status}${detail ? ` — ${detail}` : ""}.`);
  }
  const result = await response.json() as FiscalBookPage;
  const meta = result?.meta;
  if (!Array.isArray(result?.data) || !meta || !supportedFiscalBookVersion(meta.apiVersion) || meta.branch !== branch
      || meta.page !== page || meta.pageSize !== 200 || !Number.isSafeInteger(meta.totalPages)
      || meta.totalPages < 0 || meta.totalPages > 20_000 || !Number.isSafeInteger(meta.totalItems)
      || meta.totalItems < 0 || result.data.length > 200
      || result.data.some((row) => !validFiscalBookRow(row, branch))) {
    const reason = meta && !supportedFiscalBookVersion(meta.apiVersion)
      ? ` Versão recebida: ${String(meta.apiVersion ?? "ausente").slice(0, 20)}.` : "";
    throw new Error(`Resposta da API da SFT inválida para a filial ${branch}, página ${page}.${reason}`);
  }
  return result;
}

export async function* fiscalBookPages(
  gatewayBaseUrl: string, branch: string, period: FiscalBookPeriod, credentials: FiscalBookCredentials,
  fetchPage: typeof fetch = fetch,
): AsyncGenerator<FiscalBookPage> {
  let expectedPages = 1;
  for (let page = 1; page <= expectedPages; page += 1) {
    const result = await fetchFiscalBookPage(gatewayBaseUrl, branch, period, page, credentials, fetchPage);
    expectedPages = Math.max(1, result.meta.totalPages);
    yield result;
  }
}

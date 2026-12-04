import { env } from "cloudflare:workers";
import { fiscalBookBranches, fiscalBookUrl, supportedFiscalBookVersion, type FiscalBookCredentials } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import type { FiscalBookRow } from "@/lib/sft-api-format";
import { buildBranchMonthlyModalities, isSaleCfop, MODALITIES_START, type ModalityHeader, type ModalitySaleItem } from "@/lib/crm-modalities";

type ApiPage<T> = { data: T[]; meta: { apiVersion: string; branch?: string; page: number; pageSize: number; totalItems: number; totalPages: number; view?: string } };
type SellerRow = { sellerCode?: string; sellerName?: string };

function monthPeriod(month: string): { from: string; to: string } {
  if (!/^20\d{4}$/.test(month) || month < MODALITIES_START || month > todayInBrazil().replace(/\D/g, "").slice(0, 6)) {
    throw new Error("Escolha um mês a partir de novembro de 2026 e não posterior ao atual.");
  }
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(4, 6));
  if (number < 1 || number > 12) throw new Error("Mês inválido.");
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const today = todayInBrazil().replace(/\D/g, "");
  return { from: `${month}01`, to: month === today.slice(0, 6) ? today : `${month}${String(lastDay).padStart(2, "0")}` };
}

function authorization({ username, password }: FiscalBookCredentials): string {
  if (!username || !password) throw new Error("Guarde o acesso do Protheus na Administração.");
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function apiUrl(base: string, branch: string, from: string, to: string, kind: "sft" | "sf2" | "sales" | "sellers", page: number): URL {
  const url = fiscalBookUrl(base, branch, { dateFrom: from, dateTo: to }, page);
  if (kind === "sft") {
    url.searchParams.set("DATEFIELD", "ISSUE");
    url.searchParams.set("MOVTYPE", "S");
    url.searchParams.set("CANCELLED", "N");
  } else {
    url.pathname = url.pathname.replace("/API_V2_LFIS/api/v2/fiscal-book", kind === "sf2" ?
      "/API_V2_NFOU/api/v2/invoices-out" : "/API_V2_SO/api/v2/sales");
    url.searchParams.delete("DATEFIELD");
    url.searchParams.delete("CANCELLED");
    url.searchParams.delete("DELETED");
    if (kind === "sf2") {
      url.searchParams.set("VIEW", "HEADERS");
      url.searchParams.set("TYPE", "N");
    } else {
      url.searchParams.set("VIEW", kind === "sales" ? "ITEMS" : "SUMMARY");
      if (kind === "sellers") url.searchParams.set("GROUPBY", "SELLER");
    }
  }
  return url;
}

async function fetchPage<T>(base: string, branch: string, period: { from: string; to: string },
  kind: "sft" | "sf2" | "sales" | "sellers", page: number, credentials: FiscalBookCredentials): Promise<ApiPage<T>> {
  const response = await fetch(apiUrl(base, branch, period.from, period.to, kind, page), {
    method: "GET", headers: { Accept: "application/json", Authorization: authorization(credentials) },
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`API ${kind.toUpperCase()} da filial ${branch}: HTTP ${response.status}.`);
  const result = await response.json() as ApiPage<T>;
  if (!result || !Array.isArray(result.data) || !result.meta || result.meta.page !== page ||
    !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 500 ||
    !Number.isSafeInteger(result.meta.totalItems) || result.meta.totalItems < 0 || result.data.length > 200 ||
    ((kind === "sft" || kind === "sf2") && (result.meta.pageSize !== 200 ||
      (kind === "sft" ? !supportedFiscalBookVersion(result.meta.apiVersion) :
        result.meta.apiVersion !== "1.0.0" && result.meta.apiVersion !== "1.1.0"))) ||
    (kind === "sft" && result.meta.branch !== branch) ||
    (kind === "sf2" && result.meta.view !== "HEADERS") ||
    (kind === "sales" && result.meta.view && result.meta.view !== "ITEMS") ||
    (kind === "sellers" && result.meta.view && result.meta.view !== "SUMMARY")) {
    throw new Error(`Resposta ${kind.toUpperCase()} inválida na filial ${branch}, página ${page} (versão ${result?.meta?.apiVersion ?? "não informada"}, visão ${result?.meta?.view ?? "não informada"}).`);
  }
  return result;
}

async function fetchAll<T>(base: string, branch: string, period: { from: string; to: string },
  kind: "sft" | "sf2" | "sales" | "sellers", credentials: FiscalBookCredentials): Promise<T[]> {
  const first = await fetchPage<T>(base, branch, period, kind, 1, credentials);
  const rows = [...first.data];
  const count = first.meta.totalItems;
  for (let start = 2; start <= first.meta.totalPages; start += 2) {
    const pages = await Promise.all(Array.from({ length: Math.min(2, first.meta.totalPages - start + 1) }, (_, index) =>
      fetchPage<T>(base, branch, period, kind, start + index, credentials)));
    for (const result of pages) {
      if (result.meta.totalItems !== count || result.meta.totalPages !== first.meta.totalPages) {
        throw new Error(`A base ${kind.toUpperCase()} da filial ${branch} mudou durante a consulta; tente novamente.`);
      }
      rows.push(...result.data);
    }
  }
  if (rows.length !== count) throw new Error(`Contagem da API ${kind.toUpperCase()} da filial ${branch} não confere.`);
  return rows;
}

export async function syncCrmModalityBranch(month: string, branch: string): Promise<{ branch: string; month: string; invoices: number; updatedAt: string }> {
  if (!fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial inválida.");
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const base = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!base || !credentials) throw new Error("Configure a API e guarde o acesso do Protheus na Administração.");
  const period = monthPeriod(month);
  const [headers, sftRows, salesItems] = await Promise.all([
    fetchAll<ModalityHeader>(base, branch, period, "sf2", credentials),
    fetchAll<FiscalBookRow>(base, branch, period, "sft", credentials),
    fetchAll<ModalitySaleItem>(base, branch, period, "sales", credentials),
  ]);
  if (headers.some((row) => row.branch !== branch || typeof row.invoice !== "string" || typeof row.series !== "string" ||
    typeof row.issueDate !== "string" || typeof row.totalValue !== "number" || typeof row.deleted !== "boolean") ||
    sftRows.some((row) => row.branch !== branch || typeof row.invoice !== "string" || typeof row.series !== "string" ||
      typeof row.issueDate !== "string" || (row.icmsRate !== undefined && typeof row.icmsRate !== "number")) ||
    salesItems.some((row) => typeof row.invoice !== "string" || typeof row.series !== "string" ||
      typeof row.issueDate !== "string" || typeof row.customerCode !== "string" ||
      typeof row.customerStore !== "string" || typeof row.cfop !== "string" ||
      typeof row.invoiceTotal !== "number" || !Number.isFinite(row.invoiceTotal))) {
    throw new Error(`Dados inválidos das notas da filial ${branch}; nada foi gravado.`);
  }
  const sellerNames = new Map<string, string>();
  try {
    for (const row of await fetchAll<SellerRow>(base, branch, period, "sellers", credentials)) {
      if (typeof row.sellerCode !== "string" || typeof row.sellerName !== "string" || !row.sellerCode.trim() || !row.sellerName.trim()) continue;
      sellerNames.set(row.sellerCode.trim(), row.sellerName.trim());
      sellerNames.set(row.sellerCode.trim().replace(/^0+(?=\d)/, ""), row.sellerName.trim());
    }
  } catch (error) {
    console.warn(`Consulta complementar de nomes indisponível na filial ${branch}:`, error);
  }
  const payload = buildBranchMonthlyModalities(month, branch, headers, sftRows, salesItems, sellerNames);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare("INSERT INTO crm_modality_months (month, branch, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(month, branch) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at")
    .bind(month, branch, JSON.stringify(payload), updatedAt).run();
  return { branch, month, invoices: payload.invoiceCount, updatedAt };
}

// Owner-only reconciliation of the source APIs; this does not change the stored CRM data.
export async function diagnoseCrmModalityBranch(month: string, branch: string) {
  if (!fiscalBookBranches.some((code) => code === branch)) throw new Error("Filial inválida.");
  const base = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!base || !credentials) throw new Error("Configure a API e guarde o acesso do Protheus na Administração.");
  const period = monthPeriod(month);
  const [headers, sftRows, salesItems] = await Promise.all([
    fetchAll<ModalityHeader>(base, branch, period, "sf2", credentials),
    fetchAll<FiscalBookRow>(base, branch, period, "sft", credentials),
    fetchAll<ModalitySaleItem>(base, branch, period, "sales", credentials),
  ]);
  const keyOf = (invoice: string, issueDate: string, customer: string, store: string) =>
    [String(Number(invoice)), issueDate.replace(/\D/g, "").slice(0, 8), customer.trim(), store.trim()].join("|");
  const active = new Set(headers.filter((row) => String(row.series).replace(/^0+/, "") === "2" &&
    (!row.invoiceType || row.invoiceType.trim().toUpperCase() === "N") && !row.deleted && !row.cancelDate?.trim())
    .map((row) => keyOf(row.invoice, row.issueDate, row.customerCode ?? "", row.customerStore ?? "")));
  const taxedSft = new Set(sftRows.filter((row) => String(row.series).replace(/^0+/, "") === "2" &&
    ["5116", "5117", "6116", "6117"].includes(row.cfop.replace(/\D/g, "")) &&
    String(row.movementType ?? "S").trim().toUpperCase() === "S" && !row.deleted && !row.cancelDate?.trim() &&
    typeof row.icms === "number" && row.icms > 0)
    .map((row) => keyOf(row.invoice, row.issueDate, row.partnerCode ?? "", row.partnerStore ?? "")));
  const totals: Record<string, { items: number; value: number }> = {};
  const examples: { invoice: string; cfop: string; value: number; icms: number | null; matchedSft: boolean }[] = [];
  for (const item of salesItems) {
    if (String(item.series).replace(/^0+/, "") !== "2") continue;
    const key = keyOf(item.invoice, item.issueDate, item.customerCode, item.customerStore);
    if (!active.has(key)) continue;
    const cfop = item.cfop.replace(/\D/g, "");
    const bucket = ["5922", "6922"].includes(cfop) ? "faturamento_antecipado" :
      ["5116", "5117", "6116", "6117"].includes(cfop) ?
        ((typeof item.icms === "number" && item.icms > 0) || taxedSft.has(key) ? "remessa_com_icms" : "remessa_sem_icms_identificado") :
      isSaleCfop(cfop, "2") ? "outras_vendas" : "outras_operacoes";
    const entry = totals[bucket] ?? { items: 0, value: 0 };
    entry.items++;
    entry.value += item.invoiceTotal;
    totals[bucket] = entry;
    if (["faturamento_antecipado", "remessa_sem_icms_identificado"].includes(bucket))
      examples.push({ invoice: item.invoice, cfop, value: item.invoiceTotal,
        icms: typeof item.icms === "number" ? item.icms : null, matchedSft: taxedSft.has(key) });
  }
  return { month, branch, sourceRows: { headers: headers.length, sft: sftRows.length, sales: salesItems.length },
    totals, examples: examples.sort((a, b) => b.value - a.value).slice(0, 12) };
}

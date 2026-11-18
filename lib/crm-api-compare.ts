import { env } from "cloudflare:workers";
import { canonicalCrmSeller } from "@/lib/crm-analytics";
import { getCrmData } from "@/lib/crm-store";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

const crmBranchNames: Record<string, string> = {
  "0102": "LIDER PORTO ALEGRE", "0103": "LIDER JOINVILLE", "0104": "LIDER CASCAVEL",
  "0105": "LIDER ITAJAI", "0107": "LIDER PONTA GROSSA", "0108": "LIDER CURITIBA",
  "0110": "LIDER SAO PAULO", "0111": "LIDER FLORIANOPOLIS", "0112": "LIDER LONDRINA",
};

type SalesItem = Record<string, unknown>;
type ApiPage = { data: SalesItem[]; meta: { page: number; totalPages: number; totalItems: number } };
type Totals = { lines: number; net: number; invoice: number; freight: number; returned: number };
export type CrmCompareReferenceRow = { customer: string; store: string; seller: string; series: string;
  freight: number; total: number; invoice: number };

function amount(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : 0;
}

function label(value: unknown): string { return String(value ?? "").trim(); }

function urlFor(branch: string, month: string, through: string, page: number): URL {
  const raw = env.SFT_API_BASE_URL?.trim();
  if (!raw) throw new Error("O endereço da API do Protheus não está configurado.");
  const url = new URL(raw);
  const dns = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) && !url.hostname.includes("..");
  const approvedHttp = url.protocol === "http:" && url.port === "2999" && (url.hostname === "200.187.72.81" || dns);
  if (!(url.protocol === "https:" || approvedHttp) || url.username || url.password || url.search || url.hash ||
      !url.pathname.replace(/\/$/, "").endsWith("/rest/06")) throw new Error("Endereço da API do Protheus inválido.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${branch}/API_V2_SO/api/v2/sales`;
  url.searchParams.set("VIEW", "ITEMS");
  url.searchParams.set("DATEFROM", `${month}01`);
  url.searchParams.set("DATETO", through);
  url.searchParams.set("PAGE", String(page));
  url.searchParams.set("PAGESIZE", "200");
  return url;
}

function auth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function groupKey(customer: string, store: string, seller: string): string {
  return `${customer}|${store}|${canonicalCrmSeller(seller).trim().toLocaleUpperCase("pt-BR")}`;
}

export async function compareCrmApiMonth(branch: string, month: string,
  options: { through?: string; reference?: CrmCompareReferenceRow[]; inspectCustomer?: string } = {}): Promise<unknown> {
  if (!crmBranchNames[branch] || !/^20\d{2}(0[1-9]|1[0-2])$/.test(month)) throw new Error("Filial ou mês inválido.");
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4, 6)), 0)).getUTCDate();
  const through = options.through ?? `${month}${lastDay}`;
  if (!/^20\d{6}$/.test(through) || through.slice(0, 6) !== month ||
    Number(through.slice(6)) < 1 || Number(through.slice(6)) > lastDay) throw new Error("Data final inválida.");
  if (options.reference && (options.reference.length > 5000 || options.reference.some((row) =>
    !row || !row.customer || !row.seller || !Number.isFinite(row.freight) ||
    !Number.isFinite(row.total) || !Number.isFinite(row.invoice)))) throw new Error("Base de comparação inválida.");
  if (options.inspectCustomer && !/^\d{1,12}$/.test(options.inspectCustomer)) throw new Error("Cliente inválido.");
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Guarde seu acesso ao Protheus na Administração antes da conferência.");
  const authorization = auth(credentials.username, credentials.password);
  const loadPage = async (page: number): Promise<ApiPage> => {
    const response = await fetch(urlFor(branch, month, through, page), { headers: { Accept: "application/json", Authorization: authorization },
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Vendas indisponíveis na filial ${branch} (HTTP ${response.status}).`);
    const result = await response.json() as ApiPage;
    if (!result || !Array.isArray(result.data) || !result.meta || result.meta.page !== page ||
        !Number.isSafeInteger(result.meta.totalPages) || result.meta.totalPages < 0 || result.meta.totalPages > 150 ||
        !Number.isSafeInteger(result.meta.totalItems) || result.meta.totalItems < 0 || result.data.length > 200) {
      throw new Error("A API retornou paginação inválida ou grande demais para esta conferência.");
    }
    return result;
  };

  let reference = options.reference;
  if (!reference) {
    const { entries } = await getCrmData();
    reference = entries.filter((entry) => entry.mes === month && entry.row[0] === crmBranchNames[branch])
      .map(({ row }) => ({ customer: row[1], store: row[2], seller: row[6], series: "",
        freight: row[7], total: row[8], invoice: row[9] }));
  }
  const crm = { rows: reference.length, total: 0, freight: 0, invoice: 0, groups: new Map<string, number>() };
  const referenceSeries = new Map<string, number>();
  for (const row of reference) {
    crm.total += amount(row.total); crm.freight += amount(row.freight); crm.invoice += amount(row.invoice);
    const key = groupKey(row.customer, row.store, row.seller);
    crm.groups.set(key, (crm.groups.get(key) ?? 0) + amount(row.invoice));
    if (row.series) referenceSeries.set(row.series, (referenceSeries.get(row.series) ?? 0) + 1);
  }

  const first = await loadPage(1);
  const totals: Totals = { lines: 0, net: 0, invoice: 0, freight: 0, returned: 0 };
  const series = new Map<string, Totals>();
  const roles = new Map<string, Totals>();
  const receivable = new Map<string, Totals>();
  const tes = new Map<string, Totals>();
  const sefaz = new Map<string, number>();
  const future = new Map<string, number>();
  const groups = new Map<string, number>();
  const selectedGroups = new Map<string, number>();
  const candidateGroups = new Map<string, Map<string, number>>();
  const candidateTotals = new Map<string, number>();
  const selectedRows = new Set<string>();
  const selectedSeries = new Map<string, number>();
  const selectedTotals: Totals = { lines: 0, net: 0, invoice: 0, freight: 0, returned: 0 };
  const lineIds = new Set<string>();
  let duplicateLines = 0, blankSellers = 0, missingCustomer = 0;
  const inspected: Record<string, unknown>[] = [];
  const absorb = (items: SalesItem[]) => {
    for (const item of items) {
      if (options.inspectCustomer && label(item.customerCode) === options.inspectCustomer && inspected.length < 40) {
        inspected.push(Object.fromEntries(["invoice", "series", "invoiceItem", "issueDate", "customerCode", "customerStore",
          "sellerCode", "sellerName", "orderNumber", "tes", "futureDelivery", "generatesReceivable", "movesStock",
          "netValue", "freight", "returnedValue"].map((field) => [field, item[field]])));
      }
      const key = `${label(item.invoice)}|${label(item.series)}|${label(item.invoiceItem)}`;
      if (lineIds.has(key)) duplicateLines++; else lineIds.add(key);
      const s = label(item.series) || "(vazia)";
      const bucket = series.get(s) ?? { lines: 0, net: 0, invoice: 0, freight: 0, returned: 0 };
      for (const target of [totals, bucket]) {
        target.lines++; target.net += amount(item.netValue); target.invoice += amount(item.invoiceTotal);
        target.freight += amount(item.freight); target.returned += amount(item.returnedValue);
      }
      series.set(s, bucket);
      for (const [map, group] of [
        [roles, label(item.futureDelivery) || "(vazio)"],
        [receivable, `${label(item.generatesReceivable)}|${label(item.movesStock)}`],
        [tes, label(item.tes) || "(vazio)"],
      ] as [Map<string, Totals>, string][]) {
        const value = map.get(group) ?? { lines: 0, net: 0, invoice: 0, freight: 0, returned: 0 };
        value.lines++; value.net += amount(item.netValue); value.invoice += amount(item.invoiceTotal);
        value.freight += amount(item.freight); value.returned += amount(item.returnedValue);
        map.set(group, value);
      }
      const status = label(item.sefazStatus) || "(vazio)";
      sefaz.set(status, (sefaz.get(status) ?? 0) + 1);
      const role = label(item.futureDelivery) || "(vazio)";
      future.set(role, (future.get(role) ?? 0) + 1);
      if (!label(item.sellerName)) blankSellers++;
      if (!label(item.customerCode)) missingCustomer++;
      const group = groupKey(label(item.customerCode), label(item.customerStore), label(item.sellerName));
      groups.set(group, (groups.get(group) ?? 0) + amount(item.invoiceTotal));
      if (item.generatesReceivable === true) {
        selectedTotals.lines++; selectedTotals.net += amount(item.netValue); selectedTotals.invoice += amount(item.invoiceTotal);
        selectedTotals.freight += amount(item.freight); selectedTotals.returned += amount(item.returnedValue);
        selectedGroups.set(group, (selectedGroups.get(group) ?? 0) + amount(item.invoiceTotal));
        selectedRows.add(`${s}|${group}`);
        selectedSeries.set(s, (selectedSeries.get(s) ?? 0) + 1);
        for (const [candidate, cents] of [
          ["net", amount(item.netValue) + amount(item.freight)],
          ["gross", amount(item.grossValue) + amount(item.freight)],
          ["netMinusReturns", amount(item.netValue) + amount(item.freight) - amount(item.returnedValue)],
          ["grossMinusReturns", amount(item.grossValue) + amount(item.freight) - amount(item.returnedValue)],
        ] as [string, number][]) {
          candidateTotals.set(candidate, (candidateTotals.get(candidate) ?? 0) + cents);
          const candidateMap = candidateGroups.get(candidate) ?? new Map<string, number>();
          candidateMap.set(group, (candidateMap.get(group) ?? 0) + cents);
          candidateGroups.set(candidate, candidateMap);
        }
      }
    }
  };
  absorb(first.data);
  for (let start = 2; start <= first.meta.totalPages; start += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, first.meta.totalPages - start + 1) }, (_, i) => loadPage(start + i)));
    for (const page of batch) {
      if (page.meta.totalPages !== first.meta.totalPages || page.meta.totalItems !== first.meta.totalItems) {
        throw new Error("O total da API mudou durante a conferência. Tente novamente após estabilizar o mês.");
      }
      absorb(page.data);
    }
  }
  if (totals.lines !== first.meta.totalItems) throw new Error("A quantidade de linhas da API não confere com a paginação.");
  const discrepancies = [...new Set([...crm.groups.keys(), ...groups.keys()])]
    .map((key) => ({ key, crm: crm.groups.get(key) ?? 0, api: groups.get(key) ?? 0 }))
    .filter((item) => Math.abs(item.crm - item.api) > 2)
    .sort((a, b) => Math.abs(b.api - b.crm) - Math.abs(a.api - a.crm));
  const selectedDifferences = [...new Set([...crm.groups.keys(), ...selectedGroups.keys()])]
    .map((key) => ({ key, crm: crm.groups.get(key) ?? 0, api: selectedGroups.get(key) ?? 0 }))
    .filter((item) => Math.abs(item.crm - item.api) > 2)
    .sort((a, b) => Math.abs(b.api - b.crm) - Math.abs(a.api - a.crm));
  const money = (cents: number) => Number((cents / 100).toFixed(2));
  const candidateResults = Object.fromEntries([...candidateGroups].map(([candidate, values]) => {
    const deviations = [...new Set([...crm.groups.keys(), ...values.keys()])]
      .map((key) => Math.abs((crm.groups.get(key) ?? 0) - (values.get(key) ?? 0)));
    return [candidate, { total: money(candidateTotals.get(candidate) ?? 0),
      difference: money((candidateTotals.get(candidate) ?? 0) - crm.invoice),
      mismatchedGroups: deviations.filter((deviation) => deviation > 2).length,
      absoluteGroupDifference: money(deviations.reduce((sum, value) => sum + value, 0)) }];
  }));
  const fmtTotals = (value: Totals) => ({ lines: value.lines, net: money(value.net), invoice: money(value.invoice),
    freight: money(value.freight), returned: money(value.returned) });
  return { branch, branchName: crmBranchNames[branch], month, through, inspected,
    crm: { rows: crm.rows, total: money(crm.total), freight: money(crm.freight), invoice: money(crm.invoice), groups: crm.groups.size,
      seriesRows: Object.fromEntries(referenceSeries) },
    api: { ...fmtTotals(totals), groups: groups.size, pages: first.meta.totalPages, duplicateLines, blankSellers, missingCustomer,
      receivableCandidate: { ...fmtTotals(selectedTotals), groups: selectedGroups.size, groupedRows: selectedRows.size,
        seriesLines: Object.fromEntries(selectedSeries) },
      series: Object.fromEntries([...series].map(([key, value]) => [key, fmtTotals(value)])),
      roles: Object.fromEntries([...roles].map(([key, value]) => [key, fmtTotals(value)])),
      receivable: Object.fromEntries([...receivable].map(([key, value]) => [key, fmtTotals(value)])),
      tes: Object.fromEntries([...tes].sort((a, b) => b[1].invoice - a[1].invoice).slice(0, 30).map(([key, value]) => [key, fmtTotals(value)])),
      sefaz: Object.fromEntries(sefaz), future: Object.fromEntries(future) },
    comparison: { invoiceDifference: money(totals.invoice - crm.invoice), groupDiscrepancies: discrepancies.length,
      biggestDifferences: discrepancies.slice(0, 8).map((item) => ({ ...item, crm: money(item.crm), api: money(item.api) })),
      selectedDifference: money(selectedTotals.invoice - crm.invoice), selectedGroupDiscrepancies: selectedDifferences.length,
      candidates: candidateResults,
      selectedBiggestDifferences: selectedDifferences.slice(0, 15).map((item) => ({ ...item, crm: money(item.crm), api: money(item.api) })) },
  };
}

import { env } from "cloudflare:workers";
import { getCrmActor } from "@/lib/fiscal-access";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { MODALITIES_START, MODALITY_BRANCH_NAMES, modalityBranchesForCrmScope, summarizeFutureDelivery, type BranchMonthlyModalities, type ModalityDocument, type ModalityRateDocument } from "@/lib/crm-modalities";

export const dynamic = "force-dynamic";

type Counter = { modality1: number; modality2: number; value1: number; value2: number };
const empty = (): Counter => ({ modality1: 0, modality2: 0, value1: 0, value2: 0 });
const dateDigits = (value: string) => value.replace(/\D/g, "").slice(0, 8);
const validDate = (value: string) => {
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === value;
};

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword || !actor.crmModalitiesAccess) {
    return Response.json({ error: "Acesso a NFE e NFS-E não autorizado." }, { status: 403 });
  }
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const url = new URL(request.url);
  const current = dateDigits(todayInBrazil()).slice(0, 6);
  const from = url.searchParams.get("de") || MODALITIES_START;
  const to = url.searchParams.get("ate") || current;
  const branch = url.searchParams.get("filial") || "";
  const seller = url.searchParams.get("vendedor") || "";
  const modality = url.searchParams.get("modalidade") || "";
  const rate = url.searchParams.get("aliquota") || "";
  const lastDay = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(4, 6)), 0)).getUTCDate();
  const dateFrom = url.searchParams.get("dataDe") || `${from.slice(0, 4)}-${from.slice(4, 6)}-01`;
  const dateTo = url.searchParams.get("dataAte") || `${to.slice(0, 4)}-${to.slice(4, 6)}-${String(lastDay).padStart(2, "0")}`;
  const page = Number(url.searchParams.get("pagina") || "1");
  const pageSize = 50;
  if (!/^20\d{4}$/.test(from) || !/^20\d{4}$/.test(to) || Number(from.slice(4)) < 1 || Number(from.slice(4)) > 12 ||
    Number(to.slice(4)) < 1 || Number(to.slice(4)) > 12 || from < MODALITIES_START || to > current || from > to ||
    seller.length > 120 || !["", "1", "2"].includes(modality) ||
    (rate && rate !== "sem" && !/^\d{1,3}(?:\.\d{1,4})?%$/.test(rate)) ||
    !validDate(dateFrom) || !validDate(dateTo) || dateFrom > dateTo ||
    dateDigits(dateFrom) < `${from}01` || dateDigits(dateTo) > `${to}${String(lastDay).padStart(2, "0")}` ||
    !Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  const allowedBranches = modalityBranchesForCrmScope(actor.crmBranches);
  if (!allowedBranches.length || (branch && !allowedBranches.includes(branch))) {
    return Response.json({ error: "Filial fora do seu acesso." }, { status: 403 });
  }
  const selectedBranches = branch ? [branch] : allowedBranches;
  try {
    const result = await env.DB.prepare("SELECT month, branch, payload, updated_at AS updatedAt FROM crm_modality_months WHERE month BETWEEN ? AND ? ORDER BY month, branch")
      .bind(from, to).all<{ month: string; branch: string; payload: string; updatedAt: string }>();
    const source = result.results.filter((item) => selectedBranches.includes(item.branch)).map((item) => ({
      ...item, parsed: JSON.parse(item.payload) as BranchMonthlyModalities,
    })).filter((item) => item.parsed.version === 5);
    const icmsComplete = source.length > 0 && source.every((item) => item.parsed.icmsReady === true);
    const futureComplete = source.length > 0 && source.every((item) =>
      item.parsed.futureBasis === "cfop" && Array.isArray(item.parsed.futureRemittances));
    const sellers = new Set<string>();
    const availableRates = new Set<string>();
    const documents: ModalityDocument[] = [];
    const rateDocuments: ModalityRateDocument[] = [];
    const loadedByMonth = new Map<string, number>();
    for (const row of source) {
      if (row.parsed.month !== row.month || row.parsed.branch !== row.branch ||
        !Array.isArray(row.parsed.documents) || !Array.isArray(row.parsed.rateDocuments)) {
        throw new Error("Base de modalidades inconsistente.");
      }
      loadedByMonth.set(row.month, (loadedByMonth.get(row.month) ?? 0) + 1);
      for (const item of row.parsed.documents) {
        sellers.add(item.sellerName);
        if ((item.futureBillingValue ?? 0) > 0) availableRates.add("0%");
        if (seller && item.sellerName !== seller) continue;
        if (modality && item.series !== (modality === "1" ? "2" : "R")) continue;
        const issued = dateDigits(item.issueDate);
        if (issued < dateDigits(dateFrom) || issued > dateDigits(dateTo)) continue;
        documents.push(item);
      }
      for (const item of row.parsed.rateDocuments) {
        sellers.add(item.sellerName);
        if (!item.rates.length) availableRates.add("sem");
        for (const entry of item.rates) availableRates.add(entry.rate);
        if (seller && item.sellerName !== seller) continue;
        const issued = dateDigits(item.issueDate);
        if (issued < dateDigits(dateFrom) || issued > dateDigits(dateTo)) continue;
        rateDocuments.push(item);
      }
    }
    const rateOrder = (item: ModalityRateDocument | ModalityDocument, order: string) =>
      [item.branch, item.customerCode.trim(), item.customerStore.trim(), order].join("|");
    const matchedOrders = new Set(rateDocuments.filter((item) => item.rates.some((entry) => entry.rate === rate))
      .flatMap((item) => item.orderNumbers.map((order) => rateOrder(item, order))));
    const ordersWithRate = new Set(rateDocuments.filter((item) => item.rates.length)
      .flatMap((item) => item.orderNumbers.map((order) => rateOrder(item, order))));
    const filteredDocuments = rate ? documents.filter((item) => item.series === "2" &&
      (rate === "0%" && futureComplete ? (item.futureBillingValue ?? 0) > 0 :
        rate === "sem" ? !item.rates.length && !item.orderNumbers.some((order) => ordersWithRate.has(rateOrder(item, order))) :
        item.rates.some((entry) => entry.rate === rate) || item.orderNumbers.some((order) => matchedOrders.has(rateOrder(item, order))))) : documents;
    const futureDelivery = futureComplete ? summarizeFutureDelivery(filteredDocuments,
      source.flatMap((row) => row.parsed.futureRemittances ?? []).filter((item) => {
        const issued = dateDigits(item.issueDate);
        return modality !== "2" && issued >= dateDigits(dateFrom) && issued <= dateDigits(dateTo) &&
          (!seller || item.sellerName === seller) && (!rate || (rate === "sem" ? !item.rates.length : item.rates.includes(rate)));
      })) : { billingValue: 0, remittanceValue: 0 };
    const totals = empty();
    const byMonth = new Map<string, Counter & { month: string; loadedBranches: number }>();
    const byBranch = new Map<string, Counter & { branch: string; name: string }>();
    const bySeller = new Map<string, Counter & { seller: string }>();
    const byRate = new Map<string, { invoices: number; value: number }>();
    let withoutRate = 0;
    let icmsTotal = 0;
    for (const item of filteredDocuments) {
      const monthKey = dateDigits(item.issueDate).slice(0, 6);
      const month = byMonth.get(monthKey) ?? { month: monthKey, loadedBranches: loadedByMonth.get(monthKey) ?? 0, ...empty() };
      const filial = byBranch.get(item.branch) ?? { branch: item.branch, name: MODALITY_BRANCH_NAMES[item.branch], ...empty() };
      const vendedor = bySeller.get(item.sellerName) ?? { seller: item.sellerName, ...empty() };
      for (const target of [totals, month, filial, vendedor]) {
        if (item.series === "2") { target.modality1++; target.value1 += item.value; }
        else { target.modality2++; target.value2 += item.value; }
      }
      byMonth.set(monthKey, month); byBranch.set(item.branch, filial); bySeller.set(item.sellerName, vendedor);
    }
    if (modality !== "2") for (const item of rateDocuments) {
      icmsTotal += rate ? rate === "sem" ? !item.rates.length ? item.icmsTotal ?? 0 : 0 : item.icmsByRate?.[rate] ?? 0 : item.icmsTotal ?? 0;
      if (!item.rates.length) withoutRate++;
      for (const entry of item.rates) {
        if (rate && rate !== entry.rate) continue;
        if (entry.rate === "0%" && futureComplete) continue;
        const currentRate = byRate.get(entry.rate) ?? { invoices: 0, value: 0 };
        currentRate.invoices++; currentRate.value += entry.value;
        byRate.set(entry.rate, currentRate);
      }
    }
    if (futureComplete && modality !== "2") {
      const futureCount = filteredDocuments.filter((item) => item.series === "2" && (item.futureBillingValue ?? 0) > 0).length;
      if (futureCount > 0) byRate.set("0%", { invoices: futureCount, value: futureDelivery.billingValue });
    }
    const months: string[] = [];
    for (let year = Number(from.slice(0, 4)), month = Number(from.slice(4)); year * 100 + month <= Number(to);) {
      months.push(`${year}${String(month).padStart(2, "0")}`);
      month += 1; if (month > 12) { month = 1; year += 1; }
    }
    filteredDocuments.sort((a, b) => dateDigits(b.issueDate).localeCompare(dateDigits(a.issueDate)) ||
      b.branch.localeCompare(a.branch) || b.invoice.localeCompare(a.invoice));
    return Response.json({ from, to, branch, seller, modality, rate, dateFrom, dateTo,
      branches: allowedBranches.map((code) => ({ code, name: MODALITY_BRANCH_NAMES[code] })),
      sellers: [...sellers].sort((a, b) => a.localeCompare(b, "pt-BR")),
      availableRates: [...availableRates].sort((a, b) => parseFloat(a) - parseFloat(b)), months, totals,
      byMonth: months.map((month) => byMonth.get(month) ?? { month, loadedBranches: loadedByMonth.get(month) ?? 0, ...empty() }),
      byBranch: [...byBranch.values()].sort((a, b) => a.branch.localeCompare(b.branch)),
      bySeller: [...bySeller.values()].sort((a, b) =>
        b.value1 + b.value2 - a.value1 - a.value2 || a.seller.localeCompare(b.seller, "pt-BR")),
      rates: [...byRate.entries()].map(([label, { invoices, value }]) => ({ rate: label, invoices, value,
        share: rateDocuments.length ? invoices / rateDocuments.length : 0 }))
        .sort((a, b) => Number.parseFloat(a.rate) - Number.parseFloat(b.rate)),
      withoutRate, documents: { page, pageSize, total: filteredDocuments.length,
        rows: filteredDocuments.slice((page - 1) * pageSize, page * pageSize) },
      icms: { value: icmsComplete ? icmsTotal : null, complete: icmsComplete },
      futureDelivery: { ...futureDelivery, complete: futureComplete },
      coverage: { loaded: source.length, expected: months.length * selectedBranches.length,
        lastUpdatedAt: source.map((row) => row.updatedAt).sort().at(-1) ?? null },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha no relatório de modalidades:", error);
    return Response.json({ error: "Não foi possível consultar Modalidades." }, { status: 503 });
  }
}

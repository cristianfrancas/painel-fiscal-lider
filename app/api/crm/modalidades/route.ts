import { env } from "cloudflare:workers";
import { getCrmActor } from "@/lib/fiscal-access";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { MODALITIES_START, MODALITY_BRANCH_NAMES, modalityBranchesForCrmScope, type BranchMonthlyModalities } from "@/lib/crm-modalities";

export const dynamic = "force-dynamic";

type Counter = { modality1: number; modality2: number; value1: number; value2: number };
const empty = (): Counter => ({ modality1: 0, modality2: 0, value1: 0, value2: 0 });
const add = (target: Counter, value: Counter) => {
  target.modality1 += value.modality1; target.modality2 += value.modality2;
  target.value1 += value.value1; target.value2 += value.value2;
};

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword || !actor.crmModalitiesAccess) {
    return Response.json({ error: "Acesso a Modalidades não autorizado." }, { status: 403 });
  }
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const url = new URL(request.url);
  const current = todayInBrazil().replace(/\D/g, "").slice(0, 6);
  const from = url.searchParams.get("de") || MODALITIES_START;
  const to = url.searchParams.get("ate") || current;
  const branch = url.searchParams.get("filial") || "";
  const seller = url.searchParams.get("vendedor") || "";
  if (!/^20\d{4}$/.test(from) || !/^20\d{4}$/.test(to) || Number(from.slice(4)) < 1 || Number(from.slice(4)) > 12 ||
    Number(to.slice(4)) < 1 || Number(to.slice(4)) > 12 || from < MODALITIES_START || to > current || from > to ||
    seller.length > 120) return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  const allowedBranches = modalityBranchesForCrmScope(actor.crmBranches);
  if (!allowedBranches.length || (branch && !allowedBranches.includes(branch))) {
    return Response.json({ error: "Filial fora do seu acesso." }, { status: 403 });
  }
  const selectedBranches = branch ? [branch] : allowedBranches;
  try {
    const result = await env.DB.prepare("SELECT month, branch, payload, updated_at AS updatedAt FROM crm_modality_months WHERE month BETWEEN ? AND ? ORDER BY month, branch")
      .bind(from, to).all<{ month: string; branch: string; payload: string; updatedAt: string }>();
    const source = result.results.filter((item) => {
      if (!selectedBranches.includes(item.branch)) return false;
      const parsed = JSON.parse(item.payload) as BranchMonthlyModalities;
      return parsed.version === 2;
    });
    const sellers = new Set<string>();
    for (const row of source) {
      const parsed = JSON.parse(row.payload) as BranchMonthlyModalities;
      if (parsed.month !== row.month || parsed.branch !== row.branch) throw new Error("Base de modalidades inconsistente.");
      for (const item of parsed.sellers) sellers.add(item.name);
    }
    const totals = empty();
    const byMonth = new Map<string, Counter & { month: string; loadedBranches: number }>();
    const byBranch = new Map<string, Counter & { branch: string; name: string }>();
    const bySeller = new Map<string, Counter & { seller: string }>();
    const byRate = new Map<string, { invoices: number; value: number }>();
    let withoutRate = 0;
    for (const row of source) {
      const parsed = JSON.parse(row.payload) as BranchMonthlyModalities;
      const month = byMonth.get(row.month) ?? { month: row.month, loadedBranches: 0, ...empty() };
      month.loadedBranches += 1;
      byMonth.set(row.month, month);
      const filial = byBranch.get(row.branch) ?? { branch: row.branch, name: MODALITY_BRANCH_NAMES[row.branch], ...empty() };
      byBranch.set(row.branch, filial);
      for (const item of parsed.sellers) {
        if (seller && item.name !== seller) continue;
        add(totals, item); add(month, item); add(filial, item);
        const vendedor = bySeller.get(item.name) ?? { seller: item.name, ...empty() };
        add(vendedor, item); bySeller.set(item.name, vendedor);
        withoutRate += item.withoutRate;
        for (const rate of item.rates) {
          const current = byRate.get(rate.rate) ?? { invoices: 0, value: 0 };
          current.invoices += rate.invoices;
          current.value += rate.value;
          byRate.set(rate.rate, current);
        }
      }
    }
    const months: string[] = [];
    for (let year = Number(from.slice(0, 4)), month = Number(from.slice(4)); year * 100 + month <= Number(to);) {
      months.push(`${year}${String(month).padStart(2, "0")}`);
      month += 1; if (month > 12) { month = 1; year += 1; }
    }
    return Response.json({ from, to, branch, seller, branches: allowedBranches.map((code) => ({ code, name: MODALITY_BRANCH_NAMES[code] })),
      sellers: [...sellers].sort((a, b) => a.localeCompare(b, "pt-BR")), months, totals,
      byMonth: months.map((month) => byMonth.get(month) ?? { month, loadedBranches: 0, ...empty() }),
      byBranch: [...byBranch.values()].sort((a, b) => b.modality1 + b.modality2 - a.modality1 - a.modality2),
      bySeller: [...bySeller.values()].sort((a, b) => b.modality1 + b.modality2 - a.modality1 - a.modality2),
      rates: [...byRate.entries()].map(([rate, { invoices, value }]) => ({ rate, invoices, value, share: totals.modality1 ? invoices / totals.modality1 : 0 }))
        .sort((a, b) => Number.parseFloat(a.rate) - Number.parseFloat(b.rate)),
      withoutRate, coverage: { loaded: source.length, expected: months.length * selectedBranches.length,
        lastUpdatedAt: source.map((row) => row.updatedAt).sort().at(-1) ?? null },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha no relatório de modalidades:", error);
    return Response.json({ error: "Não foi possível consultar Modalidades." }, { status: 503 });
  }
}

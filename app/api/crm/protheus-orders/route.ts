import { getCrmActor } from "@/lib/fiscal-access";
import { getCrmData } from "@/lib/crm-store";
import { analyzeCrm } from "@/lib/crm-analytics";
import { crmFilters } from "@/lib/crm-query";
import { crmBranchAllowed, scopeCrmEntries, scopeCrmFilters } from "@/lib/crm-scope";
import { getCrmProtheusOrders } from "@/lib/crm-protheus-orders";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  try {
    const requested = crmFilters(new URL(request.url));
    if (!crmBranchAllowed(actor.crmBranches, requested.filial)) return Response.json({ error: "Filial não autorizada." }, { status: 403 });
    const { entries } = await getCrmData();
    const scoped = scopeCrmEntries(entries, actor.crmBranches);
    const report = analyzeCrm(scoped, scopeCrmFilters(requested, actor.crmBranches, scoped));
    if (!report.totals || !report.filters) return Response.json({ error: "Não há base do CRM para este período." }, { status: 400 });
    if (requested.vendedor && !report.sellers.includes(requested.vendedor)) return Response.json({ error: "Vendedor não encontrado neste acesso." }, { status: 400 });
    const result = await getCrmProtheusOrders(report.filters.de, report.filters.ate, report.filters.filial,
      report.filters.vendedor, actor.crmBranches, scoped);
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Falha ao consultar pedidos do Protheus para o CRM:", error);
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar os pedidos no Protheus." },
      { status: 502, headers: { "Cache-Control": "private, no-store" } });
  }
}

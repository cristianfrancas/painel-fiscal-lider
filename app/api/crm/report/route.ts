import { analyzeCrm } from "@/lib/crm-analytics";
import { crmFilters } from "@/lib/crm-query";
import { getCrmData } from "@/lib/crm-store";
import { getCrmActor } from "@/lib/fiscal-access";
import { crmBranchAllowed, scopeCrmEntries, scopeCrmFilters } from "@/lib/crm-scope";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  try {
    const { entries, imports, storageAvailable } = await getCrmData();
    const requested = crmFilters(new URL(request.url));
    if (!crmBranchAllowed(actor.crmBranches, requested.filial)) return Response.json({ error: "Esta filial não pertence ao seu acesso." }, { status: 403 });
    const scopedEntries = scopeCrmEntries(entries, actor.crmBranches);
    const report = analyzeCrm(scopedEntries, scopeCrmFilters(requested, actor.crmBranches, scopedEntries));
    return Response.json({ ...report, imports: actor.crmBranches.length ? [] : imports, storageAvailable }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar o CRM:", error);
    return Response.json({ error: "Não foi possível carregar o CRM." }, { status: 503 });
  }
}

import { analyzeCrm } from "@/lib/crm-analytics";
import { crmFilters } from "@/lib/crm-query";
import { getCrmData } from "@/lib/crm-store";
import { getCrmActor } from "@/lib/fiscal-access";
import { scopeCrmEntries, scopeCrmFilters } from "@/lib/crm-scope";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  try {
    const { entries, imports, storageAvailable } = await getCrmData();
    const report = analyzeCrm(scopeCrmEntries(entries, actor.crmBranch), scopeCrmFilters(crmFilters(new URL(request.url)), actor.crmBranch));
    return Response.json({ ...report, imports: actor.crmBranch ? [] : imports, storageAvailable }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar o CRM:", error);
    return Response.json({ error: "Não foi possível carregar o CRM." }, { status: 503 });
  }
}

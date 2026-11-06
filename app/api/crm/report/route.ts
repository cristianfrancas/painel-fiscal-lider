import { analyzeCrm } from "@/lib/crm-analytics";
import { crmFilters } from "@/lib/crm-query";
import { getCrmData } from "@/lib/crm-store";
import { getCrmActor } from "@/lib/fiscal-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  try {
    const { entries, imports, storageAvailable } = await getCrmData();
    const report = analyzeCrm(entries, crmFilters(new URL(request.url)));
    return Response.json({ ...report, imports, storageAvailable }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar o CRM:", error);
    return Response.json({ error: "Não foi possível carregar o CRM." }, { status: 503 });
  }
}

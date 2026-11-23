import { getCrmActor } from "@/lib/fiscal-access";
import { diagnoseCrmModalityBranch } from "@/lib/crm-modalities-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor?.owner) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const url = new URL(request.url);
  const month = url.searchParams.get("mes") || "";
  const branch = url.searchParams.get("filial") || "";
  try {
    return Response.json(await diagnoseCrmModalityBranch(month, branch), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Consulta indisponível." }, { status: 503 });
  }
}

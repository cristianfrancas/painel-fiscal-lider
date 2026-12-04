import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { listPricingGroups } from "@/lib/pricing-protheus";
import { isInternalPricingGroup } from "@/lib/pricing-groups";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor?.owner) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const branch = new URL(request.url).searchParams.get("branch") ?? "";
  if (!branchAllowed(actor.portalAccess, branch)) return Response.json({ error: "Filial não autorizada." }, { status: 403 });
  try {
    const groups = await listPricingGroups(branch);
    return Response.json({ branch, groups: groups.map((group) => ({ ...group, excluded: isInternalPricingGroup(group.name) })) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar os grupos." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

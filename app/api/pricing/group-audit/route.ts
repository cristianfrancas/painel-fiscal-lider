import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { listPricingGroups, samplePricingGroupProducts } from "@/lib/pricing-protheus";
import { isPricingResaleGroup } from "@/lib/pricing-groups";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor?.owner) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const branch = params.get("branch") ?? "";
  if (!branchAllowed(actor.portalAccess, branch)) return Response.json({ error: "Filial não autorizada." }, { status: 403 });
  try {
    const groups = await listPricingGroups(branch);
    const sampleCodes = (params.get("sample") ?? "").split(",").filter(Boolean);
    if (sampleCodes.length > 12 || sampleCodes.some((code) => !groups.some((group) => group.code === code)))
      throw new Error("Grupos para amostra inválidos.");
    const samples = await Promise.all(sampleCodes.map((code) => samplePricingGroupProducts(branch, code)));
    return Response.json({ branch, groups: groups.map((group) => ({ ...group, excluded: !isPricingResaleGroup(group.code, group.name) })), samples },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar os grupos." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

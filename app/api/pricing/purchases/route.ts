import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { latestPricingPurchases } from "@/lib/pricing-protheus";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const branch = params.get("branch") ?? "";
  if (!branchAllowed(actor.portalAccess, branch)) return Response.json({ error: "Filial não autorizada." }, { status: 403 });
  try {
    const codes = (params.get("codes") ?? "").split(",").filter(Boolean);
    const result = await latestPricingPurchases(branch, codes);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar as compras." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

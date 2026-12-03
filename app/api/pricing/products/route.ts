import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { pricingProductDetails, searchPricingProducts } from "@/lib/pricing-protheus";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const branch = params.get("branch") ?? "";
  if (!branchAllowed(actor.portalAccess, branch)) return Response.json({ error: "Filial não autorizada." }, { status: 403 });
  try {
    const code = params.get("code");
    const result = code ? await pricingProductDetails(branch, code) :
      await searchPricingProducts(branch, params.get("q") ?? "", Number(params.get("page") ?? "1"));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar os produtos." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

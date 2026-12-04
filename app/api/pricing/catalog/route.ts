import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { listCompetitorPrices } from "@/lib/pricing-catalog";
import { listPricingMarket } from "@/lib/pricing-market";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const id = params.get("competitorId") ?? "";
  const page = Number(params.get("page") ?? "1");
  const query = (params.get("q") ?? "").trim();
  if (!/^[a-f0-9-]{36}$/.test(id) || !Number.isInteger(page) || page < 1 || page > 1000 || query.length > 80)
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  try {
    const market = await listPricingMarket();
    const competitor = market.competitors.find((row) => row.id === id && row.active &&
      row.branchCodes.some((branch) => branchAllowed(actor.portalAccess, branch)));
    if (!competitor) return Response.json({ error: "Concorrente não disponível para sua conta." }, { status: 404 });
    const result = await listCompetitorPrices(competitor, page, query, params.get("refresh") === "1");
    return Response.json(result, { headers: noStore });
  } catch (error) {
    console.error("Pricing catalog read failed", error);
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar os preços." },
      { status: 502, headers: noStore });
  }
}

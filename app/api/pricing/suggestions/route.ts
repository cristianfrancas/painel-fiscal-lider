import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { collectLinkedProduct, publicProductUrls } from "@/lib/pricing-collector";
import { listPricingMarket } from "@/lib/pricing-market";
import { suggestMarketProducts } from "@/lib/pricing-similarity";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin ||
    !request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Solicitação inválida." }, { status: 403 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.competitorId !== "string" || typeof body.branch !== "string" ||
      !branchAllowed(actor.portalAccess, body.branch)) throw new Error("Concorrente ou filial inválidos.");
    const market = await listPricingMarket();
    const competitor = market.competitors.find((row) => row.id === body.competitorId && row.active && row.branchCodes.includes(body.branch as string));
    if (!competitor) throw new Error("Concorrente não está ativo para essa filial.");
    if (body.action === "preview") {
      if (typeof body.url !== "string") throw new Error("Página inválida.");
      return Response.json({ preview: await collectLinkedProduct(competitor.website, body.url), checkedAt: new Date().toISOString() }, { headers: noStore });
    }
    if (body.action !== "suggest" || !Array.isArray(body.products) || body.products.length > 50 ||
      body.products.some((item) => !item || typeof item !== "object" ||
        typeof item.code !== "string" || !/^[A-Za-z0-9._-]{1,40}$/.test(item.code) ||
        typeof item.description !== "string" || item.description.length > 200)) throw new Error("Lista de produtos inválida.");
    const urls = await publicProductUrls(competitor.website);
    return Response.json({ suggestions: suggestMarketProducts(body.products, urls), catalogUrls: urls.length,
      checkedAt: new Date().toISOString() }, { headers: noStore });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível comparar os catálogos." },
      { status: 502, headers: noStore });
  }
}

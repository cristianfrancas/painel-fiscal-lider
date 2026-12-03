import { getPricingActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { collectLinkedProduct, testCompetitorConnection } from "@/lib/pricing-collector";
import { listPricingMarket, pricingLinkWithCompetitor, recordPriceObservation, saveCompetitor, saveProductLink, updateLinkClassification } from "@/lib/pricing-market";
import { pricingProductDetails } from "@/lib/pricing-protheus";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function GET(): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  try {
    const data = await listPricingMarket();
    const competitors = data.competitors.filter((row) => actor.owner || row.branchCodes.some((code) => branchAllowed(actor.portalAccess, code)));
    const ids = new Set(competitors.map((row) => row.id));
    const links = data.links.filter((row) => ids.has(row.competitorId) && branchAllowed(actor.portalAccess, row.branch));
    const linkIds = new Set(links.map((row) => row.id));
    return Response.json({ competitors, links, observations: data.observations.filter((row) => linkIds.has(row.linkId)) }, { headers: noStore });
  } catch (error) {
    console.error("Pricing market read failed", error);
    return Response.json({ error: "Não foi possível carregar os concorrentes." }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getPricingActor();
  if (!actor?.owner) return Response.json({ error: "Apenas o administrador pode configurar as pesquisas." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin ||
    !request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Solicitação inválida." }, { status: 403 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (body.action === "save-competitor") {
      const id = await saveCompetitor(body, actor.username);
      return Response.json({ id }, { headers: noStore });
    }
    if (body.action === "save-link") {
      if (typeof body.branch !== "string" || !branchAllowed(actor.portalAccess, body.branch)) throw new Error("Filial não autorizada.");
      await pricingProductDetails(body.branch, String(body.productCode ?? ""));
      const id = await saveProductLink(body, actor.username);
      return Response.json({ id }, { headers: noStore });
    }
    if (body.action === "classify-link") {
      if (typeof body.id !== "string" || typeof body.classification !== "string") throw new Error("Classificação inválida.");
      await updateLinkClassification(body.id, body.classification, actor.username);
      return Response.json({ ok: true }, { headers: noStore });
    }
    if (body.action === "test-competitor") {
      if (typeof body.id !== "string") throw new Error("Concorrente inválido.");
      const data = await listPricingMarket();
      const competitor = data.competitors.find((row) => row.id === body.id);
      if (!competitor?.active) throw new Error("Concorrente não está ativo.");
      return Response.json(await testCompetitorConnection(competitor.website), { headers: noStore });
    }
    if (body.action === "research-link") {
      if (typeof body.id !== "string") throw new Error("Vínculo inválido.");
      const { link, competitor } = await pricingLinkWithCompetitor(body.id);
      if (!branchAllowed(actor.portalAccess, link.branch)) throw new Error("Filial não autorizada.");
      if (link.classification === "rejeitado") throw new Error("Este vínculo foi rejeitado e não pode ser pesquisado.");
      let result;
      try { result = await collectLinkedProduct(competitor.website, link.productUrl); }
      catch (error) { result = { priceCents: null, currency: "BRL", productName: null, availability: null,
        status: "erro", message: error instanceof Error ? error.message.slice(0, 300) : "Falha na consulta pública." }; }
      const ourProduct = await pricingProductDetails(link.branch, link.productCode).catch(() => null);
      const observation = await recordPriceObservation({ linkId: link.id, sourceUrl: link.productUrl, ...result,
        ourBasePriceCents: ourProduct?.product.salesPrice != null ? Math.round(ourProduct.product.salesPrice * 100) : null });
      return Response.json({ observation }, { headers: noStore });
    }
    throw new Error("Ação inválida.");
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível concluir a pesquisa." },
      { status: 400, headers: noStore });
  }
}

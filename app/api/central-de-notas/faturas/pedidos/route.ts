import { env } from "cloudflare:workers";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { readManualFatura } from "@/lib/manual-faturas";
import { parseFaturaOrderNumbers, validatedFaturaOrders } from "@/lib/manual-fatura-orders";
import { fetchPurchaseOrders, listAvailablePurchaseOrders, supplierMatches } from "@/lib/xml-purchase-orders";
import { linkedOrders, makePurchaseLink, type XmlPurchaseLink } from "@/lib/xml-purchase-link";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { id?: unknown; action?: unknown; page?: unknown;
    number?: unknown; numbers?: unknown; observation?: unknown; reason?: unknown } | null;
  if (typeof body?.id !== "string" || !["list", "preview", "link", "refresh", "reject"].includes(String(body.action)))
    return Response.json({ error: "Fatura ou ação inválida." }, { status: 400 });
  const fatura = await readManualFatura(body.id, actor);
  if (!fatura) return Response.json({ error: "Fatura não encontrada." }, { status: 404 });
  const action = body.action;
  if (action === "reject" && !actor.owner && actor.portalAccess.xmlFlowRole !== "fiscal")
    return Response.json({ error: "Apenas o fiscal pode recusar escrituração." }, { status: 403 });
  if ((action === "preview" || action === "link") && !actor.owner && actor.portalAccess.xmlFlowRole === "fiscal")
    return Response.json({ error: "O fiscal consulta os pedidos; o vínculo é feito na etapa anterior." }, { status: 403 });
  if (action === "list") {
    if (typeof body.page !== "number" || !Number.isSafeInteger(body.page) || body.page < 1 || body.page > 100)
      return Response.json({ error: "Página inválida." }, { status: 400 });
    try {
      return Response.json(await listAvailablePurchaseOrders(fatura.branch, fatura.supplierCnpj, body.page),
        { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Falha ao listar pedidos para fatura:", error);
      return Response.json({ error: "Não foi possível listar os pedidos no Protheus." }, { status: 502 });
    }
  }
  const purchaseKey = `xml_purchase:${fatura.id}`;
  const refusalKey = `xml_purchase_refusal:${fatura.id}`;
  const booked = fatura.bookkeeping ? (JSON.parse(fatura.bookkeeping) as { status?: string }).status === "booked" : false;
  if (action === "reject") {
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5 || reason.length > 500) return Response.json({ error: "Informe uma justificativa de 5 a 500 caracteres." }, { status: 400 });
    if (!fatura.purchase || booked) return Response.json({ error: "Esta fatura não está aguardando escrituração." }, { status: 409 });
    const previous = JSON.parse(fatura.purchase) as XmlPurchaseLink;
    const refusal = { reason, rejectedBy: actor.username, rejectedAt: new Date().toISOString(),
      orderNumbers: linkedOrders(previous).map((order) => order.number) };
    try {
      const updated = await env.DB.prepare("UPDATE site_state SET key = ?, value = ? WHERE key = ? AND value = ?")
        .bind(refusalKey, JSON.stringify(refusal), purchaseKey, fatura.purchase).run();
      if (updated.meta.changes !== 1) return Response.json({ error: "O vínculo mudou. Atualize a fila." }, { status: 409 });
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Falha ao devolver fatura:", error);
      return Response.json({ error: "Não foi possível devolver a fatura." }, { status: 503 });
    }
  }
  if (booked && action === "link") return Response.json({ error: "Fatura já escriturada no Protheus." }, { status: 409 });
  if (action === "link" && fatura.purchase) return Response.json({ error: "Esta fatura já possui pedido vinculado." }, { status: 409 });
  const previous = fatura.purchase ? JSON.parse(fatura.purchase) as XmlPurchaseLink : null;
  let numbers: string[] | null;
  if (action === "preview") numbers = parseFaturaOrderNumbers([body.number]);
  else if (action === "refresh") numbers = parseFaturaOrderNumbers(linkedOrders(previous).map((order) => order.number));
  else numbers = parseFaturaOrderNumbers(body.numbers ?? (body.number ? [body.number] : null));
  if (!numbers) return Response.json({ error: "Informe de 1 a 10 pedidos válidos e diferentes." }, { status: 400 });
  if (body.observation !== undefined && typeof body.observation !== "string") return Response.json({ error: "Observação inválida." }, { status: 400 });
  const observation = typeof body.observation === "string" ? body.observation.trim() : "";
  if (observation.length > 1000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(observation))
    return Response.json({ error: "A observação deve ter até 1.000 caracteres válidos." }, { status: 400 });
  try {
    if (action === "preview") {
      const order = (await fetchPurchaseOrders(fatura.branch, numbers))[0];
      if (!supplierMatches(fatura.supplierCnpj, order.supplierCnpj))
        return Response.json({ error: "O fornecedor do pedido não corresponde à fatura." }, { status: 409 });
      return Response.json({ order }, { headers: { "Cache-Control": "no-store" } });
    }
    const orders = action === "link" ? await validatedFaturaOrders(fatura.branch, fatura.supplierCnpj, fatura.amountCents, numbers)
      : await fetchPurchaseOrders(fatura.branch, numbers);
    if (orders.some((order) => !supplierMatches(fatura.supplierCnpj, order.supplierCnpj)))
      return Response.json({ error: "O fornecedor do pedido não corresponde à fatura." }, { status: 409 });
    const link = makePurchaseLink(orders, actor.username, previous);
    if (observation || fatura.observation) link.observation = observation || fatura.observation;
    if (action === "link") {
      const inserted = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING")
        .bind(purchaseKey, JSON.stringify(link)).run();
      if (inserted.meta.changes !== 1) return Response.json({ error: "A fatura mudou. Atualize a fila." }, { status: 409 });
      await env.DB.prepare("DELETE FROM site_state WHERE key = ?").bind(refusalKey).run();
    } else {
      if (!previous) return Response.json({ error: "Esta fatura não tem pedido vinculado." }, { status: 409 });
      const updated = await env.DB.prepare("UPDATE site_state SET value = ? WHERE key = ? AND value = ?")
        .bind(JSON.stringify(link), purchaseKey, fatura.purchase).run();
      if (updated.meta.changes !== 1) return Response.json({ error: "O vínculo mudou. Atualize a fila." }, { status: 409 });
    }
    return Response.json({ ok: true, order: link }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao vincular pedidos de fatura:", error);
    const message = error instanceof Error ? error.message : "Não foi possível consultar os pedidos.";
    return Response.json({ error: message }, { status: /Saldo insuficiente|não corresponde|não está disponível|Não foi possível confirmar/.test(message) ? 409 : 502 });
  }
}

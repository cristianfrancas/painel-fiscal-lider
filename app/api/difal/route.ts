import { getDifalActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { analyzeOrderDifal } from "@/lib/difal-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getDifalActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.branch !== "string" || !branchAllowed(actor.portalAccess, body.branch) || typeof body.number !== "string") return Response.json({ error: "Informe filial e pedido." }, { status: 400 });
    const result = await analyzeOrderDifal(body.branch, body.number);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Não foi possível simular o DIFAL.";
    return Response.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

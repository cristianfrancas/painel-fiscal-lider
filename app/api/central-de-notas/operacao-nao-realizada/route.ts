import { env } from "cloudflare:workers";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { canAccessFlowDocument } from "@/lib/xml-flow-privacy";
import { NonRealizedError, registerNonRealized } from "@/lib/xml-operacao-nao-realizada";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor || (!actor.owner && actor.portalAccess.xmlFlowRole === "fiscal"))
    return Response.json({ error: "Esta ação é destinada à equipe que recebe e encaminha a nota." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json"))
    return Response.json({ error: "Formato inválido." }, { status: 415 });
  const body = await request.json().catch(() => null) as { id?: unknown; justification?: unknown; confirmed?: unknown } | null;
  if (typeof body?.id !== "string" || !/^01\d{2}:\d{44}$/.test(body.id))
    return Response.json({ error: "Selecione uma NF-e válida." }, { status: 400 });
  if (body.confirmed !== true)
    return Response.json({ error: "Confirme que a operação não foi realizada antes de enviar à SEFAZ." }, { status: 400 });
  if (!env.DB || !await canAccessFlowDocument(actor, body.id))
    return Response.json({ error: "Nota não encontrada ou sem acesso." }, { status: 404 });
  try {
    const result = await registerNonRealized(body.id, body.justification, actor.username);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (!(error instanceof NonRealizedError)) console.error("Falha na manifestação da Central:", error);
    return Response.json({ error: error instanceof NonRealizedError ? error.message : "Não foi possível confirmar o evento na SEFAZ. Verifique antes de repetir." },
      { status: error instanceof NonRealizedError ? error.status : 502, headers: { "Cache-Control": "no-store" } });
  }
}

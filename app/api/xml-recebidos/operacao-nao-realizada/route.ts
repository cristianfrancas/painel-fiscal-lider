import { getXmlActor } from "@/lib/fiscal-access";
import { NonRealizedError, registerNonRealized } from "@/lib/xml-operacao-nao-realizada";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Somente o administrador pode registrar Operação não Realizada." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  const body = await request.json().catch(() => null) as { id?: unknown; justification?: unknown } | null;
  if (typeof body?.id !== "string") return Response.json({ error: "Selecione uma NF-e." }, { status: 400 });
  try {
    const result = await registerNonRealized(body.id, body.justification);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (!(error instanceof NonRealizedError)) console.error("Falha ao registrar Operação não Realizada:", error);
    return Response.json({ error: error instanceof NonRealizedError ? error.message : "Não foi possível confirmar o evento na SEFAZ. Verifique o resultado antes de repetir." },
      { status: error instanceof NonRealizedError ? error.status : 502, headers: { "Cache-Control": "no-store" } });
  }
}

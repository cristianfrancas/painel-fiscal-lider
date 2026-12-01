import { getXmlActor } from "@/lib/fiscal-access";
import { CienciaError, registerCiencia } from "@/lib/xml-ciencia";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Somente o administrador pode registrar Ciência da Operação." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  const body = await request.json().catch(() => null) as { ids?: unknown } | null;
  if (!Array.isArray(body?.ids) || body.ids.some((id) => typeof id !== "string")) return Response.json({ error: "Selecione até 20 notas distintas." }, { status: 400 });
  try { return Response.json({ results: await registerCiencia(body.ids as string[]) }, { headers: { "Cache-Control": "no-store" } }); }
  catch (error) {
    if (!(error instanceof CienciaError)) console.error("Falha ao manifestar NF-e:", error);
    return Response.json({ error: error instanceof CienciaError ? error.message : "Não foi possível confirmar a Ciência na SEFAZ. Verifique o resultado antes de repetir." }, { status: error instanceof CienciaError ? error.status : 502 });
  }
}

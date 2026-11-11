import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { excludeCancellation, restoreCancellation } from "@/lib/data-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode excluir documentos." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const body = await request.json() as { action?: unknown; key?: unknown };
    if (typeof body.key !== "string" || body.key.length < 5 || body.key.length > 180 || !["exclude", "restore"].includes(String(body.action))) {
      return Response.json({ error: "Documento ou ação inválida." }, { status: 400 });
    }
    if (body.action === "restore") await restoreCancellation(body.key);
    else if (!await excludeCancellation(body.key, user.email)) return Response.json({ error: "Documento não encontrado. Atualize a página." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao alterar exclusão de cancelamento:", error);
    return Response.json({ error: "Não foi possível atualizar o documento." }, { status: 500 });
  }
}

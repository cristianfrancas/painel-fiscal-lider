import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { excludeTransfer, getTransferData, restoreTransfer } from "@/lib/transfer-store";
import { transferExclusionKey } from "@/lib/transfers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode excluir ou restaurar transferências." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const body = await request.json() as { action?: unknown; key?: unknown };
    if (typeof body.key !== "string" || body.key.length < 5 || body.key.length > 180 ||
      !["exclude", "restore"].includes(String(body.action))) {
      return Response.json({ error: "Registro ou ação inválida." }, { status: 400 });
    }
    if (body.action === "restore") await restoreTransfer(body.key);
    else {
      const data = await getTransferData();
      if (!data.storageAvailable) return Response.json({ error: "Base de transferências indisponível." }, { status: 503 });
      const doc = data.documents.find((item) => item.direction === "out" && transferExclusionKey(item) === body.key);
      if (!doc) return Response.json({ error: "Transferência não encontrada. Atualize a página e tente novamente." }, { status: 404 });
      await excludeTransfer(doc, user.email);
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao alterar exclusão de transferência:", error);
    return Response.json({ error: "Não foi possível atualizar a transferência." }, { status: 500 });
  }
}

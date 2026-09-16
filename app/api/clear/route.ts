import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { clearCancellationData } from "@/lib/data-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Faça login para limpar a base." }, { status: 401 });
  if (!isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  try {
    const body = await request.json() as { confirmation?: unknown };
    if (body.confirmation !== "LIMPAR DADOS") {
      return Response.json({ error: "Confirmação inválida." }, { status: 400 });
    }
    await clearCancellationData();
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao limpar a base de cancelamentos:", error);
    return Response.json({ error: "Não foi possível limpar a base. Tente novamente." }, { status: 503 });
  }
}

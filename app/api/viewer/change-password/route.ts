import { changeViewerPassword, getViewerSession, sessionCookie, validPassword } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Formato de solicitação inválido." }, { status: 415 });
  }
  const session = await getViewerSession();
  if (!session) return Response.json({ error: "Faça login novamente." }, { status: 401 });
  try {
    const body = await request.json() as { currentPassword?: unknown; nextPassword?: unknown };
    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    const nextPassword = typeof body.nextPassword === "string" ? body.nextPassword : "";
    if (!currentPassword || currentPassword.length > 128) {
      return Response.json({ error: "Informe a senha atual." }, { status: 400 });
    }
    if (!validPassword(nextPassword)) {
      return Response.json({ error: "A nova senha deve ter de 12 a 128 caracteres." }, { status: 400 });
    }
    if (currentPassword === nextPassword) {
      return Response.json({ error: "Escolha uma senha diferente da atual." }, { status: 400 });
    }
    const token = await changeViewerPassword(session.username, currentPassword, nextPassword);
    if (!token) return Response.json({ error: "A senha atual está incorreta." }, { status: 400 });
    return Response.json({ ok: true }, {
      headers: { "Set-Cookie": sessionCookie(token), "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Falha ao trocar senha de consulta:", error);
    return Response.json({ error: "Não foi possível trocar a senha. Tente novamente." }, { status: 503 });
  }
}

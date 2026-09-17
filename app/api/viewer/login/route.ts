import { loginViewer, normalizeUsername, sessionCookie, validUsername } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Formato de solicitação inválido." }, { status: 415 });
  }
  try {
    const body = await request.json() as { username?: unknown; password?: unknown };
    const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!validUsername(username) || !password || password.length > 128) {
      return Response.json({ error: "Usuário ou senha inválidos." }, { status: 401 });
    }
    const result = await loginViewer(username, password);
    if (!result) return Response.json({ error: "Usuário ou senha inválidos. Após várias tentativas, aguarde 15 minutos." }, { status: 401 });
    return Response.json({ mustChangePassword: result.mustChangePassword }, {
      headers: { "Set-Cookie": sessionCookie(result.token), "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Falha no login de consulta:", error);
    return Response.json({ error: "Login indisponível no momento. Tente novamente." }, { status: 503 });
  }
}

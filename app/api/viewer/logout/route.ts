import { clearSessionCookie, logoutViewer } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  try {
    await logoutViewer();
  } catch (error) {
    console.error("Falha ao encerrar sessão de consulta:", error);
  }
  return Response.json({ ok: true }, {
    headers: { "Set-Cookie": clearSessionCookie(), "Cache-Control": "no-store" },
  });
}

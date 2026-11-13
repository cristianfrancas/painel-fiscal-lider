import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getStoredSftCredentials, removeSftCredentials, saveSftCredentials } from "@/lib/sft-api-credentials";
import { lastSftSync } from "@/lib/sft-api-sync";

export const dynamic = "force-dynamic";

async function authorize(request: Request, mutation = false): Promise<Response | null> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Somente o administrador pode configurar o acesso à SFT." }, { status: 403 });
  if (mutation && request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  return null;
}

export async function GET(request: Request): Promise<Response> {
  const denied = await authorize(request);
  if (denied) return denied;
  try {
    const [credentials, lastSync] = await Promise.all([getStoredSftCredentials(), lastSftSync()]);
    return Response.json({ configured: Boolean(credentials), username: credentials?.username ?? null, lastSync }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Não foi possível consultar o acesso salvo à SFT." }, { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const denied = await authorize(request, true);
  if (denied) return denied;
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.username !== "string" || typeof body.password !== "string") return Response.json({ error: "Informe usuário e senha." }, { status: 400 });
    await saveSftCredentials({ username: body.username, password: body.password });
    return Response.json({ configured: true, username: body.username.trim() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error && /^(Informe|A chave)/.test(error.message) ? error.message : "Não foi possível guardar o acesso à SFT." }, { status: 503 });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const denied = await authorize(request, true);
  if (denied) return denied;
  try {
    await removeSftCredentials();
    return Response.json({ configured: false, username: null }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Não foi possível remover o acesso salvo à SFT." }, { status: 503 });
  }
}

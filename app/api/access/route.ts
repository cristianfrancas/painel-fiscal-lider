import { getChatGPTUser } from "@/app/chatgpt-auth";
import {
  addAllowedViewer, isOwner, listAllowedViewers, normalizeEmail,
  removeAllowedViewer,
} from "@/lib/access";

export const dynamic = "force-dynamic";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function authorizedRequest(request: Request): Promise<Response | null> {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Faça login para gerenciar acessos." }, { status: 401 });
  if (!isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  return null;
}

async function changeAccess(request: Request, action: "add" | "remove"): Promise<Response> {
  const denied = await authorizedRequest(request);
  if (denied) return denied;
  try {
    const body = await request.json() as { email?: unknown };
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    if (email.length > 254 || !emailPattern.test(email)) {
      return Response.json({ error: "Informe um e-mail válido." }, { status: 400 });
    }
    if (isOwner(email)) {
      return Response.json({ error: "Seu e-mail de administrador já tem acesso permanente." }, { status: 400 });
    }
    if (action === "add") await addAllowedViewer(email);
    else await removeAllowedViewer(email);
    return Response.json({ viewers: await listAllowedViewers() });
  } catch (error) {
    console.error("Falha ao alterar os acessos:", error);
    return Response.json({ error: "Não foi possível salvar os acessos. Tente novamente." }, { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  return changeAccess(request, "add");
}

export async function DELETE(request: Request): Promise<Response> {
  return changeAccess(request, "remove");
}

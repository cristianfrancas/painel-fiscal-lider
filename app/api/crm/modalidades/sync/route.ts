import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { syncCrmModalityBranch } from "@/lib/crm-modalities-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Somente o administrador pode atualizar NFE e NFS-E." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as { month?: unknown; branch?: unknown };
    if (typeof body.month !== "string" || !/^20\d{4}$/.test(body.month) ||
      typeof body.branch !== "string" || !fiscalBookBranches.some((code) => code === body.branch)) {
      return Response.json({ error: "Mês ou filial inválidos." }, { status: 400 });
    }
    const data = await syncCrmModalityBranch(body.month, body.branch);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao atualizar Modalidades:", error);
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 250) : "Não foi possível atualizar Modalidades." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { listAllCrmConsiderations } from "@/lib/crm-considerations";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  try {
    return Response.json({ items: await listAllCrmConsiderations() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Falha ao consultar todas as considerações do CRM:", error);
    return Response.json({ error: "Não foi possível carregar as considerações." }, { status: 503 });
  }
}

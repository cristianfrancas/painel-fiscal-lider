import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { diagnoseCrmModalityBranch } from "@/lib/crm-modalities-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso restrito ao administrador." }, { status: 403 });
  const { searchParams } = new URL(request.url);
  try {
    const result = await diagnoseCrmModalityBranch(searchParams.get("mes") ?? "", searchParams.get("filial") ?? "");
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 250) : "Não foi possível conferir a origem dos valores." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

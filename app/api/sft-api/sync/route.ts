import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { commitStagedSft, stageSftBranch } from "@/lib/sft-api-sync";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Somente o administrador pode atualizar a SFT." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const month = typeof body.month === "string" ? body.month : "";
    const branch = typeof body.branch === "string" ? body.branch : "";
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !(branch === "commit" || fiscalBookBranches.some((code) => code === branch))) {
      return Response.json({ error: "Mês ou filial inválidos." }, { status: 400 });
    }
    const result = branch === "commit" ? await commitStagedSft(month) : await stageSftBranch(month, branch);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Falha na atualização da SFT." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

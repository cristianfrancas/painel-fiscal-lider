import { getSftUpdateActor } from "@/lib/fiscal-access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { commitStagedSft, stageSftBranch } from "@/lib/sft-api-sync";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getSftUpdateActor();
  if (!actor) return Response.json({ error: "Sua conta não tem permissão para atualizar a SFT pela API." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Formato inválido." }, { status: 415 });
  }
  try {
    const body = await request.json() as Record<string, unknown>;
    const month = typeof body.month === "string" ? body.month : "";
    const branch = typeof body.branch === "string" ? body.branch : "";
    const runId = typeof body.runId === "string" ? body.runId : "";
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !(branch === "commit" || fiscalBookBranches.some((code) => code === branch))) {
      return Response.json({ error: "Mês ou filial inválidos." }, { status: 400 });
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId)) {
      return Response.json({ error: "Identificação da atualização inválida." }, { status: 400 });
    }
    const scope = actor.owner ? "owner-manual" : `viewer-${actor.username}`;
    if (branch === "commit") {
      return Response.json(await commitStagedSft(month, { scope, actor: actor.username, runId }), { headers: { "Cache-Control": "no-store" } });
    }
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || username.length > 128 || !password || password.length > 256) {
      return Response.json({ error: "Informe seu usuário e sua senha do Protheus." }, { status: 400 });
    }
    return Response.json(await stageSftBranch(month, branch, { scope, runId, credentials: { username, password } }),
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Falha ao atualizar a SFT pela API." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

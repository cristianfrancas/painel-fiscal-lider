import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, deleteFiscalLine, getFiscalLinePage, setFiscalCfopReview } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getFiscalActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? "";
  const filial = url.searchParams.get("filial") ?? "";
  const direction = url.searchParams.get("direction") ?? "";
  const cfop = url.searchParams.get("cfop") ?? "";
  const query = (url.searchParams.get("q") ?? "").trim();
  const review = url.searchParams.get("review") ?? "";
  const rawPage = url.searchParams.get("page") ?? "0";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      (filial && (!branches[filial] || !branchAllowed(actor.portalAccess, filial))) ||
      (direction && direction !== "Entradas" && direction !== "Saídas") ||
      (cfop && !/^\d{4}$/.test(cfop)) ||
      (review && review !== "pending" && review !== "confirmed") ||
      query.length > 100 || !/^\d{1,5}$/.test(rawPage)) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  try {
    const result = await getFiscalLinePage({
      month,
      filial: filial || undefined,
      direction: direction ? direction as "Entradas" | "Saídas" : undefined,
      cfop: cfop || undefined,
      query: query || undefined,
      review: review ? review as "pending" | "confirmed" : undefined,
      page: Number(rawPage),
      allowedBranches: actor.portalAccess.branchCodes ?? undefined,
    });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar linhas fiscais:", error);
    return Response.json({ error: "Não foi possível carregar o detalhamento geral." }, { status: 500 });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const body = await request.json() as { id?: unknown; confirmed?: unknown };
    if (typeof body.id !== "string" || typeof body.confirmed !== "boolean") {
      return Response.json({ error: "Revisão inválida." }, { status: 400 });
    }
    const updated = await setFiscalCfopReview(body.id, body.confirmed, user.email);
    if (!updated) return Response.json({ error: "Linha não encontrada ou sem alerta de CFOP." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao revisar alerta de CFOP:", error);
    return Response.json({ error: "Não foi possível salvar a revisão." }, { status: 500 });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const body = await request.json() as { id?: unknown };
    if (typeof body.id !== "string") return Response.json({ error: "Linha inválida." }, { status: 400 });
    const deleted = await deleteFiscalLine(body.id);
    if (!deleted) return Response.json({ error: "A linha já foi removida ou não existe." }, { status: 404 });
    return Response.json({ ok: true, deleted: { id: deleted.id, documento: deleted.documento, item: deleted.item } });
  } catch (error) {
    console.error("Falha ao excluir linha fiscal:", error);
    return Response.json({ error: "Não foi possível excluir a linha. Nenhum total foi alterado." }, { status: 500 });
  }
}

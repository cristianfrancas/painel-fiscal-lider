import { analyzeCrm } from "@/lib/crm-analytics";
import { crmConsiderationKey, deleteCrmConsideration, getCrmConsideration, listCrmConsiderations, saveCrmConsideration } from "@/lib/crm-considerations";
import { getCrmData } from "@/lib/crm-store";
import { getCrmActor } from "@/lib/fiscal-access";
import { scopeCrmEntries } from "@/lib/crm-scope";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  try {
    const items = await listCrmConsiderations(actor.username);
    return Response.json({ items: actor.crmBranches.length ? items.filter((item) => actor.crmBranches.includes(item.branch)) : items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar considerações do CRM:", error);
    return Response.json({ error: "Não foi possível carregar suas considerações." }, { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const seller = typeof body.seller === "string" ? body.seller : "";
    const fromMonth = typeof body.fromMonth === "string" ? body.fromMonth : "";
    const toMonth = typeof body.toMonth === "string" ? body.toMonth : "";
    const branch = typeof body.branch === "string" ? body.branch : "";
    if (actor.crmBranches.length && !actor.crmBranches.includes(branch)) return Response.json({ error: "Selecione uma filial atribuída à sua conta para comentar." }, { status: 403 });
    const sellerFilter = typeof body.sellerFilter === "string" ? body.sellerFilter : "";
    const comment = typeof body.comment === "string" ? body.comment.trim() : "";
    if (!seller || seller.length > 300 || !/^20\d{2}(0[1-9]|1[0-2])$/.test(fromMonth) || !/^20\d{2}(0[1-9]|1[0-2])$/.test(toMonth)
      || fromMonth > toMonth || branch.length > 100 || sellerFilter.length > 300 || !comment || comment.length > 2000) {
      return Response.json({ error: "Confira o vendedor, o período e o comentário (até 2.000 caracteres)." }, { status: 400 });
    }
    const { entries } = await getCrmData();
    const report = analyzeCrm(scopeCrmEntries(entries, actor.crmBranches), { aba: "ranking", de: fromMonth, ate: toMonth, filial: branch, vendedor: sellerFilter, busca: "", pagina: 1, tamanho: 100_000 });
    if (report.filters?.de !== fromMonth || report.filters?.ate !== toMonth) return Response.json({ error: "Período não disponível na base do CRM." }, { status: 400 });
    const currentRow = report.table.rows.find((row) => row.vendedor === seller);
    const previous = currentRow ? null : await getCrmConsideration(actor.username, crmConsiderationKey(actor.username, seller, fromMonth, toMonth, branch, sellerFilter));
    const snapshot = currentRow ?? previous?.snapshot;
    if (!snapshot) return Response.json({ error: "Vendedor não encontrado para esses filtros." }, { status: 404 });
    const item = await saveCrmConsideration(actor.username, { seller, fromMonth, toMonth, branch, sellerFilter, comment, snapshot });
    return Response.json({ item }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao salvar consideração do CRM:", error);
    return Response.json({ error: "Não foi possível salvar a consideração." }, { status: 503 });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as { key?: unknown };
    if (typeof body.key !== "string" || !body.key || body.key.length > 1000) return Response.json({ error: "Comentário inválido." }, { status: 400 });
    if (!await deleteCrmConsideration(actor.username, body.key)) return Response.json({ error: "Comentário não encontrado na sua conta." }, { status: 404 });
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao excluir consideração do CRM:", error);
    return Response.json({ error: "Não foi possível excluir o comentário." }, { status: 503 });
  }
}

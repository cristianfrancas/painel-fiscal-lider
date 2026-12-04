import { getRemittancesActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { lookupFutureRemittance, refreshFutureRemittance, stockForTrackedItems } from "@/lib/remittance-api";
import { deleteTrackedRemittance, getTrackedRemittance, insertTrackedRemittance, listTrackedRemittances, mutateTrackedRemittance } from "@/lib/remittance-store";
import { listViewerAccounts } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

async function actorForRequest() {
  const actor = await getRemittancesActor();
  return actor;
}

function validMutation(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin &&
    Boolean(request.headers.get("content-type")?.includes("application/json"));
}

export async function GET(): Promise<Response> {
  const actor = await actorForRequest();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  try {
    const [items, accounts] = await Promise.all([
      listTrackedRemittances(actor),
      actor.owner ? listViewerAccounts() : Promise.resolve([]),
    ]);
    const operators = actor.owner ? accounts.filter((account) => account.active && account.portalAccess.modules.remessas)
      .map((account) => ({ username: account.username, branchCodes: account.portalAccess.branchCodes })) : [];
    return Response.json({ items, operators }, { headers: noStore });
  } catch (error) {
    console.error("Falha ao carregar carteira de remessas:", error);
    return Response.json({ error: "Não foi possível carregar a carteira." }, { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const actor = await actorForRequest();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!validMutation(request)) return Response.json({ error: "Solicitação inválida." }, { status: 403 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (body.action === "stock") {
      if (typeof body.key !== "string" || !Array.isArray(body.products) || !body.products.length || body.products.length > 15 ||
        body.products.some((code) => typeof code !== "string")) return Response.json({ error: "Consulta de estoque inválida." }, { status: 400 });
      const tracked = await getTrackedRemittance(body.key, actor);
      if (!tracked) return Response.json({ error: "Nota não encontrada na sua carteira." }, { status: 404 });
      const availableCodes = new Set(tracked.snapshot?.items.map((item) => item.productCode?.trim()).filter(Boolean) ?? []);
      if (body.products.some((code) => !availableCodes.has(code))) return Response.json({ error: "Produto não pertence à nota acompanhada." }, { status: 400 });
      const stock = await stockForTrackedItems(tracked.branch, body.products as string[]);
      return Response.json({ stock, checkedAt: new Date().toISOString() }, { headers: noStore });
    }
    if (body.action === "refresh") {
      if (typeof body.key !== "string") return Response.json({ error: "Nota inválida." }, { status: 400 });
      const tracked = await getTrackedRemittance(body.key, actor);
      if (!tracked) return Response.json({ error: "Nota não encontrada na sua carteira." }, { status: 404 });
      const item = await refreshFutureRemittance(tracked);
      const updated = await mutateTrackedRemittance(body.key, actor, (current) => ({ ...current, snapshot: item.snapshot }));
      if (!updated) return Response.json({ error: "Nota não encontrada na sua carteira." }, { status: 404 });
      return Response.json({ item: updated }, { headers: noStore });
    }
    if (body.action !== "lookup" && body.action !== "add") return Response.json({ error: "Ação inválida." }, { status: 400 });
    const branch = body.branch, number = body.number, mode = body.mode, series = body.series;
    if (typeof branch !== "string" || !branchAllowed(actor.portalAccess, branch) || typeof number !== "string" ||
      (mode !== "order" && mode !== "invoice") || typeof series !== "string") {
      return Response.json({ error: "Confira filial, tipo de busca e número." }, { status: 400 });
    }
    const found = await lookupFutureRemittance(branch, mode, number, series);
    if (body.action === "lookup") return Response.json({ item: found }, { headers: noStore });
    let assignee = actor.username;
    if (actor.owner && typeof body.assignee === "string" && body.assignee.trim()) {
      const account = (await listViewerAccounts()).find((item) => item.username === body.assignee && item.active &&
        item.portalAccess.modules.remessas && branchAllowed(item.portalAccess, branch));
      if (!account) return Response.json({ error: "Libere Saldo de Remessas e a filial para esse usuário em Administração." }, { status: 400 });
      assignee = account.username;
    }
    let coAssignee = "";
    if (actor.owner && typeof body.coAssignee === "string" && body.coAssignee.trim()) {
      const account = (await listViewerAccounts()).find((item) => item.username === body.coAssignee && item.active &&
        item.portalAccess.modules.remessas && branchAllowed(item.portalAccess, branch));
      if (!account) return Response.json({ error: "O segundo usuário precisa de acesso ao Saldo de Remessas e à filial." }, { status: 400 });
      coAssignee = account.username;
    }
    if (coAssignee && coAssignee === assignee) return Response.json({ error: "Escolha dois usuários diferentes." }, { status: 400 });
    const item = { ...found, assignee, coAssignee, createdAt: new Date().toISOString() };
    if (!await insertTrackedRemittance(item)) return Response.json({ error: "Esta nota já está em acompanhamento." }, { status: 409 });
    return Response.json({ item }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Não foi possível consultar o Protheus.";
    return Response.json({ error: message }, { status: 502, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const actor = await actorForRequest();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!validMutation(request)) return Response.json({ error: "Solicitação inválida." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.key !== "string") return Response.json({ error: "Nota inválida." }, { status: 400 });
  try {
    const item = await getTrackedRemittance(body.key, actor);
    if (!item) return Response.json({ error: "Nota não encontrada na sua carteira." }, { status: 404 });
    if (typeof body.note === "string") {
      if (body.note.length > 2000) return Response.json({ error: "Observação muito longa." }, { status: 400 });
    }
    if (typeof body.expectedDate === "string") {
      if (body.expectedDate && !/^20\d{2}-\d{2}-\d{2}$/.test(body.expectedDate)) return Response.json({ error: "Data inválida." }, { status: 400 });
    }
    if (body.customerOrder !== undefined) {
      if (typeof body.customerOrder !== "string" || body.customerOrder.length > 100 || /[\x00-\x1f\x7f]/.test(body.customerOrder)) {
        return Response.json({ error: "Pedido do cliente inválido (máximo de 100 caracteres)." }, { status: 400 });
      }
    }
    if (body.assignee !== undefined) {
      if (!actor.owner || typeof body.assignee !== "string") return Response.json({ error: "Somente o administrador pode trocar o responsável." }, { status: 403 });
      if (body.assignee !== actor.username) {
        const account = (await listViewerAccounts()).find((row) => row.username === body.assignee && row.active &&
          row.portalAccess.modules.remessas && branchAllowed(row.portalAccess, item.branch));
        if (!account) return Response.json({ error: "Usuário sem acesso à função ou à filial." }, { status: 400 });
      }
    }
    if (body.coAssignee !== undefined) {
      if (!actor.owner || typeof body.coAssignee !== "string") return Response.json({ error: "Somente o administrador pode definir o segundo usuário." }, { status: 403 });
      if (body.coAssignee) {
        const account = (await listViewerAccounts()).find((row) => row.username === body.coAssignee && row.active &&
          row.portalAccess.modules.remessas && branchAllowed(row.portalAccess, item.branch));
        if (!account) return Response.json({ error: "Segundo usuário sem acesso à função ou à filial." }, { status: 400 });
      }
    }
    const nextAssignee = typeof body.assignee === "string" ? body.assignee : item.assignee;
    const nextCoAssignee = typeof body.coAssignee === "string" ? body.coAssignee : item.coAssignee ?? "";
    if (nextCoAssignee && nextCoAssignee === nextAssignee) return Response.json({ error: "Escolha dois usuários diferentes." }, { status: 400 });
    const updated = await mutateTrackedRemittance(body.key, actor, (current) => ({ ...current,
      note: typeof body.note === "string" ? body.note.trim() : current.note,
      expectedDate: typeof body.expectedDate === "string" ? body.expectedDate : current.expectedDate,
      customerOrder: typeof body.customerOrder === "string" ? body.customerOrder.trim() : current.customerOrder,
      assignee: typeof body.assignee === "string" ? body.assignee : current.assignee,
      coAssignee: typeof body.coAssignee === "string" ? body.coAssignee : current.coAssignee,
    }));
    if (!updated) return Response.json({ error: "Nota não encontrada na sua carteira." }, { status: 404 });
    return Response.json({ item: updated }, { headers: noStore });
  } catch (error) {
    console.error("Falha ao salvar acompanhamento:", error);
    return Response.json({ error: "Não foi possível salvar o acompanhamento." }, { status: 503 });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const actor = await actorForRequest();
  if (!actor?.owner) return Response.json({ error: "Somente o administrador pode retirar notas da carteira." }, { status: 403 });
  if (!validMutation(request)) return Response.json({ error: "Solicitação inválida." }, { status: 403 });
  const body = await request.json().catch(() => null) as { key?: unknown } | null;
  if (typeof body?.key !== "string") return Response.json({ error: "Nota inválida." }, { status: 400 });
  const item = await getTrackedRemittance(body.key, actor);
  if (!item) return Response.json({ error: "Nota não encontrada." }, { status: 404 });
  await deleteTrackedRemittance(item.key);
  return Response.json({ ok: true }, { headers: noStore });
}

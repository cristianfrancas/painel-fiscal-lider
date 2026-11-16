import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";

export const dynamic = "force-dynamic";

export type CommercialActivity = {
  id: string; branch: string; customerCode: string; customerStore: string; customerName: string;
  kind: "contact" | "task"; channel: string; note: string; nextDate: string | null;
  completedAt: string | null; createdAt: string; createdBy: string;
};

async function authorized(): Promise<string | null> {
  const user = await getChatGPTUser();
  return user && isOwner(user.email) ? user.email : null;
}

export async function GET(): Promise<Response> {
  if (!await authorized()) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  try {
    const result = await env.DB.prepare("SELECT id, branch, customer_code AS customerCode, customer_store AS customerStore, customer_name AS customerName, kind, channel, note, next_date AS nextDate, completed_at AS completedAt, created_at AS createdAt, created_by AS createdBy FROM commercial_activities ORDER BY created_at DESC LIMIT 2000")
      .all<CommercialActivity>();
    return Response.json({ items: result.results }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar atividades comerciais:", error);
    return Response.json({ error: "Não foi possível consultar as atividades comerciais." }, { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const username = await authorized();
  if (!username) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (body.action === "complete") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Atividade inválida." }, { status: 400 });
      const result = await env.DB.prepare("UPDATE commercial_activities SET completed_at = ? WHERE id = ? AND completed_at IS NULL AND next_date IS NOT NULL")
        .bind(new Date().toISOString(), id).run();
      if (!result.meta.changes) return Response.json({ error: "Atividade já concluída ou não encontrada." }, { status: 404 });
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action !== "create") return Response.json({ error: "Ação inválida." }, { status: 400 });
    const branch = typeof body.branch === "string" ? body.branch : "";
    const customerCode = typeof body.customerCode === "string" ? body.customerCode.trim() : "";
    const customerStore = typeof body.customerStore === "string" ? body.customerStore.trim() : "";
    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
    const kind = body.kind === "task" ? "task" : body.kind === "contact" ? "contact" : "";
    const channel = typeof body.channel === "string" ? body.channel : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    const nextDate = typeof body.nextDate === "string" ? body.nextDate : "";
    if (!fiscalBookBranches.some((item) => item === branch) || !/^[A-Za-z0-9]{1,20}$/.test(customerCode) ||
      !/^[A-Za-z0-9]{1,8}$/.test(customerStore) || !customerName || customerName.length > 160 || !kind ||
      !["telefone", "whatsapp", "email", "visita", "outro"].includes(channel) || !note || note.length > 2000 ||
      (kind === "task" && !nextDate) || (nextDate && !/^20\d{2}-\d{2}-\d{2}$/.test(nextDate))) {
      return Response.json({ error: "Confira o cliente, o registro e a data da próxima ação." }, { status: 400 });
    }
    const now = new Date().toISOString();
    const item: CommercialActivity = { id: crypto.randomUUID(), branch, customerCode, customerStore, customerName,
      kind, channel, note, nextDate: nextDate || null, completedAt: nextDate ? null : now, createdAt: now, createdBy: username };
    await env.DB.prepare("INSERT INTO commercial_activities (id, branch, customer_code, customer_store, customer_name, kind, channel, note, next_date, completed_at, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(item.id, item.branch, item.customerCode, item.customerStore, item.customerName, item.kind, item.channel,
        item.note, item.nextDate, item.completedAt, item.createdAt, item.createdBy).run();
    return Response.json({ item }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao salvar atividade comercial:", error);
    return Response.json({ error: "Não foi possível salvar a atividade." }, { status: 503 });
  }
}

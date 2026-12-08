import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { fetchPurchaseOrder, listAvailablePurchaseOrders, supplierMatches } from "@/lib/xml-purchase-orders";

export const dynamic = "force-dynamic";

type Invoice = { id: string; branch: string; supplierCnpj: string | null; accessKey: string; canceled: number };
type Link = { number: string; supplierName: string; supplierCnpj: string; approvalStatus: string; status: string; total: number | null; linkedBy: string; linkedAt: string; checkedAt: string };

async function owner() { const actor = await getXmlActor(); return actor?.owner ? actor : null; }

export async function GET(request: Request): Promise<Response> {
  if (!await owner()) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const query = new URL(request.url).searchParams;
  const detailId = query.get("id");
  const stageSql = "CASE WHEN json_extract(b.value, '$.status') = 'booked' THEN 'completed' WHEN p.value IS NOT NULL THEN 'fiscal' ELSE 'awaiting' END";
  if (detailId !== null) {
    if (!/^01\d{2}:\d{44}$/.test(detailId)) return Response.json({ error: "Documento inválido." }, { status: 400 });
    const record = await env.DB.prepare(`SELECT i.id, i.branch, i.access_key AS accessKey, i.supplier_name AS supplierName,
      i.supplier_cnpj AS supplierCnpj, i.invoice_number AS invoiceNumber, i.issue_date AS issueDate,
      i.amount_cents AS amountCents, i.has_full_xml AS hasFullXml, p.value AS purchase, b.value AS bookkeeping,
      ${stageSql} AS stage FROM received_xml_invoices AS i
      LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
      LEFT JOIN site_state AS b ON b.key = 'xml_sf1:' || i.id
      WHERE i.id = ? AND i.canceled = 0
        AND substr(i.access_key, 7, 8) <> substr(i.recipient_cnpj, 1, 8)`).bind(detailId).first();
    return record ? Response.json({ record }, { headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "NF-e não encontrada." }, { status: 404 });
  }
  const branch = query.get("branch") ?? "";
  const stage = query.get("stage") ?? "";
  const search = query.get("search")?.trim() ?? "";
  const page = Math.max(1, Math.min(1000, Number(query.get("page") ?? 1) || 1));
  if ((branch && !/^01\d{2}$/.test(branch)) || !["", "awaiting", "fiscal", "completed"].includes(stage) || search.length > 80) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  const where = ["i.canceled = 0", "(i.has_summary = 1 OR i.has_full_xml = 1)",
    "substr(i.access_key, 7, 8) <> substr(i.recipient_cnpj, 1, 8)"];
  const binds: (string | number)[] = [];
  if (branch) { where.push("i.branch = ?"); binds.push(branch); }
  if (search) { where.push("(i.supplier_name LIKE ? OR i.supplier_cnpj LIKE ? OR i.invoice_number LIKE ? OR i.access_key LIKE ? OR json_extract(p.value, '$.number') LIKE ?)");
    binds.push(...Array(5).fill(`%${search.replace(/[%_]/g, "")}%`)); }
  if (stage) { where.push(`${stageSql} = ?`); binds.push(stage); }
  const from = `FROM received_xml_invoices AS i LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id LEFT JOIN site_state AS b ON b.key = 'xml_sf1:' || i.id WHERE ${where.join(" AND ")}`;
  try {
    const [records, count] = await Promise.all([
      env.DB.prepare(`SELECT i.id, i.branch, i.access_key AS accessKey, i.supplier_name AS supplierName, i.supplier_cnpj AS supplierCnpj, i.invoice_number AS invoiceNumber, i.issue_date AS issueDate, i.amount_cents AS amountCents, i.has_full_xml AS hasFullXml, p.value AS purchase, b.value AS bookkeeping, ${stageSql} AS stage ${from} ORDER BY COALESCE(i.issue_date, i.first_seen_at) DESC, i.id DESC LIMIT 50 OFFSET ?`).bind(...binds, (page - 1) * 50).all(),
      env.DB.prepare(`SELECT COUNT(*) AS total ${from}`).bind(...binds).first<{ total: number }>(),
    ]);
    return Response.json({ records: records.results, total: count?.total ?? 0, page }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { console.error("Falha ao listar fluxo XML:", error); return Response.json({ error: "Não foi possível consultar o fluxo." }, { status: 503 }); }
}

export async function POST(request: Request): Promise<Response> {
  const actor = await owner();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { id?: unknown; number?: unknown; action?: unknown; page?: unknown } | null;
  const id = body?.id;
  const action = body?.action;
  if (typeof id !== "string" || !/^01\d{2}:\d{44}$/.test(id) || !["preview", "link", "refresh", "unlink", "list"].includes(String(action))) {
    return Response.json({ error: "Pedido ou nota inválidos." }, { status: 400 });
  }
  const invoice = await env.DB.prepare(`SELECT id, branch, supplier_cnpj AS supplierCnpj, access_key AS accessKey, canceled
    FROM received_xml_invoices WHERE id = ?
      AND substr(access_key, 7, 8) <> substr(recipient_cnpj, 1, 8)`).bind(id).first<Invoice>();
  if (!invoice || invoice.canceled) return Response.json({ error: "NF-e não encontrada ou cancelada." }, { status: 404 });
  const issuerCnpj = invoice.supplierCnpj || invoice.accessKey.slice(6, 20);
  if (action === "list") {
    const page = body?.page;
    if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 100) return Response.json({ error: "Página inválida." }, { status: 400 });
    try {
      const result = await listAvailablePurchaseOrders(invoice.branch, issuerCnpj, page);
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Falha ao listar pedidos do fornecedor para XML:", error);
      return Response.json({ error: error instanceof Error ? error.message : "Não foi possível listar os pedidos." }, { status: 502 });
    }
  }
  const key = `xml_purchase:${id}`;
  const current = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(key).first<{ value: string }>();
  if (action === "unlink") {
    if (!current) return Response.json({ error: "A nota não possui pedido vinculado." }, { status: 409 });
    await env.DB.prepare("DELETE FROM site_state WHERE key = ?").bind(key).run();
    return Response.json({ ok: true });
  }
  const previous = current ? JSON.parse(current.value) as Link : null;
  const number = action === "refresh" ? previous?.number : body?.number;
  if (typeof number !== "string" || !/^\d{1,12}$/.test(number)) return Response.json({ error: "Número do pedido inválido." }, { status: 400 });
  try {
    const order = await fetchPurchaseOrder(invoice.branch, number);
    if (!supplierMatches(issuerCnpj, order.supplierCnpj)) return Response.json({ error: "O CNPJ do fornecedor do pedido não corresponde ao emitente da NF-e." }, { status: 409 });
    if (action === "preview") return Response.json({ order }, { headers: { "Cache-Control": "no-store" } });
    const now = new Date().toISOString();
    const link: Link = { number: order.number, supplierName: order.supplierName, supplierCnpj: order.supplierCnpj,
      approvalStatus: order.approvalStatus, status: order.status, total: order.total,
      linkedBy: previous?.linkedBy ?? actor.username, linkedAt: previous?.linkedAt ?? now, checkedAt: now };
    await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(key, JSON.stringify(link)).run();
    return Response.json({ ok: true, order: link });
  } catch (error) { console.error("Falha ao consultar pedido para XML:", error); return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar o pedido." }, { status: 502 }); }
}

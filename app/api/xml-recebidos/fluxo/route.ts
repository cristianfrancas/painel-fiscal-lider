import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { fetchPurchaseOrder, listAvailablePurchaseOrders, supplierMatches } from "@/lib/xml-purchase-orders";
import { nfseRecentStart } from "@/lib/nfse-period";

export const dynamic = "force-dynamic";

type Invoice = { id: string; branch: string; supplierCnpj: string | null; accessKey: string; canceled: number };
type Link = { number: string; supplierName: string; supplierCnpj: string; approvalStatus: string; status: string; total: number | null; linkedBy: string; linkedAt: string; checkedAt: string };
const validId = (id: string) => /^01\d{2}:(?:\d{44}|\d{50})$/.test(id);
const isNfse = (id: string) => id.split(":")[1]?.length === 50;

async function owner() { const actor = await getXmlActor(); return actor?.owner ? actor : null; }

export async function GET(request: Request): Promise<Response> {
  if (!await owner()) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const query = new URL(request.url).searchParams;
  const detailId = query.get("id");
  const stageSql = "CASE WHEN json_extract(b.value, '$.status') = 'booked' THEN 'completed' WHEN p.value IS NOT NULL THEN 'fiscal' ELSE 'awaiting' END";
  if (detailId !== null) {
    if (!validId(detailId)) return Response.json({ error: "Documento inválido." }, { status: 400 });
    const nfse = isNfse(detailId);
    const record = await env.DB.prepare(`SELECT i.id, i.branch, ${nfse ? "'nfse'" : "'nfe'"} AS kind,
      i.access_key AS accessKey, i.supplier_name AS supplierName,
      i.supplier_cnpj AS supplierCnpj, i.invoice_number AS invoiceNumber, i.issue_date AS issueDate,
      i.amount_cents AS amountCents, ${nfse ? "1" : "i.has_full_xml"} AS hasFullXml,
      p.value AS purchase, b.value AS bookkeeping,
      ${stageSql} AS stage FROM ${nfse ? "received_nfse_documents" : "received_xml_invoices"} AS i
      LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
      LEFT JOIN site_state AS b ON b.key = '${nfse ? "nfse_sf1:" : "xml_sf1:"}' || i.id
      WHERE i.id = ? AND i.canceled = 0
        AND ${nfse ? "COALESCE(substr(i.supplier_cnpj, 1, 8), '')" : "substr(i.access_key, 7, 8)"} <> substr(i.recipient_cnpj, 1, 8)
        ${nfse ? "AND i.issue_date >= ?" : ""}`).bind(...(nfse ? [detailId, nfseRecentStart()] : [detailId])).first();
    return record ? Response.json({ record }, { headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "Documento não encontrado." }, { status: 404 });
  }
  const branch = query.get("branch") ?? "";
  const stage = query.get("stage") ?? "";
  const search = query.get("search")?.trim() ?? "";
  const fromDate = query.get("from") ?? "";
  const toDate = query.get("to") ?? "";
  const xmlType = query.get("xml") ?? "";
  const documentType = query.get("type") ?? "";
  const approvalFilter = query.get("approval") ?? "";
  const page = Math.max(1, Math.min(1000, Number(query.get("page") ?? 1) || 1));
  if ((branch && !/^01\d{2}$/.test(branch)) || !["", "awaiting", "fiscal", "completed"].includes(stage) || search.length > 80 ||
    (fromDate && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) || (toDate && !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) ||
    (fromDate && toDate && fromDate > toDate) || !["", "full", "summary"].includes(xmlType) ||
    !["", "nfe", "nfse"].includes(documentType) ||
    !["", "L", "B", "R", "unknown"].includes(approvalFilter)) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  const where = ["i.canceled = 0", "(i.hasSummary = 1 OR i.hasFullXml = 1)",
    "i.issuerBase <> substr(i.recipientCnpj, 1, 8)"];
  const binds: (string | number)[] = [];
  if (branch) { where.push("i.branch = ?"); binds.push(branch); }
  if (documentType) { where.push("i.kind = ?"); binds.push(documentType); }
  if (fromDate) { where.push("i.issueDate >= ?"); binds.push(fromDate); }
  if (toDate) { where.push("i.issueDate <= ?"); binds.push(toDate); }
  if (xmlType === "full") where.push("i.hasFullXml = 1");
  if (xmlType === "summary") where.push("i.hasFullXml = 0 AND i.hasSummary = 1");
  if (approvalFilter === "unknown") where.push("p.value IS NOT NULL AND COALESCE(json_extract(p.value, '$.approvalStatus'), 'unknown') NOT IN ('L', 'B', 'R')");
  else if (approvalFilter) { where.push("json_extract(p.value, '$.approvalStatus') = ?"); binds.push(approvalFilter); }
  if (search) { where.push("(i.supplierName LIKE ? OR i.supplierCnpj LIKE ? OR i.invoiceNumber LIKE ? OR i.accessKey LIKE ? OR json_extract(p.value, '$.number') LIKE ?)");
    binds.push(...Array(5).fill(`%${search.replace(/[%_]/g, "")}%`)); }
  if (stage) { where.push(`${stageSql} = ?`); binds.push(stage); }
  const from = `FROM (
    SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj,
      recipient_cnpj AS recipientCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
      amount_cents AS amountCents, has_full_xml AS hasFullXml, has_summary AS hasSummary,
      first_seen_at AS firstSeenAt, canceled, 'nfe' AS kind, substr(access_key, 7, 8) AS issuerBase
    FROM received_xml_invoices
    UNION ALL
    SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj,
      recipient_cnpj AS recipientCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
      amount_cents AS amountCents, 1 AS hasFullXml, 0 AS hasSummary,
      first_seen_at AS firstSeenAt, canceled, 'nfse' AS kind, COALESCE(substr(supplier_cnpj, 1, 8), '') AS issuerBase
    FROM received_nfse_documents WHERE issue_date >= ?
  ) AS i LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
    LEFT JOIN site_state AS b ON b.key = CASE WHEN i.kind = 'nfse' THEN 'nfse_sf1:' ELSE 'xml_sf1:' END || i.id
    WHERE ${where.join(" AND ")}`;
  try {
    const [records, count] = await Promise.all([
      env.DB.prepare(`SELECT i.id, i.branch, i.kind, i.accessKey, i.supplierName, i.supplierCnpj,
        i.invoiceNumber, i.issueDate, i.amountCents, i.hasFullXml, p.value AS purchase, b.value AS bookkeeping,
        ${stageSql} AS stage ${from} ORDER BY COALESCE(i.issueDate, i.firstSeenAt) DESC, i.id DESC LIMIT 50 OFFSET ?`)
        .bind(nfseRecentStart(), ...binds, (page - 1) * 50).all(),
      env.DB.prepare(`SELECT COUNT(*) AS total ${from}`).bind(nfseRecentStart(), ...binds).first<{ total: number }>(),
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
  if (typeof id !== "string" || !validId(id) || !["preview", "link", "refresh", "unlink", "list"].includes(String(action))) {
    return Response.json({ error: "Pedido ou nota inválidos." }, { status: 400 });
  }
  const nfse = isNfse(id);
  const invoice = await env.DB.prepare(`SELECT id, branch, supplier_cnpj AS supplierCnpj, access_key AS accessKey, canceled
    FROM ${nfse ? "received_nfse_documents" : "received_xml_invoices"} WHERE id = ?
      AND ${nfse ? "COALESCE(substr(supplier_cnpj, 1, 8), '')" : "substr(access_key, 7, 8)"} <> substr(recipient_cnpj, 1, 8)
      ${nfse ? "AND issue_date >= ?" : ""}`).bind(...(nfse ? [id, nfseRecentStart()] : [id])).first<Invoice>();
  if (!invoice || invoice.canceled) return Response.json({ error: "Documento não encontrado ou cancelado." }, { status: 404 });
  const issuerCnpj = invoice.supplierCnpj || (nfse ? "" : invoice.accessKey.slice(6, 20));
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

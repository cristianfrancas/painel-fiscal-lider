import { env } from "cloudflare:workers";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { canSeeFlowInvoice, protectedSuppliers } from "@/lib/xml-flow-privacy";
import { fetchPurchaseOrders, listAvailablePurchaseOrders, supplierMatches } from "@/lib/xml-purchase-orders";
import { balanceCents, linkedOrders, makePurchaseLink, type XmlPurchaseLink } from "@/lib/xml-purchase-link";
import { XML_FLOW_START } from "@/lib/xml-flow-period";
import { manualFaturaRecord, readManualFatura, validFaturaId } from "@/lib/manual-faturas";

export const dynamic = "force-dynamic";

type Invoice = { id: string; branch: string; supplierCnpj: string | null; accessKey: string; amountCents: number | null; canceled: number };
const validId = (id: string) => /^01\d{2}:(?:\d{44}|[A-Z0-9]{50})$/i.test(id);
const isNfse = (id: string) => id.split(":")[1]?.length === 50;

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const query = new URL(request.url).searchParams;
  const detailId = query.get("id");
  const stageSql = "CASE WHEN nr.value IS NOT NULL THEN 'rejected' WHEN json_extract(b.value, '$.status') = 'booked' THEN 'completed' WHEN p.value IS NOT NULL THEN 'fiscal' ELSE 'awaiting' END";
  if (detailId !== null) {
    if (validFaturaId(detailId)) {
      try {
        const fatura = await readManualFatura(detailId, actor);
        return fatura ? Response.json({ record: manualFaturaRecord(fatura) }, { headers: { "Cache-Control": "no-store" } })
          : Response.json({ error: "Documento não encontrado." }, { status: 404 });
      } catch (error) {
        console.error("Falha ao consultar fatura na Central:", error);
        return Response.json({ error: "Consulta temporariamente indisponível. Tente novamente." }, { status: 503 });
      }
    }
    if (!validId(detailId)) return Response.json({ error: "Documento inválido." }, { status: 400 });
    const nfse = isNfse(detailId);
    try {
      const record = await env.DB.prepare(`SELECT i.id, i.branch, ${nfse ? "'nfse'" : "'nfe'"} AS kind,
      i.access_key AS accessKey, i.supplier_name AS supplierName,
      i.supplier_cnpj AS supplierCnpj, i.invoice_number AS invoiceNumber, i.issue_date AS issueDate,
      i.amount_cents AS amountCents, ${nfse ? "1" : "i.has_full_xml"} AS hasFullXml,
      p.value AS purchase, b.value AS bookkeeping, r.value AS refusal, nr.value AS nonRealized,
      ${stageSql} AS stage FROM ${nfse ? "received_nfse_documents" : "received_xml_invoices"} AS i
      LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
      LEFT JOIN site_state AS b ON b.key = '${nfse ? "nfse_sf1:" : "xml_sf1:"}' || i.id
      LEFT JOIN site_state AS r ON r.key = 'xml_purchase_refusal:' || i.id
      LEFT JOIN site_state AS nr ON nr.key = 'xml_nao_realizada:' || i.id
      WHERE i.id = ? AND i.canceled = 0
        AND ${nfse ? "COALESCE(substr(i.supplier_cnpj, 1, 8), '')" : "substr(i.access_key, 7, 8)"} <> substr(i.recipient_cnpj, 1, 8)
        AND i.issue_date >= ?`).bind(detailId, XML_FLOW_START).first();
      const allowed = record && canSeeFlowInvoice(actor, record as { branch: string; supplierCnpj: string | null; accessKey: string }, await protectedSuppliers());
      return allowed ? Response.json({ record }, { headers: { "Cache-Control": "no-store" } })
        : Response.json({ error: "Documento não encontrado." }, { status: 404 });
    } catch (error) {
      console.error("Falha ao consultar documento do fluxo XML:", error instanceof Error ? error.message : error);
      return Response.json({ error: "Consulta temporariamente indisponível. Tente novamente." }, { status: 503 });
    }
  }
  const branch = query.get("branch") ?? "";
  const stage = query.get("stage") ?? "";
  const bookkeepingFilter = query.get("bookkeeping") ?? "";
  const search = query.get("search")?.trim() ?? "";
  const fromDate = query.get("from") ?? "";
  const toDate = query.get("to") ?? "";
  const xmlType = query.get("xml") ?? "";
  const documentType = query.get("type") ?? "";
  const approvalFilter = query.get("approval") ?? "";
  const page = Math.max(1, Math.min(1000, Number(query.get("page") ?? 1) || 1));
  if ((branch && !/^01\d{2}$/.test(branch)) || !["", "awaiting", "fiscal", "completed", "rejected"].includes(stage) ||
    !["", "booked", "review"].includes(bookkeepingFilter) || search.length > 80 ||
    (fromDate && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) || (toDate && !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) ||
    (fromDate && toDate && fromDate > toDate) || !["", "full", "summary"].includes(xmlType) ||
    !["", "nfe", "nfse", "fatura"].includes(documentType) ||
    !["", "L", "B", "R", "unknown"].includes(approvalFilter)) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  const where = ["i.canceled = 0", "i.issueDate >= ?", "(i.hasSummary = 1 OR i.hasFullXml = 1)",
    "i.issuerBase <> substr(i.recipientCnpj, 1, 8)"];
  const binds: (string | number)[] = [XML_FLOW_START];
  if (!actor.owner && actor.portalAccess.xmlFlowRole === "comum") {
    const branches = actor.portalAccess.branchCodes;
    if (branches !== null) {
      if (!branches.length) return Response.json({ records: [], hasMore: false, page }, { headers: { "Cache-Control": "no-store" } });
      where.push(`i.branch IN (${branches.map(() => "?").join(",")})`); binds.push(...branches);
    }
    const restricted = [...await protectedSuppliers()];
    where.push("length(i.supplierCnpj) = 14");
    if (restricted.length) { where.push(`i.supplierCnpj NOT IN (${restricted.map(() => "?").join(",")})`); binds.push(...restricted); }
  }
  if (branch) { where.push("i.branch = ?"); binds.push(branch); }
  if (documentType) { where.push("i.kind = ?"); binds.push(documentType); }
  if (fromDate) { where.push("i.issueDate >= ?"); binds.push(fromDate); }
  if (toDate) { where.push("i.issueDate <= ?"); binds.push(toDate); }
  if (xmlType === "full") where.push("i.kind <> 'fatura' AND i.hasFullXml = 1");
  if (xmlType === "summary") where.push("i.kind <> 'fatura' AND i.hasFullXml = 0 AND i.hasSummary = 1");
  if (approvalFilter === "unknown") where.push("p.value IS NOT NULL AND COALESCE(json_extract(p.value, '$.approvalStatus'), 'unknown') NOT IN ('L', 'B', 'R')");
  else if (approvalFilter) { where.push("json_extract(p.value, '$.approvalStatus') = ?"); binds.push(approvalFilter); }
  if (search) { where.push("(i.supplierName LIKE ? OR i.supplierCnpj LIKE ? OR i.invoiceNumber LIKE ? OR i.accessKey LIKE ? OR json_extract(p.value, '$.number') LIKE ? OR EXISTS (SELECT 1 FROM json_each(p.value, '$.orders') AS linked_order WHERE json_extract(linked_order.value, '$.number') LIKE ?))");
    binds.push(...Array(6).fill(`%${search.replace(/[%_]/g, "")}%`)); }
  if (stage === "completed" && bookkeepingFilter === "review") {
    // A divergência é uma classificação da SF1, não uma mudança de etapa do fluxo.
    // Inclua notas ainda aguardando pedido ou na fila fiscal sem marcá-las como concluídas.
    where.push("nr.value IS NULL", "json_extract(b.value, '$.status') = 'review'");
  } else if (stage) { where.push(`${stageSql} = ?`); binds.push(stage); }
  const from = `FROM (
    SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj,
      recipient_cnpj AS recipientCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
      amount_cents AS amountCents, has_full_xml AS hasFullXml, has_summary AS hasSummary,
      first_seen_at AS firstSeenAt, canceled, 'nfe' AS kind, substr(access_key, 7, 8) AS issuerBase,
      NULL AS dueDate, NULL AS fileName
    FROM received_xml_invoices
    UNION ALL
    SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj,
      recipient_cnpj AS recipientCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
      amount_cents AS amountCents, 1 AS hasFullXml, 0 AS hasSummary,
      first_seen_at AS firstSeenAt, canceled, 'nfse' AS kind, COALESCE(substr(supplier_cnpj, 1, 8), '') AS issuerBase,
      NULL AS dueDate, NULL AS fileName
    FROM received_nfse_documents
    UNION ALL
    SELECT id, branch, '' AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj,
      '' AS recipientCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
      amount_cents AS amountCents, 0 AS hasFullXml, 1 AS hasSummary,
      created_at AS firstSeenAt, 0 AS canceled, 'fatura' AS kind, substr(supplier_cnpj, 1, 8) AS issuerBase,
      due_date AS dueDate, attachment_name AS fileName
    FROM manual_faturas
  ) AS i LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
    LEFT JOIN site_state AS b ON b.key = CASE WHEN i.kind = 'nfse' THEN 'nfse_sf1:' WHEN i.kind = 'fatura' THEN 'fatura_sf1:' ELSE 'xml_sf1:' END || i.id
    LEFT JOIN site_state AS r ON r.key = 'xml_purchase_refusal:' || i.id
    LEFT JOIN site_state AS nr ON nr.key = 'xml_nao_realizada:' || i.id
    WHERE ${where.join(" AND ")}`;
  try {
    const records = await env.DB.prepare(`SELECT i.id, i.branch, i.kind, i.accessKey, i.supplierName, i.supplierCnpj,
        i.invoiceNumber, i.issueDate, i.dueDate, i.fileName, i.amountCents, i.hasFullXml,
        p.value AS purchase, b.value AS bookkeeping, r.value AS refusal, nr.value AS nonRealized,
        ${stageSql} AS stage ${from} ORDER BY COALESCE(i.issueDate, i.firstSeenAt) DESC, i.id DESC LIMIT 51 OFFSET ?`)
      .bind(...binds, (page - 1) * 50).all();
    return Response.json({ records: records.results.slice(0, 50), hasMore: records.results.length > 50, page },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) { console.error("Falha ao listar fluxo XML:", error instanceof Error ? error.message : error); return Response.json({ error: "Consulta temporariamente indisponível. Tente novamente." }, { status: 503 }); }
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { id?: unknown; number?: unknown; numbers?: unknown; reason?: unknown; observation?: unknown; action?: unknown; page?: unknown } | null;
  const id = body?.id;
  const action = body?.action;
  if (typeof id !== "string" || !validId(id) || !["preview", "link", "refresh", "reject", "list"].includes(String(action))) {
    return Response.json({ error: "Pedido ou nota inválidos." }, { status: 400 });
  }
  if (action === "link" && body?.observation !== undefined && typeof body.observation !== "string")
    return Response.json({ error: "Observação inválida." }, { status: 400 });
  const observation = action === "link" && typeof body?.observation === "string" ? body.observation.trim() : "";
  if (observation.length > 1000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(observation))
    return Response.json({ error: "A observação deve ter no máximo 1.000 caracteres válidos." }, { status: 400 });
  const nfse = isNfse(id);
  const invoice = await env.DB.prepare(`SELECT id, branch, supplier_cnpj AS supplierCnpj, access_key AS accessKey, amount_cents AS amountCents, canceled
    FROM ${nfse ? "received_nfse_documents" : "received_xml_invoices"} WHERE id = ?
      AND ${nfse ? "COALESCE(substr(supplier_cnpj, 1, 8), '')" : "substr(access_key, 7, 8)"} <> substr(recipient_cnpj, 1, 8)
      AND issue_date >= ?`).bind(id, XML_FLOW_START).first<Invoice>();
  if (!invoice || invoice.canceled) return Response.json({ error: "Documento não encontrado ou cancelado." }, { status: 404 });
  if (!canSeeFlowInvoice(actor, invoice, await protectedSuppliers())) return Response.json({ error: "Documento não encontrado." }, { status: 404 });
  if (!nfse) {
    const manifested = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_nao_realizada:${id}`).first();
    if (manifested) return Response.json({ error: "A operação desta NF-e foi registrada como não realizada. Não é possível vinculá-la ou enviá-la ao fiscal." }, { status: 409 });
  }
  if (action === "reject" && !actor.owner && actor.portalAccess.xmlFlowRole !== "fiscal") return Response.json({ error: "Apenas o fiscal pode recusar escrituração." }, { status: 403 });
  if ((action === "preview" || action === "link") && !actor.owner && actor.portalAccess.xmlFlowRole === "fiscal") return Response.json({ error: "O fiscal consulta os pedidos; o vínculo é feito na etapa anterior." }, { status: 403 });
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
  const refusalKey = `xml_purchase_refusal:${id}`;
  const current = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(key).first<{ value: string }>();
  if (action === "reject") {
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5 || reason.length > 500) return Response.json({ error: "Informe uma justificativa de 5 a 500 caracteres." }, { status: 400 });
    if (!current) return Response.json({ error: "Esta nota não está mais aguardando escrituração." }, { status: 409 });
    const book = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?")
      .bind(`${nfse ? "nfse_sf1:" : "xml_sf1:"}${id}`).first<{ value: string }>();
    if (book?.value && (JSON.parse(book.value) as { status?: string }).status === "booked") {
      return Response.json({ error: "A nota já foi escriturada e não pode ser devolvida." }, { status: 409 });
    }
    const previous = JSON.parse(current.value) as XmlPurchaseLink;
    const refusal = { reason, rejectedBy: actor.username, rejectedAt: new Date().toISOString(),
      orderNumbers: linkedOrders(previous).map((order) => order.number) };
    try {
      const updated = await env.DB.prepare("UPDATE site_state SET key = ?, value = ? WHERE key = ? AND value = ?")
        .bind(refusalKey, JSON.stringify(refusal), key, current.value).run();
      if (updated.meta.changes !== 1) return Response.json({ error: "O vínculo mudou durante a recusa. Atualize a fila e tente novamente." }, { status: 409 });
      return Response.json({ ok: true });
    } catch (error) {
      console.error("Falha ao devolver nota ao vínculo:", error instanceof Error ? error.message : error);
      return Response.json({ error: "Não foi possível registrar a recusa. A nota permanece aguardando escrituração." }, { status: 503 });
    }
  }
  const previous = current ? JSON.parse(current.value) as XmlPurchaseLink : null;
  if (action === "link" && previous) return Response.json({ error: "A nota já possui pedido vinculado. Para devolvê-la, use Recusar escrituração." }, { status: 409 });
  const numbers = action === "refresh" ? linkedOrders(previous).map((order) => order.number)
    : action === "preview" ? [body?.number] : Array.isArray(body?.numbers) ? body.numbers : [body?.number];
  if (!numbers.length || numbers.length > 10 || numbers.some((number) => typeof number !== "string" || !/^\d{1,12}$/.test(number)) ||
    new Set(numbers.map((number) => String(Number(number)))).size !== numbers.length) {
    return Response.json({ error: "Informe de 1 a 10 pedidos diferentes e válidos." }, { status: 400 });
  }
  try {
    const orders = await fetchPurchaseOrders(invoice.branch, numbers as string[]);
    const supplierMismatch = orders.find((order) => !supplierMatches(issuerCnpj, order.supplierCnpj));
    if (supplierMismatch) return Response.json({ error: `O fornecedor do pedido ${supplierMismatch.number} não corresponde ao emitente da nota.` }, { status: 409 });
    if (action === "preview") return Response.json({ order: orders[0] }, { headers: { "Cache-Control": "no-store" } });
    if (action === "link") {
      const invalid = orders.find((order) => !["OPEN", "PARTIAL"].includes(order.status) || !["L", "B"].includes(order.approvalStatus));
      if (invalid) return Response.json({ error: `Pedido ${invalid.number} não está disponível para vínculo (situação ou aprovação). Pedidos em aprovação são aceitos.` }, { status: 409 });
      const balance = balanceCents(orders);
      if (balance == null || !Number.isSafeInteger(invoice.amountCents) || (invoice.amountCents ?? 0) <= 0) {
        return Response.json({ error: "Não foi possível confirmar o valor da nota ou o saldo de todos os pedidos no Protheus." }, { status: 409 });
      }
      if (balance < invoice.amountCents!) {
        const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
        return Response.json({ error: `Saldo insuficiente: ${money(balance)} nos pedidos para uma nota de ${money(invoice.amountCents!)}. Faltam ${money(invoice.amountCents! - balance)}.` }, { status: 409 });
      }
    }
    const link = makePurchaseLink(orders, actor.username, previous);
    if (action === "link") {
      if (observation) link.observation = observation;
      if (!nfse) {
        const [manifested, manifestLock] = await Promise.all([
          env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_nao_realizada:${id}`).first(),
          env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_manifest_lock:${id}`).first<{ value: string }>(),
        ]);
        if (manifested || (manifestLock?.value && manifestLock.value.slice(0, 24) >= new Date().toISOString()))
          return Response.json({ error: "Manifestação desta NF-e em andamento ou já registrada. Atualize a fila." }, { status: 409 });
      }
      const inserted = await env.DB.prepare(`INSERT INTO site_state (key, value)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM site_state WHERE key = ?)
          AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = ?)
          AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = ? AND substr(value, 1, 24) >= ?)
        ON CONFLICT(key) DO NOTHING`)
        .bind(key, JSON.stringify(link), key, `xml_nao_realizada:${id}`, `xml_manifest_lock:${id}`, new Date().toISOString()).run();
      if (inserted.meta.changes !== 1) return Response.json({ error: "A nota mudou durante o vínculo. Atualize a fila e tente novamente." }, { status: 409 });
      await env.DB.prepare("DELETE FROM site_state WHERE key = ?").bind(refusalKey).run();
    } else {
      await env.DB.prepare("UPDATE site_state SET value = ? WHERE key = ?").bind(JSON.stringify(link), key).run();
    }
    return Response.json({ ok: true, order: link });
  } catch (error) { console.error("Falha ao consultar pedido para XML:", error); return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar o pedido." }, { status: 502 }); }
}

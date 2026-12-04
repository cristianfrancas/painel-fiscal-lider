import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getTransferConfig } from "@/lib/transfer-store";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  try {
    const query = new URL(request.url).searchParams;
    const branch = (query.get("branch") ?? "").trim();
    const supplier = (query.get("supplier") ?? "").trim();
    const number = (query.get("number") ?? "").trim();
    const key = (query.get("key") ?? "").trim();
    const from = (query.get("from") ?? "").trim();
    const to = (query.get("to") ?? "").trim();
    const status = (query.get("status") ?? "").trim();
    const bookkeeping = (query.get("bookkeeping") ?? "").trim();
    const page = Math.max(1, Math.min(2000, Number(query.get("page") ?? 1) || 1));
    if ((branch && (!/^\d{4}$/.test(branch) || !branchAllowed(actor.portalAccess, branch))) || supplier.length > 100 || (number && !/^\d{1,9}$/.test(number)) || (key && !/^\d{1,44}$/.test(key)) || (from && !/^20\d{2}-\d{2}-\d{2}$/.test(from)) || (to && !/^20\d{2}-\d{2}-\d{2}$/.test(to)) || !["", "full", "summary", "canceled", "science", "awaiting_science", "outside_science_window"].includes(status) || !["", "booked", "unbooked", "review", "pending"].includes(bookkeeping)) return Response.json({ error: "Filtros inválidos." }, { status: 400 });
    const where: string[] = ["(has_summary = 1 OR has_full_xml = 1)", "substr(access_key, 7, 14) <> recipient_cnpj"];
    const binds: (string | number)[] = [];
    if (actor.portalAccess.branchCodes !== null) { where.push(`branch IN (${actor.portalAccess.branchCodes.map(() => "?").join(",") || "''"})`); binds.push(...actor.portalAccess.branchCodes); }
    if (branch) { where.push("branch = ?"); binds.push(branch); }
    if (supplier) {
      const namePart = supplier.replace(/[%_]/g, "");
      const cnpjPart = supplier.replace(/\D/g, "");
      if (cnpjPart) { where.push("(supplier_name LIKE ? OR supplier_cnpj LIKE ?)"); binds.push(`%${namePart}%`, `%${cnpjPart}%`); }
      else { where.push("supplier_name LIKE ?"); binds.push(`%${namePart}%`); }
    }
    if (number) { where.push("invoice_number = ?"); binds.push(String(Number(number))); }
    if (key) { where.push("access_key LIKE ?"); binds.push(`${key}%`); }
    if (from) { where.push("issue_date >= ?"); binds.push(from); }
    if (to) { where.push("issue_date <= ?"); binds.push(to); }
    if (status === "full") where.push("has_full_xml = 1 AND canceled = 0");
    if (status === "summary") where.push("has_full_xml = 0 AND canceled = 0");
    if (status === "canceled") where.push("canceled = 1");
    if (status === "science") where.push("has_full_xml = 0 AND canceled = 0 AND EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_ciencia:' || received_xml_invoices.id)");
    if (status === "awaiting_science") where.push("has_full_xml = 0 AND canceled = 0 AND (issue_date IS NULL OR issue_date >= date('now', '-10 days')) AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_ciencia:' || received_xml_invoices.id) AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_nao_realizada:' || received_xml_invoices.id)");
    if (status === "outside_science_window") where.push("has_full_xml = 0 AND canceled = 0 AND issue_date < date('now', '-10 days') AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_ciencia:' || received_xml_invoices.id) AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_nao_realizada:' || received_xml_invoices.id)");
    if (bookkeeping) {
      where.push("canceled = 0");
      where.push(bookkeeping === "pending" ? "b.value IS NULL" : "json_extract(b.value, '$.status') = ?");
      if (bookkeeping !== "pending") binds.push(bookkeeping);
    }
    const sql = `SELECT id, branch, recipient_cnpj AS recipientCnpj, access_key AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate, amount_cents AS amountCents, has_summary AS hasSummary, has_full_xml AS hasFullXml, canceled, first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt, b.value AS bookkeeping, (SELECT COUNT(*) FROM received_xml_files WHERE invoice_id = received_xml_invoices.id AND kind = 'event') AS eventCount, (SELECT value FROM site_state WHERE key = 'xml_ciencia:' || received_xml_invoices.id) AS ciencia, (SELECT value FROM site_state WHERE key = 'xml_nao_realizada:' || received_xml_invoices.id) AS nonRealized FROM received_xml_invoices LEFT JOIN site_state AS b ON b.key = 'xml_sf1:' || received_xml_invoices.id ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY COALESCE(issue_date, first_seen_at) DESC, id DESC LIMIT 51 OFFSET ?`;
    const statsWhere = ["(has_summary = 1 OR has_full_xml = 1)", "substr(access_key, 7, 14) <> recipient_cnpj"];
    const statsBinds: string[] = [];
    if (actor.portalAccess.branchCodes !== null) {
      statsWhere.push(`branch IN (${actor.portalAccess.branchCodes.map(() => "?").join(",") || "''"})`);
      statsBinds.push(...actor.portalAccess.branchCodes);
    }
    const [records, cursors, runs, config, summary] = await Promise.all([
      env.DB.prepare(sql).bind(...binds, (page - 1) * 50).all(),
      env.DB.prepare("SELECT cnpj, branch, last_nsu AS lastNsu, max_nsu AS maxNsu, last_checked_at AS lastCheckedAt, next_check_at AS nextCheckAt, last_status AS lastStatus, last_error AS lastError FROM received_xml_cursors ORDER BY branch").all(),
      env.DB.prepare("SELECT branch, cnpj, status_code AS statusCode, document_count AS documentCount, checked_at AS checkedAt, message FROM received_xml_sync_runs WHERE status_code NOT LIKE 'AUDIT_%' ORDER BY checked_at DESC LIMIT 30").all(),
      getTransferConfig(),
      env.DB.prepare(`SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN canceled = 1 THEN 1 ELSE 0 END), 0) AS canceled,
        COALESCE(SUM(CASE WHEN canceled = 0 AND has_full_xml = 1 THEN 1 ELSE 0 END), 0) AS full,
        COALESCE(SUM(CASE WHEN canceled = 0 AND has_full_xml = 0 THEN 1 ELSE 0 END), 0) AS summary,
        COALESCE(SUM(CASE WHEN canceled = 0 AND has_full_xml = 0 AND (issue_date IS NULL OR issue_date >= date('now', '-10 days')) AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_ciencia:' || received_xml_invoices.id) AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_nao_realizada:' || received_xml_invoices.id) THEN 1 ELSE 0 END), 0) AS awaitingCiencia,
        COALESCE(SUM(CASE WHEN canceled = 0 AND has_full_xml = 0 AND issue_date < date('now', '-10 days') AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_ciencia:' || received_xml_invoices.id) AND NOT EXISTS (SELECT 1 FROM site_state WHERE key = 'xml_nao_realizada:' || received_xml_invoices.id) THEN 1 ELSE 0 END), 0) AS outsideScienceWindow
        ,COALESCE(SUM(CASE WHEN canceled = 0 AND json_extract(b.value, '$.status') = 'booked' THEN 1 ELSE 0 END), 0) AS booked,
        COALESCE(SUM(CASE WHEN canceled = 0 AND json_extract(b.value, '$.status') = 'unbooked' THEN 1 ELSE 0 END), 0) AS unbooked,
        COALESCE(SUM(CASE WHEN canceled = 0 AND json_extract(b.value, '$.status') = 'review' THEN 1 ELSE 0 END), 0) AS review,
        COALESCE(SUM(CASE WHEN canceled = 0 AND b.value IS NULL THEN 1 ELSE 0 END), 0) AS pending
        FROM received_xml_invoices LEFT JOIN site_state AS b ON b.key = 'xml_sf1:' || received_xml_invoices.id WHERE ${statsWhere.join(" AND ")}`).bind(...statsBinds).first(),
    ]);
    return Response.json({ records: records.results.slice(0, 50), hasMore: records.results.length > 50,
      summary,
      scienceCutoff: new Date(Date.now() - 10 * 24 * 60 * 60_000).toISOString().slice(0, 10),
      branches: config.branches.filter((item) => item.active && branchAllowed(actor.portalAccess, item.code)).map(({ code, city, uf, cnpj }) => ({ code, city, uf, cnpj, displayName: code === "0101" ? "Matriz" : city })),
      cursors: cursors.results.filter((row) => branchAllowed(actor.portalAccess, (row as { branch: string }).branch)), runs: runs.results.filter((row) => branchAllowed(actor.portalAccess, (row as { branch: string }).branch)), syncConfigured: Boolean(env.XML_COLLECTOR_TOKEN), manualSyncConfigured: Boolean(env.XML_COLLECTOR_TOKEN && env.XML_WORKER_URL), owner: actor.owner,
      access: { fiscal: actor.fiscalAccess, transfers: actor.transfersAccess, toolbox: actor.toolboxAccess, crm: actor.crmAccess, orderInvoice: actor.orderInvoiceAccess },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao consultar XML recebidos:", error);
    return Response.json({ error: "Não foi possível consultar os XMLs." }, { status: 503 });
  }
}

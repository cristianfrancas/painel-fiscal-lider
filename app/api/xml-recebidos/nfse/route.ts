import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { getTransferConfig } from "@/lib/transfer-store";
import { nfseRecentStart } from "@/lib/nfse-period";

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
    if ((branch && (!/^\d{4}$/.test(branch) || !branchAllowed(actor.portalAccess, branch))) || supplier.length > 100
      || (number && !/^\d{1,15}$/.test(number)) || (key && !/^[A-Z0-9]{1,50}$/i.test(key))
      || (from && !/^20\d{2}-\d{2}-\d{2}$/.test(from)) || (to && !/^20\d{2}-\d{2}-\d{2}$/.test(to))
      || !["", "active", "canceled"].includes(status) || !["", "booked", "unbooked", "review", "pending"].includes(bookkeeping)) return Response.json({ error: "Filtros inválidos." }, { status: 400 });
    const cutoff = nfseRecentStart();
    const where: string[] = ["issue_date >= ?"]; const binds: (string | number)[] = [cutoff];
    if (actor.portalAccess.branchCodes !== null) {
      where.push(`branch IN (${actor.portalAccess.branchCodes.map(() => "?").join(",") || "''"})`);
      binds.push(...actor.portalAccess.branchCodes);
    }
    if (branch) { where.push("branch = ?"); binds.push(branch); }
    if (supplier) {
      const name = supplier.replace(/[%_]/g, ""); const cnpj = supplier.replace(/\D/g, "");
      where.push(cnpj ? "(supplier_name LIKE ? OR supplier_cnpj LIKE ?)" : "supplier_name LIKE ?");
      binds.push(`%${name}%`); if (cnpj) binds.push(`%${cnpj}%`);
    }
    if (number) { where.push("invoice_number = ?"); binds.push(String(BigInt(number))); }
    if (key) {
      where.push(key.length === 50 ? "access_key = ?" : "access_key LIKE ?");
      binds.push(key.length === 50 ? key.toUpperCase() : `${key.toUpperCase()}%`);
    }
    if (from) { where.push("issue_date >= ?"); binds.push(from); }
    if (to) { where.push("issue_date <= ?"); binds.push(to); }
    if (status) { where.push("canceled = ?"); binds.push(status === "canceled" ? 1 : 0); }
    if (bookkeeping) {
      where.push("canceled = 0");
      where.push(bookkeeping === "pending" ? "b.value IS NULL" : "json_extract(b.value, '$.status') = ?");
      if (bookkeeping !== "pending") binds.push(bookkeeping);
    }
    const scope: string[] = ["issue_date >= ?"]; const scopeBinds: string[] = [cutoff];
    if (actor.portalAccess.branchCodes !== null) {
      scope.push(`branch IN (${actor.portalAccess.branchCodes.map(() => "?").join(",") || "''"})`);
      scopeBinds.push(...actor.portalAccess.branchCodes);
    }
    const [documents, summary, cursors, runs, config] = await Promise.all([
      env.DB.prepare(`SELECT received_nfse_documents.id, branch, access_key AS accessKey, supplier_name AS supplierName,
        supplier_cnpj AS supplierCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
        amount_cents AS amountCents, canceled, first_seen_at AS firstSeenAt, b.value AS bookkeeping,
        (SELECT COUNT(*) FROM received_nfse_files WHERE document_id = received_nfse_documents.id AND kind = 'event') AS eventCount
        FROM received_nfse_documents LEFT JOIN site_state AS b ON b.key = 'nfse_sf1:' || received_nfse_documents.id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY COALESCE(issue_date, first_seen_at) DESC, id DESC LIMIT 51 OFFSET ?`)
        .bind(...binds, (page - 1) * 50).all(),
      env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(canceled), 0) AS canceled, MAX(issue_date) AS latestIssueDate,
        COALESCE(SUM(CASE WHEN canceled = 0 AND json_extract(b.value, '$.status') = 'booked' THEN 1 ELSE 0 END), 0) AS booked,
        COALESCE(SUM(CASE WHEN canceled = 0 AND json_extract(b.value, '$.status') = 'unbooked' THEN 1 ELSE 0 END), 0) AS unbooked,
        COALESCE(SUM(CASE WHEN canceled = 0 AND json_extract(b.value, '$.status') = 'review' THEN 1 ELSE 0 END), 0) AS review,
        COALESCE(SUM(CASE WHEN canceled = 0 AND b.value IS NULL THEN 1 ELSE 0 END), 0) AS pending
        FROM received_nfse_documents LEFT JOIN site_state AS b ON b.key = 'nfse_sf1:' || received_nfse_documents.id
        ${scope.length ? `WHERE ${scope.join(" AND ")}` : ""}`).bind(...scopeBinds).first(),
      env.DB.prepare("SELECT branch, cnpj, last_nsu AS lastNsu, last_checked_at AS lastCheckedAt, next_check_at AS nextCheckAt, last_status AS lastStatus, last_error AS lastError FROM received_nfse_cursors ORDER BY branch").all(),
      env.DB.prepare("SELECT branch, checked_at AS checkedAt, status, document_count AS documentCount, message FROM received_nfse_sync_runs ORDER BY checked_at DESC LIMIT 30").all(),
      getTransferConfig(),
    ]);
    return Response.json({ records: documents.results.slice(0, 50), hasMore: documents.results.length > 50, summary, periodStart: cutoff,
      branches: config.branches.filter((item) => item.active && branchAllowed(actor.portalAccess, item.code))
        .map(({ code, city, uf, cnpj }) => ({ code, city, uf, cnpj, displayName: code === "0101" ? "Matriz" : city })),
      cursors: cursors.results.filter((item) => branchAllowed(actor.portalAccess, (item as { branch: string }).branch)),
      runs: runs.results.filter((item) => branchAllowed(actor.portalAccess, (item as { branch: string }).branch)),
      owner: actor.owner, syncConfigured: Boolean(env.XML_COLLECTOR_TOKEN && env.XML_WORKER_URL),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha na consulta NFS-e:", error);
    return Response.json({ error: "Não foi possível consultar as NFS-e." }, { status: 503 });
  }
}

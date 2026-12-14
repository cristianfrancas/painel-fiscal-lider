import { env } from "cloudflare:workers";
import { parseNfseDistribution } from "@/lib/nfse-distribution";
import { getTransferConfig } from "@/lib/transfer-store";
import { nfseRecentStart, selectRecentNfseDocs } from "@/lib/nfse-period";

export const dynamic = "force-dynamic";

async function authorized(request: Request): Promise<boolean> {
  const expected = env.XML_COLLECTOR_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", encoder.encode(expected)), crypto.subtle.digest("SHA-256", encoder.encode(supplied))]);
  return new Uint8Array(a).every((byte, index) => byte === new Uint8Array(b)[index]);
}
async function branchFor(code: string) {
  const config = await getTransferConfig();
  if (!config.storageAvailable) throw new Error("Cadastro de filiais indisponível.");
  return config.branches.find((item) => item.active && item.code === code && /^\d{14}$/.test(item.cnpj) && item.cnpj.startsWith("21615084"));
}

export async function GET(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB || !env.BUCKET) return new Response(null, { status: 503 });
  const config = await getTransferConfig();
  if (!config.storageAvailable) return new Response(null, { status: 503 });
  const cursors = await env.DB.prepare("SELECT cnpj, last_nsu AS lastNsu, next_check_at AS nextCheckAt FROM received_nfse_cursors").all<{ cnpj: string; lastNsu: string; nextCheckAt: string | null }>();
  const byCnpj = new Map(cursors.results.map((row) => [row.cnpj, row]));
  return Response.json({ branches: config.branches.filter((item) => item.active && /^\d{14}$/.test(item.cnpj) && item.cnpj.startsWith("21615084"))
    .map((item) => ({ branch: item.code, cnpj: item.cnpj, lastNsu: byCnpj.get(item.cnpj)?.lastNsu ?? "0",
      nextCheckAt: byCnpj.get(item.cnpj)?.nextCheckAt ?? null })) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !/^\d{4}$/.test(body.branch)) return new Response(null, { status: 400 });
  const branch = await branchFor(body.branch);
  if (!branch) return new Response(null, { status: 404 });
  const now = new Date();
  const key = `nfse_sync_lease:${branch.cnpj}`;
  const lease = `${new Date(now.getTime() + 5 * 60_000).toISOString()}|${crypto.randomUUID()}`;
  const claimed = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE substr(site_state.value, 1, 24) < ?")
    .bind(key, lease, now.toISOString()).run();
  if (!claimed.meta.changes) return Response.json({ error: "Consulta da filial em andamento." }, { status: 409 });
  const cursor = await env.DB.prepare("SELECT last_nsu AS lastNsu, next_check_at AS nextCheckAt FROM received_nfse_cursors WHERE cnpj = ?")
    .bind(branch.cnpj).first<{ lastNsu: string; nextCheckAt: string | null }>();
  if (cursor?.nextCheckAt && cursor.nextCheckAt > now.toISOString()) {
    await env.DB.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(key, lease).run();
    return Response.json({ error: "Aguarde a próxima consulta ao ADN.", nextCheckAt: cursor.nextCheckAt }, { status: 429 });
  }
  return Response.json({ branch: branch.code, cnpj: branch.cnpj, lastNsu: cursor?.lastNsu ?? "0", lease });
}

export async function DELETE(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null) as { cnpj?: unknown; lease?: unknown } | null;
  if (typeof body?.cnpj !== "string" || !/^\d{14}$/.test(body.cnpj) || typeof body.lease !== "string" || body.lease.length > 80) return new Response(null, { status: 400 });
  await env.DB.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(`nfse_sync_lease:${body.cnpj}`, body.lease).run();
  return Response.json({ ok: true });
}

export async function POST(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB || !env.BUCKET) return new Response(null, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > 12_500_000) return new Response(null, { status: 413 });
  try {
    const body = await request.json() as { branch?: unknown; requestNsu?: unknown; lease?: unknown; response?: unknown; httpStatus?: unknown };
    if (typeof body.branch !== "string" || !/^\d{4}$/.test(body.branch) || typeof body.requestNsu !== "string" || !/^\d{1,15}$/.test(body.requestNsu)
      || typeof body.lease !== "string" || body.lease.length > 80 || !body.response || typeof body.response !== "object"
      || ![200, 404].includes(Number(body.httpStatus))) return new Response(null, { status: 400 });
    const branch = await branchFor(body.branch);
    if (!branch) return new Response(null, { status: 404 });
    const key = `nfse_sync_lease:${branch.cnpj}`;
    const lock = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(key).first<{ value: string }>();
    if (lock?.value !== body.lease) return Response.json({ error: "Consulta da filial expirou." }, { status: 409 });
    const cursor = await env.DB.prepare("SELECT last_nsu AS lastNsu FROM received_nfse_cursors WHERE cnpj = ?")
      .bind(branch.cnpj).first<{ lastNsu: string }>();
    if ((cursor?.lastNsu ?? "0") !== String(BigInt(body.requestNsu))) return Response.json({ error: "Cursor NSU alterado." }, { status: 409 });
    const result = await parseNfseDistribution(body.response, branch.cnpj, body.requestNsu);
    const now = new Date(); const timestamp = now.toISOString();
    const cutoff = nfseRecentStart(now);
    const recentNotes = result.documents.filter((doc) => doc.kind === "nfse" && doc.issueDate && doc.issueDate >= cutoff);
    const recentKeys = new Set(recentNotes.map((doc) => doc.accessKey));
    const eventKeys = [...new Set(result.documents.filter((doc) => doc.kind === "event" && !recentKeys.has(doc.accessKey)).map((doc) => doc.accessKey))];
    if (eventKeys.length) {
      const known = await env.DB.prepare(`SELECT access_key AS accessKey FROM received_nfse_documents
        WHERE branch = ? AND issue_date >= ? AND access_key IN (${eventKeys.map(() => "?").join(",")})`)
        .bind(branch.code, cutoff, ...eventKeys).all<{ accessKey: string }>();
      for (const item of known.results) recentKeys.add(item.accessKey);
    }
    const kept = selectRecentNfseDocs(result.documents, cutoff, recentKeys);
    const historicalIgnored = result.documents.length - kept.length;
    const nextCheckAt = result.status === "NENHUM_DOCUMENTO_LOCALIZADO" ? new Date(now.getTime() + 65 * 60_000).toISOString() : null;
    try {
      const statements: D1PreparedStatement[] = [];
      for (const doc of kept) {
        const documentId = `${branch.code}:${doc.accessKey}`;
        const objectKey = `received-nfse/${branch.cnpj}/${doc.nsu}.xml`;
        await env.BUCKET.put(objectKey, doc.xml, { httpMetadata: { contentType: "application/xml; charset=utf-8" } });
        if (doc.kind === "nfse") statements.push(env.DB.prepare(`INSERT INTO received_nfse_documents
          (id, branch, recipient_cnpj, access_key, supplier_name, supplier_cnpj, invoice_number, issue_date, amount_cents, canceled, first_seen_at, last_seen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT CASE WHEN EXISTS (SELECT 1 FROM received_nfse_files WHERE document_id = ? AND (event_type LIKE '%CANCEL%' OR event_type IN ('101101', '105102'))) THEN 1 ELSE 0 END), ?, ?)
          ON CONFLICT(id) DO UPDATE SET supplier_name=COALESCE(excluded.supplier_name, received_nfse_documents.supplier_name),
          supplier_cnpj=COALESCE(excluded.supplier_cnpj, received_nfse_documents.supplier_cnpj), invoice_number=COALESCE(excluded.invoice_number, received_nfse_documents.invoice_number),
          issue_date=COALESCE(excluded.issue_date, received_nfse_documents.issue_date), amount_cents=COALESCE(excluded.amount_cents, received_nfse_documents.amount_cents),
          canceled=MAX(received_nfse_documents.canceled, excluded.canceled), last_seen_at=excluded.last_seen_at`)
          .bind(documentId, branch.code, branch.cnpj, doc.accessKey, doc.supplierName, doc.supplierCnpj, doc.invoiceNumber,
            doc.issueDate, doc.amountCents, documentId, timestamp, timestamp));
        statements.push(env.DB.prepare("INSERT INTO received_nfse_files (id, document_id, branch, nsu, kind, event_type, object_key, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING")
          .bind(`${branch.code}:${doc.nsu}`, documentId, branch.code, doc.nsu, doc.kind, doc.eventType, objectKey, timestamp));
        if (doc.canceled) statements.push(env.DB.prepare("UPDATE received_nfse_documents SET canceled = 1, last_seen_at = ? WHERE id = ?")
          .bind(timestamp, documentId));
      }
      statements.push(env.DB.prepare(`INSERT INTO received_nfse_cursors
        (cnpj, branch, last_nsu, last_checked_at, next_check_at, last_status, last_error) VALUES (?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(cnpj) DO UPDATE SET last_nsu=excluded.last_nsu, last_checked_at=excluded.last_checked_at,
        next_check_at=excluded.next_check_at, last_status=excluded.last_status, last_error=NULL`)
        .bind(branch.cnpj, branch.code, result.lastNsu, timestamp, nextCheckAt, result.status));
      statements.push(env.DB.prepare("INSERT INTO received_nfse_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, status, document_count, checked_at, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), branch.code, branch.cnpj, body.requestNsu, result.lastNsu, result.status, kept.length, timestamp,
          historicalIgnored || result.ignored ? `${historicalIgnored} fora do período; ${result.ignored} de outro tomador ignorado(s).` : null));
      for (let start = 0; start < statements.length; start += 100) await env.DB.batch(statements.slice(start, start + 100));
    } catch (error) { throw error; }
    return Response.json({ status: result.status, documents: kept.filter((doc) => doc.kind === "nfse").length,
      events: kept.filter((doc) => doc.kind === "event").length, scanned: result.documents.length,
      lastNsu: result.lastNsu, nextCheckAt });
  } catch (error) {
    console.error("Falha ao registrar distribuição NFS-e:", error instanceof Error ? error.message : "Resposta inválida.");
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 200) : "Resposta inválida." }, { status: 422 });
  }
}

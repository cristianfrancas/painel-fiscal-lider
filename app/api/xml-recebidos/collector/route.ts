import { env } from "cloudflare:workers";
import { parseDistributionResponse } from "@/lib/xml-distribution";
import { getTransferConfig } from "@/lib/transfer-store";

export const dynamic = "force-dynamic";
const zero = "000000000000000";

async function authorized(request: Request): Promise<boolean> {
  const expected = env.XML_COLLECTOR_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", encoder.encode(expected)), crypto.subtle.digest("SHA-256", encoder.encode(supplied))]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  return left.every((byte, index) => byte === right[index]);
}

export async function GET(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  const config = await getTransferConfig();
  if (!config.storageAvailable) return Response.json({ error: "Cadastro de filiais indisponível." }, { status: 503 });
  const rows = await env.DB.prepare("SELECT cnpj, last_nsu AS lastNsu, next_check_at AS nextCheckAt FROM received_xml_cursors").all<{ cnpj: string; lastNsu: string; nextCheckAt: string | null }>();
  const cursors = new Map(rows.results.map((row) => [row.cnpj, row]));
  return Response.json({ branches: config.branches.filter((branch) => branch.active && /^\d{14}$/.test(branch.cnpj)).map((branch) => ({
    branch: branch.code, cnpj: branch.cnpj, lastNsu: cursors.get(branch.cnpj)?.lastNsu ?? zero,
    nextCheckAt: cursors.get(branch.cnpj)?.nextCheckAt ?? null,
  })) }, { headers: { "Cache-Control": "no-store" } });
}

// A consulta agendada e a manual compartilham um único bloqueio por CNPJ.
export async function PUT(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !/^\d{4}$/.test(body.branch)) return new Response(null, { status: 400 });
  const config = await getTransferConfig();
  const branch = config.branches.find((item) => item.active && item.code === body.branch && /^\d{14}$/.test(item.cnpj));
  if (!branch) return new Response(null, { status: 404 });
  const key = `xml_sync_lease:${branch.cnpj}`;
  const now = new Date();
  const lease = `${new Date(now.getTime() + 5 * 60_000).toISOString()}|${crypto.randomUUID()}`;
  const claimed = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE substr(site_state.value, 1, 24) < ?")
    .bind(key, lease, now.toISOString()).run();
  if (!claimed.meta.changes) return Response.json({ error: "Já existe uma consulta desta filial em andamento." }, { status: 409 });
  const cursor = await env.DB.prepare("SELECT last_nsu AS lastNsu, next_check_at AS nextCheckAt FROM received_xml_cursors WHERE cnpj = ?")
    .bind(branch.cnpj).first<{ lastNsu: string; nextCheckAt: string | null }>();
  if (cursor?.nextCheckAt && cursor.nextCheckAt > now.toISOString()) {
    await env.DB.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(key, lease).run();
    return Response.json({ error: "Aguarde o intervalo de consulta da SEFAZ.", nextCheckAt: cursor.nextCheckAt }, { status: 429 });
  }
  const attemptId = crypto.randomUUID();
  const lastNsu = cursor?.lastNsu ?? zero;
  try {
    await env.DB.prepare("INSERT INTO received_xml_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, max_nsu, status_code, document_count, checked_at, message) VALUES (?, ?, ?, ?, NULL, NULL, 'AUDIT_START', 0, ?, ?)")
      .bind(attemptId, branch.code, branch.cnpj, lastNsu, now.toISOString(), JSON.stringify({ stage: "authorized" })).run();
  } catch (error) {
    await env.DB.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(key, lease).run();
    throw error;
  }
  return Response.json({ branch: branch.code, cnpj: branch.cnpj, lastNsu, lease, attemptId });
}

// Registra a resposta antes de tentar processar e salvar os XMLs. Uma resposta
// sem o registro final revela uma falha do próprio conector, sem expor XML ou certificado.
export async function PATCH(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown; lease?: unknown; attemptId?: unknown; stage?: unknown; httpStatus?: unknown; sefazStatus?: unknown; responseNsu?: unknown; maxNsu?: unknown; error?: unknown } | null;
  if (!body || typeof body.branch !== "string" || !/^\d{4}$/.test(body.branch) || typeof body.lease !== "string" || typeof body.attemptId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.attemptId) || !["response", "saved", "error"].includes(String(body.stage))) return new Response(null, { status: 400 });
  if (body.httpStatus !== undefined && (!Number.isInteger(body.httpStatus) || Number(body.httpStatus) < 100 || Number(body.httpStatus) > 599)) return new Response(null, { status: 400 });
  for (const value of [body.responseNsu, body.maxNsu]) if (value !== undefined && (typeof value !== "string" || !/^\d{15}$/.test(value))) return new Response(null, { status: 400 });
  if (body.sefazStatus !== undefined && (typeof body.sefazStatus !== "string" || !/^\d{3}$/.test(body.sefazStatus))) return new Response(null, { status: 400 });
  const attempt = await env.DB.prepare("SELECT cnpj FROM received_xml_sync_runs WHERE id = ? AND branch = ? AND status_code LIKE 'AUDIT_%'").bind(body.attemptId, body.branch).first<{ cnpj: string }>();
  if (!attempt) return new Response(null, { status: 404 });
  const currentLease = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_sync_lease:${attempt.cnpj}`).first<{ value: string }>();
  if (currentLease?.value !== body.lease) return new Response(null, { status: 409 });
  const code = body.stage === "response" ? "AUDIT_REPLY" : body.stage === "saved" ? "AUDIT_SAVED" : "AUDIT_ERROR";
  const message = JSON.stringify({ stage: body.stage, httpStatus: body.httpStatus, sefazStatus: body.sefazStatus, error: typeof body.error === "string" ? body.error.slice(0, 160) : undefined });
  await env.DB.prepare("UPDATE received_xml_sync_runs SET status_code = ?, returned_nsu = COALESCE(?, returned_nsu), max_nsu = COALESCE(?, max_nsu), message = ? WHERE id = ? AND branch = ? AND status_code LIKE 'AUDIT_%'")
    .bind(code, body.responseNsu ?? null, body.maxNsu ?? null, message, body.attemptId, body.branch).run();
  return Response.json({ ok: true });
}

export async function DELETE(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null) as { cnpj?: unknown; lease?: unknown } | null;
  if (typeof body?.cnpj !== "string" || !/^\d{14}$/.test(body.cnpj) || typeof body.lease !== "string" || body.lease.length > 80) return new Response(null, { status: 400 });
  await env.DB.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(`xml_sync_lease:${body.cnpj}`, body.lease).run();
  return Response.json({ ok: true });
}

export async function POST(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > 12_500_000) return new Response(null, { status: 413 });
  try {
    const body = await request.json() as { branch?: unknown; requestNsu?: unknown; soapXml?: unknown };
    if (typeof body.branch !== "string" || typeof body.requestNsu !== "string" || !/^\d{15}$/.test(body.requestNsu) || typeof body.soapXml !== "string" || body.soapXml.length > 12_000_000) return new Response(null, { status: 400 });
    const config = await getTransferConfig();
    const branch = config.branches.find((item) => item.active && item.code === body.branch && /^\d{14}$/.test(item.cnpj));
    if (!config.storageAvailable || !branch) return new Response(null, { status: 400 });
    const existing = await env.DB.prepare("SELECT last_nsu AS lastNsu, max_nsu AS maxNsu, next_check_at AS nextCheckAt FROM received_xml_cursors WHERE cnpj = ?").bind(branch.cnpj).first<{ lastNsu: string; maxNsu: string; nextCheckAt: string | null }>();
    if ((existing?.lastNsu ?? zero) !== body.requestNsu) return Response.json({ error: "Cursor NSU alterado; consulte novamente." }, { status: 409 });
    const now = new Date();
    if (existing?.nextCheckAt && existing.nextCheckAt > now.toISOString()) return Response.json({ error: "Aguarde o intervalo de consulta da SEFAZ." }, { status: 429 });
    const result = await parseDistributionResponse(body.soapXml, branch.cnpj, body.requestNsu);
    if (result.lastNsu < body.requestNsu || result.maxNsu < result.lastNsu || result.documents.some((doc) => doc.nsu <= String(body.requestNsu))) throw new Error("Sequência NSU inválida.");
    const maxNsu = result.statusCode === "656" ? (existing?.maxNsu ?? result.maxNsu) : result.maxNsu;
    const timestamp = now.toISOString();
    const cursorWarning = result.statusCode === "656" && result.reportedNsu && result.reportedNsu > body.requestNsu
      ? `NSU_SEFAZ:${result.reportedNsu}` : null;
    const message = result.statusCode === "656" && result.reportedNsu
      ? `${result.message} NSU solicitado: ${body.requestNsu}; último NSU informado pela SEFAZ: ${result.reportedNsu}. O NSU local foi preservado para não perder documentos.`
      : result.message;
    const nextCheckAt = result.statusCode === "656" || result.statusCode === "137" || result.lastNsu === result.maxNsu
      ? new Date(now.getTime() + 65 * 60_000).toISOString() : null;
    const uploaded: string[] = [];
    try {
      const statements: D1PreparedStatement[] = [];
      for (const doc of result.documents) {
        const invoiceId = `${branch.code}:${doc.accessKey}`;
        const objectKey = `received-xml/${branch.cnpj}/${doc.nsu}.xml`;
        await env.BUCKET.put(objectKey, doc.xml, { httpMetadata: { contentType: "application/xml; charset=utf-8" } });
        uploaded.push(objectKey);
        statements.push(env.DB.prepare(`INSERT INTO received_xml_invoices (id, branch, recipient_cnpj, access_key, supplier_name, supplier_cnpj, invoice_number, issue_date, amount_cents, has_summary, has_full_xml, canceled, first_seen_at, last_seen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET supplier_name=COALESCE(excluded.supplier_name, received_xml_invoices.supplier_name), supplier_cnpj=COALESCE(excluded.supplier_cnpj, received_xml_invoices.supplier_cnpj), invoice_number=COALESCE(excluded.invoice_number, received_xml_invoices.invoice_number), issue_date=COALESCE(excluded.issue_date, received_xml_invoices.issue_date), amount_cents=COALESCE(excluded.amount_cents, received_xml_invoices.amount_cents), has_summary=MAX(received_xml_invoices.has_summary, excluded.has_summary), has_full_xml=MAX(received_xml_invoices.has_full_xml, excluded.has_full_xml), canceled=MAX(received_xml_invoices.canceled, excluded.canceled), last_seen_at=excluded.last_seen_at`)
          .bind(invoiceId, branch.code, branch.cnpj, doc.accessKey, doc.supplierName, doc.supplierCnpj, doc.invoiceNumber, doc.issueDate, doc.amountCents, Number(doc.kind === "summary"), Number(doc.kind === "full"), Number(doc.canceled), timestamp, timestamp));
        statements.push(env.DB.prepare("INSERT INTO received_xml_files (id, invoice_id, branch, recipient_cnpj, nsu, access_key, kind, schema, object_key, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING")
          .bind(`${branch.code}:${doc.nsu}`, invoiceId, branch.code, branch.cnpj, doc.nsu, doc.accessKey, doc.kind, doc.schema, objectKey, timestamp));
      }
      statements.push(env.DB.prepare("INSERT INTO received_xml_cursors (cnpj, branch, last_nsu, max_nsu, last_checked_at, next_check_at, last_status, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(cnpj) DO UPDATE SET last_nsu=excluded.last_nsu, max_nsu=excluded.max_nsu, last_checked_at=excluded.last_checked_at, next_check_at=excluded.next_check_at, last_status=excluded.last_status, last_error=excluded.last_error")
        .bind(branch.cnpj, branch.code, result.lastNsu, maxNsu, timestamp, nextCheckAt, result.statusCode, cursorWarning));
      statements.push(env.DB.prepare("INSERT INTO received_xml_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, max_nsu, status_code, document_count, checked_at, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), branch.code, branch.cnpj, body.requestNsu, result.lastNsu, maxNsu, result.statusCode, result.documents.length, timestamp, message));
      await env.DB.batch(statements);
    } catch (error) {
      await Promise.all(uploaded.map((key) => env.BUCKET!.delete(key).catch(() => undefined)));
      throw error;
    }
    return Response.json({ ok: true, statusCode: result.statusCode, documents: result.documents.length, ignored: result.ignoredCount, lastNsu: result.lastNsu, reportedNsu: result.reportedNsu, message, nextCheckAt });
  } catch (error) {
    console.error("Falha ao registrar distribuição NF-e:", error);
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 200) : "Resposta inválida." }, { status: 422 });
  }
}

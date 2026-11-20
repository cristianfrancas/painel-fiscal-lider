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
      statements.push(env.DB.prepare("INSERT INTO received_xml_cursors (cnpj, branch, last_nsu, max_nsu, last_checked_at, next_check_at, last_status, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(cnpj) DO UPDATE SET last_nsu=excluded.last_nsu, max_nsu=excluded.max_nsu, last_checked_at=excluded.last_checked_at, next_check_at=excluded.next_check_at, last_status=excluded.last_status, last_error=NULL")
        .bind(branch.cnpj, branch.code, result.lastNsu, maxNsu, timestamp, nextCheckAt, result.statusCode));
      statements.push(env.DB.prepare("INSERT INTO received_xml_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, max_nsu, status_code, document_count, checked_at, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), branch.code, branch.cnpj, body.requestNsu, result.lastNsu, maxNsu, result.statusCode, result.documents.length, timestamp, result.message));
      await env.DB.batch(statements);
    } catch (error) {
      await Promise.all(uploaded.map((key) => env.BUCKET!.delete(key).catch(() => undefined)));
      throw error;
    }
    return Response.json({ ok: true, statusCode: result.statusCode, documents: result.documents.length, ignored: result.ignoredCount, lastNsu: result.lastNsu, nextCheckAt });
  } catch (error) {
    console.error("Falha ao registrar distribuição NF-e:", error);
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 200) : "Resposta inválida." }, { status: 422 });
  }
}

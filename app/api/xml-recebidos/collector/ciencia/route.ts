import { env } from "cloudflare:workers";
import { getTransferConfig } from "@/lib/transfer-store";
import { CienciaError, registerCiencia } from "@/lib/xml-ciencia";

export const dynamic = "force-dynamic";

async function authorized(request: Request): Promise<boolean> {
  const expected = env.XML_COLLECTOR_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", encoder.encode(expected)), crypto.subtle.digest("SHA-256", encoder.encode(supplied))]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  return left.every((byte, index) => byte === right[index]);
}

export async function POST(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  if (!env.DB || !env.XML_WORKER_URL) return Response.json({ error: "Ciência automática indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !/^\d{4}$/.test(body.branch)) return new Response(null, { status: 400 });
  const config = await getTransferConfig();
  const branch = config.branches.find((item) => item.active && item.code === body.branch && /^\d{14}$/.test(item.cnpj));
  if (!branch) return new Response(null, { status: 404 });

  const candidateSql = `SELECT id FROM received_xml_invoices AS i
    WHERE i.branch = ? AND i.recipient_cnpj = ? AND i.has_summary = 1 AND i.has_full_xml = 0 AND i.canceled = 0
      AND (i.issue_date IS NULL OR i.issue_date >= date('now', '-10 days'))
      AND substr(i.access_key, 7, 14) <> i.recipient_cnpj
      AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia:' || i.id)
      AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_nao_realizada:' || i.id)
      AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia_retry:' || i.id AND s.value > ?)
    ORDER BY i.first_seen_at, i.id LIMIT ?`;
  const now = new Date().toISOString();
  const candidates = await env.DB.prepare(candidateSql).bind(branch.code, branch.cnpj, now, 20).all<{ id: string }>();
  if (!candidates.results.length) return Response.json({ processed: 0, accepted: 0, rejected: 0, hasMore: false }, { headers: { "Cache-Control": "no-store" } });
  try {
    const results = await registerCiencia(candidates.results.map((item) => item.id));
    const accepted = results.filter((item) => item.status === "135" && item.protocol).length;
    const rejected = results.filter((item) => item.status !== "135" || !item.protocol);
    const rejectionSummary = [...new Map(rejected.map((item) => [item.status, item.message])).entries()]
      .map(([status, message]) => `${status}: ${message.slice(0, 100)}`).join("; ").slice(0, 500);
    const retryAfter = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    for (const item of rejected) {
      await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(`xml_ciencia_retry:${item.id}`, retryAfter).run();
    }
    await env.DB.prepare("INSERT INTO received_xml_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, max_nsu, status_code, document_count, checked_at, message) VALUES (?, ?, ?, ?, NULL, NULL, 'CIENCIA', ?, ?, ?)")
      .bind(crypto.randomUUID(), branch.code, branch.cnpj, "000000000000000", accepted, new Date().toISOString(), `${accepted} registrada(s); ${rejected.length} não confirmada(s) pela SEFAZ.${rejectionSummary ? ` Motivo: ${rejectionSummary}` : ""}`).run();
    const more = await env.DB.prepare(candidateSql).bind(branch.code, branch.cnpj, new Date().toISOString(), 1).first<{ id: string }>();
    return Response.json({ processed: results.length, accepted, rejected: rejected.length, hasMore: Boolean(more) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(`Falha na Ciência automática ${branch.code}:`, error);
    return Response.json({ error: error instanceof CienciaError ? error.message : "Não foi possível registrar a Ciência automática." }, { status: error instanceof CienciaError ? error.status : 502 });
  }
}

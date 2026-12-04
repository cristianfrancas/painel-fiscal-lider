import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getTransferConfig } from "@/lib/transfer-store";
import { CienciaError, registerCiencia } from "@/lib/xml-ciencia";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store", "Content-Type": "text/html; charset=utf-8" };

export async function GET(): Promise<Response> {
  if (!(await getXmlActor())?.owner) return new Response(null, { status: 403 });
  if (!env.DB) return new Response(null, { status: 503 });
  const config = await getTransferConfig();
  const options = config.branches.filter((branch) => branch.active && /^\d{14}$/.test(branch.cnpj))
    .map((branch) => `<option value="${branch.code}">${branch.code}</option>`).join("");
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Diagnóstico da Ciência</title><body><h1>Diagnóstico da Ciência automática</h1><p>O teste registra a Ciência de uma única NF-e apta na SEFAZ. Notas já tentadas nas últimas 24 horas ficam de fora.</p><form method="post"><label>Filial <select name="branch">${options}</select></label><label>Ordem <select name="order"><option value="newest">Mais recente</option><option value="oldest">Mais antiga</option></select></label><button type="submit">Testar uma NF-e</button></form></body></html>`, { headers });
}

export async function POST(request: Request): Promise<Response> {
  if (!(await getXmlActor())?.owner) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  const form = await request.formData().catch(() => null);
  const code = form?.get("branch");
  const order = form?.get("order");
  if (typeof code !== "string" || !/^\d{4}$/.test(code)) return Response.json({ error: "Filial inválida." }, { status: 400 });
  if (order !== "newest" && order !== "oldest") return Response.json({ error: "Ordem inválida." }, { status: 400 });
  const config = await getTransferConfig();
  const branch = config.branches.find((item) => item.active && item.code === code && /^\d{14}$/.test(item.cnpj));
  if (!branch) return Response.json({ error: "Filial indisponível." }, { status: 404 });
  const candidate = await env.DB.prepare(`SELECT i.id FROM received_xml_invoices AS i
    WHERE i.branch = ? AND i.recipient_cnpj = ? AND i.has_summary = 1 AND i.has_full_xml = 0 AND i.canceled = 0
      AND (i.issue_date IS NULL OR i.issue_date >= date('now', '-10 days'))
      AND substr(i.access_key, 7, 14) <> i.recipient_cnpj
      AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia:' || i.id)
      AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_nao_realizada:' || i.id)
      AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia_retry:' || i.id AND s.value > ?)
    ORDER BY i.first_seen_at ${order === "oldest" ? "ASC" : "DESC"}, i.id ${order === "oldest" ? "ASC" : "DESC"} LIMIT 1`).bind(code, branch.cnpj, new Date().toISOString()).first<{ id: string }>();
  if (!candidate) return Response.json({ branch: code, eligible: 0 }, { headers: { "Cache-Control": "no-store" } });
  try {
    const [result] = await registerCiencia([candidate.id]);
    const accepted = result.status === "135" && Boolean(result.protocol);
    if (!accepted) {
      const retryAfter = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
      await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(`xml_ciencia_retry:${candidate.id}`, retryAfter).run();
    }
    await env.DB.prepare("INSERT INTO received_xml_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, max_nsu, status_code, document_count, checked_at, message) VALUES (?, ?, ?, ?, NULL, NULL, 'CIENCIA_TESTE', ?, ?, ?)")
      .bind(crypto.randomUUID(), code, branch.cnpj, "000000000000000", accepted ? 1 : 0, new Date().toISOString(), `${result.status}: ${result.message.slice(0, 180)}`).run();
    return Response.json({ branch: code, order, eligible: 1, accepted, status: result.status, reason: result.message, hasProtocol: Boolean(result.protocol) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ branch: code, error: error instanceof CienciaError ? error.message : "Falha ao consultar a SEFAZ." }, { status: error instanceof CienciaError ? error.status : 502 });
  }
}

import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getTransferConfig } from "@/lib/transfer-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Ação permitida apenas ao administrador." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown; sefazNsu?: unknown } | null;
  if (typeof body?.branch !== "string" || !/^\d{4}$/.test(body.branch) || typeof body.sefazNsu !== "string" || !/^\d{15}$/.test(body.sefazNsu)) return Response.json({ error: "Dados inválidos." }, { status: 400 });
  const config = await getTransferConfig();
  const branch = config.branches.find((item) => item.active && item.code === body.branch && /^\d{14}$/.test(item.cnpj));
  if (!branch) return Response.json({ error: "Filial indisponível." }, { status: 404 });
  const [cursor, lease] = await Promise.all([
    env.DB.prepare("SELECT last_nsu AS lastNsu, max_nsu AS maxNsu, last_status AS lastStatus, last_error AS lastError FROM received_xml_cursors WHERE cnpj = ?").bind(branch.cnpj).first<{ lastNsu: string; maxNsu: string; lastStatus: string; lastError: string | null }>(),
    env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_sync_lease:${branch.cnpj}`).first<{ value: string }>(),
  ]);
  if (lease && lease.value.slice(0, 24) > new Date().toISOString()) return Response.json({ error: "Aguarde a consulta em andamento." }, { status: 409 });
  if (!cursor || cursor.lastStatus !== "656" || cursor.lastError !== `NSU_SEFAZ:${body.sefazNsu}` || body.sefazNsu <= cursor.lastNsu) return Response.json({ error: "O NSU informado pela SEFAZ mudou. Atualize a tela." }, { status: 409 });
  const changed = await env.DB.prepare("UPDATE received_xml_cursors SET last_nsu = ?, max_nsu = ?, last_error = NULL WHERE cnpj = ? AND last_nsu = ? AND last_error = ?")
    .bind(body.sefazNsu, body.sefazNsu > cursor.maxNsu ? body.sefazNsu : cursor.maxNsu, branch.cnpj, cursor.lastNsu, cursor.lastError).run();
  if (!changed.meta.changes) return Response.json({ error: "O cursor foi alterado. Atualize a tela." }, { status: 409 });
  const message = `Retomada autorizada pelo administrador. Intervalo de NSU não coletado neste painel: após ${cursor.lastNsu} até ${body.sefazNsu}. XMLs desse intervalo podem faltar na base.`;
  await env.DB.prepare("INSERT INTO received_xml_sync_runs (id, branch, cnpj, request_nsu, returned_nsu, max_nsu, status_code, document_count, checked_at, message) VALUES (?, ?, ?, ?, ?, ?, 'RETOMADA', 0, ?, ?)")
    .bind(crypto.randomUUID(), branch.code, branch.cnpj, cursor.lastNsu, body.sefazNsu, body.sefazNsu > cursor.maxNsu ? body.sefazNsu : cursor.maxNsu, new Date().toISOString(), message).run();
  return Response.json({ ok: true, nextNsu: body.sefazNsu, message }, { headers: { "Cache-Control": "no-store" } });
}

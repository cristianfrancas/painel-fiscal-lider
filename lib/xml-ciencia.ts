import { env } from "cloudflare:workers";

type Invoice = { id: string; branch: string; cnpj: string; accessKey: string; hasFullXml: number; canceled: number };
type ManifestResult = { accessKey: string; status: string; protocol: string | null; message: string };
export type CienciaResult = { id: string; status: string; protocol: string | null; message: string };

export class CienciaError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function registerCiencia(ids: string[]): Promise<CienciaResult[]> {
  if (!env.DB || !env.XML_WORKER_URL || !env.XML_COLLECTOR_TOKEN) throw new CienciaError("Serviço de Ciência ainda não configurado.", 503);
  if (ids.length < 1 || ids.length > 20 || ids.some((id) => !/^\d{4}:\d{44}$/.test(id)) || new Set(ids).size !== ids.length) throw new CienciaError("Selecione até 20 notas distintas.", 400);
  const placeholders = ids.map(() => "?").join(",");
  const rows = await env.DB.prepare(`SELECT id, branch, recipient_cnpj AS cnpj, access_key AS accessKey, has_full_xml AS hasFullXml, canceled FROM received_xml_invoices WHERE id IN (${placeholders})`).bind(...ids).all<Invoice>();
  if (rows.results.length !== ids.length || rows.results.some((row) => !/^21615084\d{6}$/.test(row.cnpj) || row.hasFullXml || row.canceled || row.accessKey.slice(6, 20) === row.cnpj)) throw new CienciaError("A seleção inclui nota cancelada, já completa ou que não pertence à filial destinatária.", 409);
  const ordered = ids.map((id) => rows.results.find((row) => row.id === id)!);
  const state = await env.DB.prepare(`SELECT key FROM site_state WHERE key IN (${ids.map(() => "?, ?").join(",")})`)
    .bind(...ids.flatMap((id) => [`xml_ciencia:${id}`, `xml_nao_realizada:${id}`])).all<{ key: string }>();
  if (state.results.length) throw new CienciaError("Uma nota selecionada já teve Ciência ou manifestação final registrada. Atualize a tela.", 409);
  const now = new Date().toISOString();
  const locks: { key: string; value: string }[] = [];
  try {
    for (const row of ordered) {
      const key = `xml_manifest_lock:${row.id}`;
      const value = `${new Date(Date.now() + 120_000).toISOString()}|${crypto.randomUUID()}`;
      const claimed = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE substr(site_state.value, 1, 24) < ?").bind(key, value, now).run();
      if (!claimed.meta.changes) throw new CienciaError("Já existe uma solicitação de Ciência em andamento para uma nota selecionada.", 409);
      locks.push({ key, value });
    }
    const finalState = await env.DB.prepare(`SELECT key FROM site_state WHERE key IN (${ids.map(() => "?, ?").join(",")})`)
      .bind(...ids.flatMap((id) => [`xml_ciencia:${id}`, `xml_nao_realizada:${id}`])).all<{ key: string }>();
    if (finalState.results.length) throw new CienciaError("Uma nota selecionada já teve Ciência ou manifestação final registrada. Atualize a tela.", 409);
    const url = new URL("/manifest", env.XML_WORKER_URL);
    if (url.protocol !== "https:") throw new CienciaError("Conector de Ciência sem HTTPS.", 503);
    const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${env.XML_COLLECTOR_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ documents: ordered.map(({ accessKey, cnpj }) => ({ accessKey, cnpj })) }), cache: "no-store" });
    const payload = await response.json().catch(() => null) as { error?: string; results?: ManifestResult[] } | null;
    if (!response.ok) throw new CienciaError(payload?.error ?? `SEFAZ não respondeu à Ciência (HTTP ${response.status}).`, 502);
    if (!Array.isArray(payload?.results) || payload.results.length !== ordered.length) throw new CienciaError("Resposta da SEFAZ incompleta; verifique antes de reenviar.", 502);
    const timestamp = new Date().toISOString();
    const saved: CienciaResult[] = [];
    for (const row of ordered) {
      const result = payload.results.find((item) => item.accessKey === row.accessKey);
      if (!result || !/^\d{3}$/.test(result.status)) throw new CienciaError("Resposta da SEFAZ inconsistente; verifique antes de reenviar.", 502);
      if (result.status === "135" && result.protocol) {
        await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(`xml_ciencia:${row.id}`, JSON.stringify({ protocol: result.protocol, at: timestamp })).run();
      }
      saved.push({ id: row.id, status: result.status, protocol: result.protocol, message: result.message });
    }
    return saved;
  } finally {
    await Promise.all(locks.map(({ key, value }) => env.DB!.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(key, value).run().catch(() => undefined)));
  }
}

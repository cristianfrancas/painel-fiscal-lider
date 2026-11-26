import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";

export const dynamic = "force-dynamic";

type Invoice = { id: string; branch: string; cnpj: string; accessKey: string; hasFullXml: number; canceled: number };
type ManifestResult = { accessKey: string; status: string; protocol: string | null; message: string };

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Somente o administrador pode registrar Ciência da Operação." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  if (!env.DB || !env.XML_WORKER_URL || !env.XML_COLLECTOR_TOKEN) return Response.json({ error: "Serviço de Ciência ainda não configurado." }, { status: 503 });
  const body = await request.json().catch(() => null) as { ids?: unknown } | null;
  if (!Array.isArray(body?.ids) || body.ids.length < 1 || body.ids.length > 20 || body.ids.some((id) => typeof id !== "string" || !/^\d{4}:\d{44}$/.test(id)) || new Set(body.ids).size !== body.ids.length) return Response.json({ error: "Selecione até 20 notas distintas." }, { status: 400 });
  const ids = body.ids as string[];
  const placeholders = ids.map(() => "?").join(",");
  const rows = await env.DB.prepare(`SELECT id, branch, recipient_cnpj AS cnpj, access_key AS accessKey, has_full_xml AS hasFullXml, canceled FROM received_xml_invoices WHERE id IN (${placeholders})`).bind(...ids).all<Invoice>();
  if (rows.results.length !== ids.length || rows.results.some((row) => !/^21615084\d{6}$/.test(row.cnpj) || row.hasFullXml || row.canceled || row.accessKey.slice(6, 20) === row.cnpj)) return Response.json({ error: "A seleção inclui nota cancelada, já completa ou que não pertence à filial destinatária." }, { status: 409 });
  const ordered = ids.map((id) => rows.results.find((row) => row.id === id)!);
  const state = await env.DB.prepare(`SELECT key FROM site_state WHERE key IN (${placeholders})`).bind(...ids.map((id) => `xml_ciencia:${id}`)).all<{ key: string }>();
  if (state.results.length) return Response.json({ error: "Uma nota selecionada já teve Ciência registrada. Atualize a tela." }, { status: 409 });
  const now = new Date().toISOString();
  const locks: string[] = [];
  try {
    for (const row of ordered) {
      const key = `xml_ciencia_lock:${row.id}`;
      const value = `${new Date(Date.now() + 120_000).toISOString()}|${crypto.randomUUID()}`;
      const claimed = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE substr(site_state.value, 1, 24) < ?").bind(key, value, now).run();
      if (!claimed.meta.changes) return Response.json({ error: "Já existe uma solicitação de Ciência em andamento para uma nota selecionada." }, { status: 409 });
      locks.push(key);
    }
    const url = new URL("/manifest", env.XML_WORKER_URL);
    if (url.protocol !== "https:") return Response.json({ error: "Conector de Ciência sem HTTPS." }, { status: 503 });
    const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${env.XML_COLLECTOR_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ documents: ordered.map(({ accessKey, cnpj }) => ({ accessKey, cnpj })) }), cache: "no-store" });
    const payload = await response.json().catch(() => null) as { error?: string; results?: ManifestResult[] } | null;
    if (!response.ok) return Response.json({ error: payload?.error ?? `SEFAZ não respondeu à Ciência (HTTP ${response.status}).` }, { status: 502 });
    if (!Array.isArray(payload?.results) || payload.results.length !== ordered.length) return Response.json({ error: "Resposta da SEFAZ incompleta; verifique antes de reenviar." }, { status: 502 });
    const timestamp = new Date().toISOString();
    const saved: { id: string; status: string; protocol: string | null; message: string }[] = [];
    for (const row of ordered) {
      const result = payload.results.find((item) => item.accessKey === row.accessKey);
      if (!result || !/^\d{3}$/.test(result.status)) return Response.json({ error: "Resposta da SEFAZ inconsistente; verifique antes de reenviar." }, { status: 502 });
      if (result.status === "135" && result.protocol) {
        await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(`xml_ciencia:${row.id}`, JSON.stringify({ protocol: result.protocol, at: timestamp })).run();
      }
      saved.push({ id: row.id, status: result.status, protocol: result.protocol, message: result.message });
    }
    return Response.json({ results: saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao manifestar NF-e:", error);
    return Response.json({ error: "Não foi possível confirmar a Ciência na SEFAZ. Verifique o resultado antes de repetir." }, { status: 502 });
  } finally {
    await Promise.all(locks.map((key) => env.DB!.prepare("DELETE FROM site_state WHERE key = ?").bind(key).run().catch(() => undefined)));
  }
}

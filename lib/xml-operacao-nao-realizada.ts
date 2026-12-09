import { env } from "cloudflare:workers";
import { getTransferConfig } from "@/lib/transfer-store";

type Invoice = { id: string; branch: string; cnpj: string; accessKey: string; canceled: number; hasSummary: number; hasFullXml: number };
type ManifestResult = { accessKey: string; status: string; protocol: string | null; message: string };

export class NonRealizedError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function validateNonRealizedReason(value: unknown): string {
  if (typeof value !== "string") throw new NonRealizedError("Informe o motivo da operação não realizada.", 400);
  const reason = value.trim();
  if (Array.from(reason).length < 15 || Array.from(reason).length > 255 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(reason))
    throw new NonRealizedError("O motivo deve ter de 15 a 255 caracteres válidos.", 400);
  return reason;
}

export async function registerNonRealized(id: string, suppliedReason: unknown, registeredBy?: string): Promise<{ protocol: string; at: string }> {
  if (!env.DB || !env.XML_WORKER_URL || !env.XML_COLLECTOR_TOKEN) throw new NonRealizedError("Serviço de manifestação ainda não configurado.", 503);
  if (!/^\d{4}:\d{44}$/.test(id)) throw new NonRealizedError("NF-e inválida.", 400);
  const justification = validateNonRealizedReason(suppliedReason);
  const row = await env.DB.prepare(`SELECT id, branch, recipient_cnpj AS cnpj, access_key AS accessKey,
    canceled, has_summary AS hasSummary, has_full_xml AS hasFullXml FROM received_xml_invoices WHERE id = ?`)
    .bind(id).first<Invoice>();
  const config = await getTransferConfig();
  if (!row || !config.branches.some((branch) => branch.active && branch.code === row.branch && branch.cnpj === row.cnpj)
    || !/^21615084\d{6}$/.test(row.cnpj) || row.id !== `${row.branch}:${row.accessKey}`
    || row.accessKey.slice(6, 20) === row.cnpj || row.accessKey.slice(20, 22) !== "55"
    || row.canceled || (!row.hasSummary && !row.hasFullXml))
    throw new NonRealizedError("Esta NF-e não está apta para registrar Operação não Realizada.", 409);
  const stateKey = `xml_nao_realizada:${id}`;
  const existing = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(stateKey).first<{ value: string }>();
  if (existing) throw new NonRealizedError("A Operação não Realizada já foi registrada nesta NF-e. Atualize a tela.", 409);
  const lockKey = `xml_manifest_lock:${id}`;
  const now = new Date().toISOString();
  const lockValue = `${new Date(Date.now() + 120_000).toISOString()}|${crypto.randomUUID()}`;
  const claimed = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE substr(site_state.value, 1, 24) < ?")
    .bind(lockKey, lockValue, now).run();
  if (!claimed.meta.changes) throw new NonRealizedError("Já existe uma manifestação em andamento para esta NF-e.", 409);
  try {
    const afterLock = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(stateKey).first<{ value: string }>();
    if (afterLock) throw new NonRealizedError("A Operação não Realizada já foi registrada nesta NF-e.", 409);
    const [purchase, bookkeeping] = await Promise.all([
      env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_purchase:${id}`).first<{ value: string }>(),
      env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_sf1:${id}`).first<{ value: string }>(),
    ]);
    if (purchase) throw new NonRealizedError("Esta NF-e já está aguardando escrituração. Resolva o vínculo antes de registrar a manifestação.", 409);
    if (bookkeeping?.value) {
      try { if ((JSON.parse(bookkeeping.value) as { status?: string }).status === "booked")
        throw new NonRealizedError("Esta NF-e já foi escriturada e não pode ser recusada nesta Central.", 409); }
      catch (error) { if (error instanceof NonRealizedError) throw error; }
    }
    const url = new URL("/manifest/non-realized", env.XML_WORKER_URL);
    if (url.protocol !== "https:") throw new NonRealizedError("Conector de manifestação sem HTTPS.", 503);
    const response = await fetch(url, { method: "POST", headers: {
      Authorization: `Bearer ${env.XML_COLLECTOR_TOKEN}`, "Content-Type": "application/json",
    }, body: JSON.stringify({ accessKey: row.accessKey, cnpj: row.cnpj, justification }), cache: "no-store" });
    const payload = await response.json().catch(() => null) as { error?: string; result?: ManifestResult } | null;
    if (!response.ok) throw new NonRealizedError(payload?.error ?? `SEFAZ não respondeu à manifestação (HTTP ${response.status}).`, 502);
    const result = payload?.result;
    if (!result || result.accessKey !== row.accessKey || !/^\d{3}$/.test(result.status))
      throw new NonRealizedError("Resposta da SEFAZ inconsistente; verifique antes de reenviar.", 502);
    if (result.status !== "135" || !result.protocol)
      throw new NonRealizedError(`SEFAZ não registrou a Operação não Realizada (${result.status}): ${result.message || "sem detalhes"}.`, 409);
    const at = new Date().toISOString();
    await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(stateKey, JSON.stringify({ protocol: result.protocol, at, justification, registeredBy: registeredBy ?? null })).run();
    return { protocol: result.protocol, at };
  } finally {
    await env.DB.prepare("DELETE FROM site_state WHERE key = ? AND value = ?").bind(lockKey, lockValue).run().catch(() => undefined);
  }
}

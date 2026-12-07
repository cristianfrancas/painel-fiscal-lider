import { env } from "cloudflare:workers";
import { getTransfersActor } from "@/lib/fiscal-access";
import { getTransferData } from "@/lib/transfer-store";
import { canFetchTransferDanfe, reconcileTransfers } from "@/lib/transfers";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { loadIssuedXml } from "@/lib/issued-nfe-service";
import { IssuedXmlValidationError } from "@/lib/issued-nfe-api";
import { issuedDanfe } from "@/lib/nfe-danfe";
import { validNfeKey } from "@/lib/transfers";

export const dynamic = "force-dynamic";

const baseUrl = "https://api.meudanfe.com.br/v2";
type LookupState = { status: "checking" | "waiting" | "ready" | "error"; checkedAt: number; message?: string };
type StoredState = { payload: string; updatedAt: string };

function json(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function providerError(status: number): Error {
  if (status === 401 || status === 403) return new Error("A credencial do Meu Danfe precisa ser atualizada pelo administrador.");
  if (status === 402) return new Error("A conta Meu Danfe está sem créditos para buscar esta NF-e.");
  if (status === 400) return new Error("O Meu Danfe não aceitou a chave desta NF-e.");
  return new Error("O Meu Danfe está indisponível no momento. Tente novamente mais tarde.");
}

async function providerRequest(method: "GET" | "PUT", path: string, apiKey: string): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method, headers: { "Api-Key": apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(8000), redirect: "manual",
  });
}

function pdfResponse(bytes: Uint8Array, key: string): Response {
  return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="DANFE_${key}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

async function downloadFromProvider(key: string, apiKey: string): Promise<Response | null> {
  const result = await providerRequest("GET", `/fd/get/da/${key}`, apiKey);
  if (result.status === 404) return null;
  if (!result.ok) throw providerError(result.status);
  const data = await result.json() as { data?: unknown; format?: unknown };
  if (data.format !== "BASE64" || typeof data.data !== "string" || data.data.length > 28_000_000) throw new Error("O PDF retornado pelo Meu Danfe é inválido ou excede o tamanho permitido.");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(data.data), (character) => character.charCodeAt(0)); }
  catch { throw new Error("O PDF retornado pelo Meu Danfe não pôde ser lido."); }
  if (bytes.length < 5 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("O Meu Danfe não retornou um PDF válido.");
  await env.BUCKET!.put(`transfer-danfe/${key}.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } });
  return pdfResponse(bytes, key);
}

async function readState(key: string): Promise<StoredState | null> {
  return env.DB!.prepare("SELECT payload, updated_at AS updatedAt FROM transfer_settings WHERE key = ?")
    .bind(`danfe:${key}`).first<StoredState>();
}

async function claim(key: string, previous: StoredState | null, checkedAt: number): Promise<string | null> {
  const token = crypto.randomUUID();
  const payload = JSON.stringify({ status: "checking", checkedAt } satisfies LookupState);
  const result = previous
    ? await env.DB!.prepare("UPDATE transfer_settings SET payload = ?, updated_at = ? WHERE key = ? AND updated_at = ?")
      .bind(payload, token, `danfe:${key}`, previous.updatedAt).run()
    : await env.DB!.prepare("INSERT INTO transfer_settings (key, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING")
      .bind(`danfe:${key}`, payload, token).run();
  return result.meta.changes === 1 ? token : null;
}

async function finish(key: string, token: string, state: LookupState): Promise<void> {
  await env.DB!.prepare("UPDATE transfer_settings SET payload = ?, updated_at = ? WHERE key = ? AND updated_at = ?")
    .bind(JSON.stringify(state), crypto.randomUUID(), `danfe:${key}`, token).run();
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getTransfersActor();
  if (!actor || actor.mustChangePassword) return json("Acesso a Transferências não autorizado.", 403);
  if (request.headers.get("origin") !== new URL(request.url).origin) return json("Origem não permitida.", 403);
  if (!env.DB || !env.BUCKET) return json("Armazenamento do DANFE indisponível.", 503);
  try {
    const body = await request.json() as { id?: unknown };
    if (typeof body.id !== "string" || body.id.length > 180) return json("Transferência inválida.", 400);
    const data = await getTransferData();
    if (!data.storageAvailable) return json("Base de transferências indisponível.", 503);
    const transfer = reconcileTransfers(data.documents, data.branches, data.canceledKeys, data.canceledDocuments, todayInBrazil())
      .find((item) => item.id === body.id);
    if (!transfer || (actor.portalAccess.branchCodes !== null && !actor.portalAccess.branchCodes.includes(transfer.origin))) return json("Transferência não encontrada. Atualize a página e tente novamente.", 404);
    if (transfer.status === "Concluída") return json("O DANFE de uma transferência concluída não pode ser consultado.", 403);
    if (!canFetchTransferDanfe(transfer)) return json("Esta transferência não possui número e série de NF-e válidos para consulta.", 400);

    let issued: Awaited<ReturnType<typeof loadIssuedXml>> = null;
    try {
      issued = await loadIssuedXml(transfer.origin, transfer.documento, transfer.serie,
        validNfeKey(transfer.chaveNfe) ? transfer.chaveNfe : undefined);
    } catch (error) {
      if (error instanceof IssuedXmlValidationError) return json(error.message, 409);
      console.error("XML de transferência indisponível no Protheus:", error instanceof Error ? error.message : error);
    }
    if (issued) {
      try { return pdfResponse(await issuedDanfe(issued.xml, issued.accessKey), issued.accessKey); }
      catch (error) { return json(error instanceof Error ? error.message : "Não foi possível gerar o DANFE do XML.", 502); }
    }

    const key = transfer.chaveNfe;
    if (!validNfeKey(key)) return json("XML não encontrado no Protheus e a SFT não possui chave válida para a busca alternativa.", 404);
    const apiKey = env.MEUDANFE_API_KEY?.trim();
    if (!apiKey) return json("XML não encontrado no Protheus e busca alternativa não configurada.", 503);
    const cached = await env.BUCKET.get(`transfer-danfe/${key}.pdf`);
    if (cached) return new Response(cached.body, { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="DANFE_${key}.pdf"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });

    const previous = await readState(key);
    const state = previous ? JSON.parse(previous.payload) as LookupState : null;
    const now = Date.now();
    if (state?.status === "checking" && now - state.checkedAt < 10_000 ||
        state?.status === "waiting" && now - state.checkedAt < 2_000) {
      return Response.json({ status: "waiting", retryAfterMs: 2500 }, { status: 202, headers: { "Cache-Control": "no-store" } });
    }
    if (state?.status === "error" && now - state.checkedAt < 60_000) return json(state.message ?? "A busca não foi concluída. Tente novamente em um minuto.", 502);
    const token = await claim(key, previous, now);
    if (!token) return Response.json({ status: "waiting", retryAfterMs: 2500 }, { status: 202, headers: { "Cache-Control": "no-store" } });

    try {
      if (!state || state.status === "ready" || state.status === "error") {
        const available = await downloadFromProvider(key, apiKey);
        if (available) { await finish(key, token, { status: "ready", checkedAt: Date.now() }); return available; }
      }
      const result = await providerRequest("PUT", `/fd/add/${key}`, apiKey);
      if (!result.ok) throw providerError(result.status);
      const status = (await result.json() as { status?: unknown }).status;
      if (status === "OK") {
        const pdf = await downloadFromProvider(key, apiKey);
        if (!pdf) throw new Error("A NF-e foi localizada, mas o PDF ainda não está disponível. Tente novamente mais tarde.");
        await finish(key, token, { status: "ready", checkedAt: Date.now() });
        return pdf;
      }
      if (status === "WAITING" || status === "SEARCHING") {
        await finish(key, token, { status: "waiting", checkedAt: Date.now() });
        return Response.json({ status: "waiting", retryAfterMs: 2500 }, { status: 202, headers: { "Cache-Control": "no-store" } });
      }
      if (status === "NOT_FOUND") throw new Error("NF-e não localizada pelo Meu Danfe para esta chave.");
      throw new Error("O Meu Danfe não conseguiu consultar esta NF-e. Tente novamente mais tarde.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível consultar o Meu Danfe.";
      await finish(key, token, { status: "error", checkedAt: Date.now(), message });
      return json(message, 502);
    }
  } catch (error) {
    console.error("Falha na consulta do DANFE:", error instanceof Error ? error.name : "unknown");
    return json("Não foi possível consultar o DANFE. Tente novamente mais tarde.", 500);
  }
}

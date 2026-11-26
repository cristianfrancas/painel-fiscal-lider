import { env } from "cloudflare:workers";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { syncCrmModalityBranch } from "@/lib/crm-modalities-api";

export const dynamic = "force-dynamic";

async function authorized(request: Request): Promise<boolean> {
  const expected = env.XML_COLLECTOR_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([expected, supplied].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value))));
  return new Uint8Array(left).every((byte, index) => byte === new Uint8Array(right)[index]);
}

function monthFor(period: "current" | "previous"): string {
  const today = todayInBrazil();
  if (period === "current") return today.slice(0, 7).replace("-", "");
  const [year, month] = today.slice(0, 7).split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return `${previous.getUTCFullYear()}${String(previous.getUTCMonth() + 1).padStart(2, "0")}`;
}

function brazilDay(value: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export async function POST(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null) as { branch?: unknown; period?: unknown } | null;
  if (!body || typeof body.branch !== "string" || !fiscalBookBranches.some((branch) => branch === body.branch) ||
    (body.period !== "current" && body.period !== "previous")) return new Response(null, { status: 400 });
  const month = monthFor(body.period);
  if (month < "202611") return Response.json({ skipped: true, reason: "Período anterior ao início de Modalidades." });
  const today = todayInBrazil();
  const stored = await env.DB.prepare("SELECT payload, updated_at AS updatedAt FROM crm_modality_months WHERE month = ? AND branch = ? LIMIT 1")
    .bind(month, body.branch).first<{ payload: string; updatedAt: string }>();
  const storedPayload = stored?.payload ? JSON.parse(stored.payload) as { version?: number; icmsReady?: boolean; futureBasis?: string } : null;
  if (stored?.updatedAt && brazilDay(stored.updatedAt) === today && storedPayload?.version === 5 &&
    storedPayload.icmsReady === true && storedPayload.futureBasis === "cfop") {
    return Response.json({ branch: body.branch, month, skipped: true, updatedAt: stored.updatedAt });
  }
  const statusKey = `crm_modalities_daily:${month}:${body.branch}`;
  try {
    const result = await syncCrmModalityBranch(month, body.branch);
    await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(statusKey, JSON.stringify({ status: "success", at: result.updatedAt, invoices: result.invoices })).run();
    return Response.json({ ...result, skipped: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 250) : "Falha na atualização diária.";
    await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(statusKey, JSON.stringify({ status: "error", at: new Date().toISOString(), message })).run();
    console.error(`Modalidades: atualização automática ${month}/${body.branch}:`, error);
    return Response.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

import { env } from "cloudflare:workers";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { syncMonitorBranch } from "@/lib/nfe-monitor";

export const dynamic = "force-dynamic";

async function authorized(request: Request): Promise<boolean> {
  const expected = env.XML_COLLECTOR_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([expected, supplied].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value))));
  return new Uint8Array(left).every((byte, index) => byte === new Uint8Array(right)[index]);
}

export async function POST(request: Request): Promise<Response> {
  if (!await authorized(request)) return new Response(null, { status: 401 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  const branch = body?.branch;
  if (typeof branch !== "string" || !fiscalBookBranches.some((code) => code === branch)) {
    return Response.json({ error: "Filial inválida." }, { status: 400 });
  }
  const date = todayInBrazil();
  try {
    const result = await syncMonitorBranch(branch, date);
    return Response.json({ branch, date, checkedAt: result.checkedAt, total: result.total, green: result.green, blue: result.blue },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(`Monitor ${date}/${branch}:`, error instanceof Error ? error.message : error);
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 250) : "Falha na consulta do Monitor." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

import { env } from "cloudflare:workers";
import { refreshNfseBookkeeping } from "@/lib/nfse-bookkeeping";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";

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
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !fiscalBookBranches.some((branch) => branch === body.branch)) return new Response(null, { status: 400 });
  try {
    const result = await refreshNfseBookkeeping(body.branch);
    return Response.json(result, { status: result.errors.length && !result.months.length ? 502 : 200,
      headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(`Conferência automática NFS-e/SF1 ${body.branch}:`, error);
    return Response.json({ error: error instanceof Error ? error.message : "Falha na conferência com a SF1." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

import { env } from "cloudflare:workers";
import { refreshXmlFlow } from "@/lib/xml-flow-refresh";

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
  try {
    const result = await refreshXmlFlow();
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha na conferência rápida do fluxo XML:", error);
    return Response.json({ error: error instanceof Error ? error.message : "Conferência indisponível." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

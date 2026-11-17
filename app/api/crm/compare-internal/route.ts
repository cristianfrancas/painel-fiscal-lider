import { env } from "cloudflare:workers";
import { compareCrmApiMonth } from "@/lib/crm-api-compare";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!env.CRM_COMPARE_TOKEN || request.headers.get("x-crm-compare-token") !== env.CRM_COMPARE_TOKEN) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    const body = await request.json() as { branch?: unknown; month?: unknown };
    if (typeof body.branch !== "string" || typeof body.month !== "string") {
      return Response.json({ error: "Parâmetros inválidos." }, { status: 400 });
    }
    return Response.json(await compareCrmApiMonth(body.branch, body.month), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Falha na conferência." }, { status: 500 });
  }
}

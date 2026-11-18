import { env } from "cloudflare:workers";
import { compareCrmApiMonth, type CrmCompareReferenceRow } from "@/lib/crm-api-compare";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!env.CRM_COMPARE_TOKEN || request.headers.get("x-crm-compare-token") !== env.CRM_COMPARE_TOKEN) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000) return new Response("Too large", { status: 413 });
  try {
    const body = await request.json() as { branch?: unknown; month?: unknown; through?: unknown; reference?: unknown; inspectCustomer?: unknown };
    if (typeof body.branch !== "string" || typeof body.month !== "string" ||
      typeof body.through !== "string" || !Array.isArray(body.reference)) {
      return Response.json({ error: "Parâmetros inválidos." }, { status: 400 });
    }
    return Response.json(await compareCrmApiMonth(body.branch, body.month,
      { through: body.through, reference: body.reference as CrmCompareReferenceRow[],
        inspectCustomer: typeof body.inspectCustomer === "string" ? body.inspectCustomer : undefined }),
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Falha na conferência." }, { status: 500 });
  }
}

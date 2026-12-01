import { getXmlActor } from "@/lib/fiscal-access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { refreshNfseBookkeeping } from "@/lib/nfse-bookkeeping";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Somente o administrador pode iniciar a conferência manual." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !fiscalBookBranches.some((branch) => branch === body.branch)) return new Response(null, { status: 400 });
  try {
    const result = await refreshNfseBookkeeping(body.branch);
    return Response.json(result, { status: result.errors.length && !result.months.length ? 502 : 200,
      headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(`Conferência manual NFS-e/SF1 ${body.branch}:`, error);
    return Response.json({ error: error instanceof Error ? error.message : "Falha na conferência com a SF1." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

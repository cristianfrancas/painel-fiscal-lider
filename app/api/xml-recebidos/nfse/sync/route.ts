import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getTransferConfig } from "@/lib/transfer-store";

export const dynamic = "force-dynamic";
export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Consulta manual permitida apenas ao administrador." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 403 });
  if (!env.XML_COLLECTOR_TOKEN || !env.XML_WORKER_URL) return Response.json({ error: "Conector de NFS-e não configurado." }, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !/^\d{4}$/.test(body.branch)) return Response.json({ error: "Escolha uma filial." }, { status: 400 });
  const config = await getTransferConfig();
  if (!config.branches.some((item) => item.active && item.code === body.branch && item.cnpj.startsWith("21615084"))) return Response.json({ error: "Filial sem CNPJ compatível com o certificado atual." }, { status: 400 });
  try {
    const target = new URL("/nfse/manual-sync", env.XML_WORKER_URL);
    if (target.protocol !== "https:") throw new Error("Conector sem HTTPS.");
    const response = await fetch(target, { method: "POST", headers: { Authorization: `Bearer ${env.XML_COLLECTOR_TOKEN}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ branch: body.branch }), cache: "no-store", signal: AbortSignal.timeout(120_000) });
    const result = await response.json() as { error?: string; results?: unknown[] };
    if (!response.ok) return Response.json({ error: result.error ?? `Conector retornou HTTP ${response.status}.` }, { status: 502 });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Consulta manual ao ADN indisponível:", error);
    return Response.json({ error: "Não foi possível consultar o serviço de NFS-e." }, { status: 502 });
  }
}

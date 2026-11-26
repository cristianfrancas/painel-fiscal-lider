import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getTransferConfig } from "@/lib/transfer-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Consulta manual permitida apenas ao administrador." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  const workerUrl = env.XML_WORKER_URL?.trim();
  if (!workerUrl || !env.XML_COLLECTOR_TOKEN) return Response.json({ error: "Conector de consulta manual ainda não configurado." }, { status: 503 });
  let target: URL;
  try { target = new URL("/manual-sync", workerUrl); }
  catch { return Response.json({ error: "Endereço do conector inválido." }, { status: 503 }); }
  if (target.protocol !== "https:") return Response.json({ error: "O conector precisa usar HTTPS." }, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown } | null;
  if (typeof body?.branch !== "string" || !/^\d{4}$/.test(body.branch)) return Response.json({ error: "Escolha uma filial válida." }, { status: 400 });
  const config = await getTransferConfig();
  if (!config.branches.some((item) => item.active && item.code === body.branch && /^\d{14}$/.test(item.cnpj))) return Response.json({ error: "Filial indisponível." }, { status: 404 });
  try {
    const response = await fetch(target, { method: "POST", headers: { "Authorization": `Bearer ${env.XML_COLLECTOR_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ branch: body.branch }), cache: "no-store" });
    const result = await response.json() as { error?: string; results?: unknown[] };
    if (!response.ok) return Response.json({ error: result.error ?? `Conector retornou HTTP ${response.status}.` }, { status: 502 });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Consulta manual SEFAZ indisponível:", error);
    return Response.json({ error: "Não foi possível conectar ao serviço de consulta. Tente novamente mais tarde." }, { status: 502 });
  }
}

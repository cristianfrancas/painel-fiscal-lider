import { env } from "cloudflare:workers";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { readManualFatura } from "@/lib/manual-faturas";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor || !env.DB || !env.BUCKET) return new Response(null, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  try {
    const fatura = await readManualFatura(id, actor);
    if (!fatura) return new Response(null, { status: 404 });
    const object = await env.BUCKET.get(fatura.attachmentKey);
    if (!object) return new Response(null, { status: 404 });
    const filename = fatura.attachmentName.replace(/["\\\r\n]/g, "_");
    return new Response(object.body, { headers: {
      "Content-Type": fatura.attachmentType,
      "Content-Disposition": `inline; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store, private",
    } });
  } catch (error) {
    console.error("Falha ao abrir anexo da fatura:", error);
    return new Response(null, { status: 503 });
  }
}

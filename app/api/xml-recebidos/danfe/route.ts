import { env } from "cloudflare:workers";
import { getXmlActor, getXmlFlowActor } from "@/lib/fiscal-access";
import { canAccessFlowDocument } from "@/lib/xml-flow-privacy";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

type FullXmlFile = { objectKey: string; accessKey: string; branch: string };

export async function GET(request: Request): Promise<Response> {
  const xmlActor = await getXmlActor();
  const flowActor = await getXmlFlowActor();
  const actor = xmlActor ?? flowActor;
  if (!actor) return new Response(null, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  const query = new URL(request.url).searchParams;
  const id = query.get("id") ?? "";
  if (!/^\d{4}:\d{44}$/.test(id)) return Response.json({ error: "Documento inválido." }, { status: 400 });
  const file = await env.DB.prepare("SELECT f.object_key AS objectKey, f.access_key AS accessKey, f.branch FROM received_xml_files f JOIN received_xml_invoices i ON i.id = f.invoice_id WHERE f.invoice_id = ? AND f.kind = 'full' AND i.has_full_xml = 1 ORDER BY f.nsu DESC LIMIT 1")
    .bind(id).first<FullXmlFile>();
  if (!file || !((xmlActor && branchAllowed(xmlActor.portalAccess, file.branch)) || (flowActor && await canAccessFlowDocument(flowActor, id)))) return Response.json({ error: "O XML completo desta NF-e ainda não está disponível." }, { status: 404 });
  const cachedKey = `xml-recebidos/danfe/${file.branch}/${file.accessKey}.pdf`;
  let pdf = await env.BUCKET.get(cachedKey);
  if (!pdf) {
    const apiKey = env.MEUDANFE_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "A conversão para DANFE ainda não está configurada." }, { status: 503 });
    const xml = await env.BUCKET.get(file.objectKey);
    if (!xml) return Response.json({ error: "Arquivo XML não encontrado." }, { status: 404 });
    if (xml.size > 5_000_000) return Response.json({ error: "XML grande demais para a conversão." }, { status: 413 });
    try {
      const response = await fetch("https://api.meudanfe.com.br/v2/fd/convert/xml-to-da", {
        method: "POST", headers: { "Api-Key": apiKey, Accept: "application/json", "Content-Type": "text/plain; charset=utf-8" },
        body: await xml.text(), redirect: "manual", signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`Meu Danfe respondeu HTTP ${response.status}.`);
      const result = await response.json() as { data?: unknown; format?: unknown; type?: unknown };
      if (result.format !== "BASE64" || result.type !== "NFE" || typeof result.data !== "string" || result.data.length > 14_000_000 || !/^[A-Za-z0-9+/=]+$/.test(result.data)) {
        throw new Error("Resposta de conversão inválida.");
      }
      const bytes = Uint8Array.from(atob(result.data), (character) => character.charCodeAt(0));
      if (bytes.byteLength > 10_000_000 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("PDF devolvido é inválido.");
      await env.BUCKET.put(cachedKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
      pdf = await env.BUCKET.get(cachedKey);
    } catch (error) {
      console.error("Falha ao converter XML recebido em DANFE:", error);
      return Response.json({ error: error instanceof Error && error.message.startsWith("Meu Danfe respondeu HTTP ") ? error.message : "Não foi possível gerar o DANFE agora." }, { status: 502 });
    }
  }
  if (!pdf) return Response.json({ error: "Não foi possível abrir o DANFE gerado." }, { status: 502 });
  const disposition = query.get("download") === "1" ? "attachment" : "inline";
  return new Response(pdf.body, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="DANFE_${file.accessKey}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

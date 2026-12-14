import { env } from "cloudflare:workers";
import { getXmlActor, getXmlFlowActor } from "@/lib/fiscal-access";
import { canAccessFlowDocument } from "@/lib/xml-flow-privacy";
import { branchAllowed } from "@/lib/portal-access";
import { nfseRecentStart } from "@/lib/nfse-period";
import { XML_FLOW_START } from "@/lib/xml-flow-period";

export const dynamic = "force-dynamic";

type FileRow = { branch: string; accessKey: string; objectKey: string };

export async function GET(request: Request): Promise<Response> {
  const xmlActor = await getXmlActor();
  const flowActor = await getXmlFlowActor();
  const actor = xmlActor ?? flowActor;
  if (!actor) return new Response(null, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  const query = new URL(request.url).searchParams;
  const id = query.get("id") ?? "";
  if (!/^\d{4}:[A-Z0-9]{50}$/i.test(id)) return new Response(null, { status: 400 });
  const note = await env.DB.prepare(`SELECT d.branch, d.access_key AS accessKey, f.object_key AS objectKey
    FROM received_nfse_documents d JOIN received_nfse_files f ON f.document_id = d.id AND f.kind = 'nfse'
    WHERE d.id = ? AND d.issue_date >= ? ORDER BY CAST(f.nsu AS INTEGER) DESC LIMIT 1`)
    .bind(id, flowActor ? XML_FLOW_START : nfseRecentStart()).first<FileRow>();
  if (!note || !((xmlActor && branchAllowed(xmlActor.portalAccess, note.branch)) || (flowActor && await canAccessFlowDocument(flowActor, id)))) return new Response(null, { status: 404 });
  const cachedKey = `received-nfse/danfse/${note.accessKey}.pdf`;
  let pdf = await env.BUCKET.get(cachedKey);
  if (!pdf) {
    const apiKey = env.MEUDANFE_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "A conversão para DANFSe não está configurada." }, { status: 503 });
    const xml = await env.BUCKET.get(note.objectKey);
    if (!xml) return Response.json({ error: "XML da NFS-e não encontrado." }, { status: 404 });
    if (xml.size > 5_000_000) return Response.json({ error: "XML grande demais para conversão." }, { status: 413 });
    try {
      const response = await fetch("https://api.meudanfe.com.br/v2/fd/convert/xml-to-da", {
        method: "POST", headers: { "Api-Key": apiKey, Accept: "application/json", "Content-Type": "text/plain; charset=utf-8" },
        body: await xml.text(), redirect: "manual", signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`Meu Danfe respondeu HTTP ${response.status}.`);
      const result = await response.json() as { data?: unknown; format?: unknown; type?: unknown };
      if (result.format !== "BASE64" || result.type !== "NFSE" || typeof result.data !== "string" ||
        result.data.length > 14_000_000 || !/^[A-Za-z0-9+/=]+$/.test(result.data)) throw new Error("Resposta de conversão inválida.");
      const bytes = Uint8Array.from(atob(result.data), (character) => character.charCodeAt(0));
      if (bytes.byteLength > 10_000_000 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("PDF devolvido é inválido.");
      await env.BUCKET.put(cachedKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
      pdf = await env.BUCKET.get(cachedKey);
    } catch (error) {
      console.error("Falha ao converter XML de NFS-e em DANFSe:", error);
      return Response.json({ error: error instanceof Error && error.message.startsWith("Meu Danfe respondeu HTTP ")
        ? error.message : "Não foi possível gerar o DANFSe agora." }, { status: 502 });
    }
  }
  if (!pdf) return Response.json({ error: "Não foi possível abrir o DANFSe gerado." }, { status: 502 });
  const disposition = query.get("download") === "1" ? "attachment" : "inline";
  return new Response(pdf.body, { headers: { "Content-Type": "application/pdf",
    "Content-Disposition": `${disposition}; filename="DANFSe_${note.accessKey}.pdf"`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { nfseRecentStart } from "@/lib/nfse-period";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor || !env.DB || !env.BUCKET) return new Response(null, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^\d{4}:\d{50}$/.test(id)) return new Response(null, { status: 400 });
  const note = await env.DB.prepare("SELECT branch, access_key AS accessKey FROM received_nfse_documents WHERE id = ? AND issue_date >= ?")
    .bind(id, nfseRecentStart()).first<{ branch: string; accessKey: string }>();
  if (!note || !branchAllowed(actor.portalAccess, note.branch)) return new Response(null, { status: 404 });
  const objectKey = `received-nfse/danfse/${note.accessKey}.pdf`;
  const cached = await env.BUCKET.get(objectKey);
  if (cached) return new Response(cached.body, { headers: { "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="${note.branch}_${note.accessKey}_DANFSe.pdf"`, "Cache-Control": "private, max-age=3600" } });
  if (!env.XML_WORKER_URL || !env.XML_COLLECTOR_TOKEN) return Response.json({ error: "DANFSe ainda não configurado." }, { status: 503 });
  try {
    const target = new URL("/nfse/danfse", env.XML_WORKER_URL);
    if (target.protocol !== "https:") throw new Error("Conector sem HTTPS.");
    const response = await fetch(target, { method: "POST", headers: { Authorization: `Bearer ${env.XML_COLLECTOR_TOKEN}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ accessKey: note.accessKey }), signal: AbortSignal.timeout(60_000) });
    if (!response.ok) return Response.json({ error: "O ADN ainda não disponibilizou o DANFSe desta nota." }, { status: 502 });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length < 5 || bytes.length > 8_000_000 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("PDF inválido.");
    await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
    return new Response(bytes, { headers: { "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${note.branch}_${note.accessKey}_DANFSe.pdf"`, "Cache-Control": "private, max-age=3600" } });
  } catch (error) {
    console.error("Falha ao consultar DANFSe:", error);
    return Response.json({ error: "Não foi possível obter o DANFSe agora." }, { status: 502 });
  }
}

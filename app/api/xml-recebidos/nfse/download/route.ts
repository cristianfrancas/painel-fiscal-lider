import { env } from "cloudflare:workers";
import { zipSync } from "fflate";
import { getXmlActor, getXmlFlowActor } from "@/lib/fiscal-access";
import { canAccessFlowDocument } from "@/lib/xml-flow-privacy";
import { branchAllowed } from "@/lib/portal-access";
import { nfseRecentStart } from "@/lib/nfse-period";
import { XML_FLOW_START } from "@/lib/xml-flow-period";

export const dynamic = "force-dynamic";
type FileRow = { id: string; branch: string; accessKey: string; objectKey: string; kind: string; nsu: string };
const validId = (value: unknown): value is string => typeof value === "string" && /^\d{4}:[A-Z0-9]{50}$/i.test(value);

async function files(ids: string[], cutoff = nfseRecentStart()): Promise<FileRow[]> {
  const rows = await env.DB!.prepare(`SELECT d.id, d.branch, d.access_key AS accessKey, f.object_key AS objectKey,
    f.kind, f.nsu FROM received_nfse_documents d JOIN received_nfse_files f ON f.document_id = d.id AND f.kind = 'nfse'
    WHERE d.issue_date >= ? AND d.id IN (${ids.map(() => "?").join(",")}) ORDER BY CAST(f.nsu AS INTEGER) DESC`).bind(cutoff, ...ids).all<FileRow>();
  const latest = new Map<string, FileRow>();
  for (const row of rows.results) if (!latest.has(row.id)) latest.set(row.id, row);
  return [...latest.values()];
}

export async function GET(request: Request): Promise<Response> {
  const xmlActor = await getXmlActor();
  const flowActor = await getXmlFlowActor();
  const actor = xmlActor ?? flowActor;
  if (!actor || !env.DB || !env.BUCKET) return new Response(null, { status: 403 });
  const id = new URL(request.url).searchParams.get("id");
  if (!validId(id)) return new Response(null, { status: 400 });
  const file = (await files([id], flowActor ? XML_FLOW_START : nfseRecentStart()))[0];
  if (!file || !((xmlActor && branchAllowed(xmlActor.portalAccess, file.branch)) || (flowActor && await canAccessFlowDocument(flowActor, id)))) return new Response(null, { status: 404 });
  const object = await env.BUCKET.get(file.objectKey);
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, { headers: { "Content-Type": "application/xml; charset=utf-8",
    "Content-Disposition": `attachment; filename="${file.branch}_${file.accessKey}_NFSe.xml"`, "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor || !env.DB || !env.BUCKET) return new Response(null, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null) as { ids?: unknown } | null;
  if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 20 || body.ids.some((id) => !validId(id))) return new Response(null, { status: 400 });
  const ids = [...new Set(body.ids as string[])];
  const selected = await files(ids);
  if (selected.length !== ids.length || selected.some((item) => !branchAllowed(actor.portalAccess, item.branch))) return new Response(null, { status: 404 });
  const archive: Record<string, Uint8Array> = {}; let total = 0;
  for (const file of selected) {
    const object = await env.BUCKET.get(file.objectKey);
    if (!object) return new Response(null, { status: 404 });
    const bytes = new Uint8Array(await object.arrayBuffer()); total += bytes.byteLength;
    if (total > 20_000_000) return Response.json({ error: "Selecione menos documentos; o lote excede 20 MB." }, { status: 413 });
    archive[`${file.branch}_${file.accessKey}_NFSe.xml`] = bytes;
  }
  const zip = zipSync(archive, { level: 1 });
  return new Response(zip.buffer as ArrayBuffer, { headers: { "Content-Type": "application/zip",
    "Content-Disposition": "attachment; filename=nfse-recebidas.zip", "Cache-Control": "no-store" } });
}

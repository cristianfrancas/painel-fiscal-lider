import { env } from "cloudflare:workers";
import { zipSync, strToU8 } from "fflate";
import { getXmlActor, getXmlFlowActor } from "@/lib/fiscal-access";
import { canAccessFlowDocument } from "@/lib/xml-flow-privacy";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";
type StoredFile = { invoiceId: string; branch: string; accessKey: string; kind: string; objectKey: string; nsu: string };

async function filesFor(ids: string[]): Promise<StoredFile[]> {
  if (!env.DB || !ids.length) return [];
  const placeholders = ids.map(() => "?").join(",");
  const rows = await env.DB.prepare(`SELECT invoice_id AS invoiceId, branch, access_key AS accessKey, kind, object_key AS objectKey, nsu FROM received_xml_files WHERE invoice_id IN (${placeholders}) ORDER BY nsu DESC`).bind(...ids).all<StoredFile>();
  const selected = new Map<string, StoredFile>();
  for (const row of rows.results) {
    const current = selected.get(row.invoiceId);
    if (!current || (row.kind === "full" && current.kind !== "full") || (row.kind === "summary" && current.kind === "event")) selected.set(row.invoiceId, row);
  }
  return [...selected.values()];
}

function filename(file: StoredFile): string {
  return `${file.branch}_${file.accessKey}_${file.kind === "full" ? "NFe" : file.kind === "summary" ? "Resumo" : `Evento_${file.nsu}`}.xml`;
}

export async function GET(request: Request): Promise<Response> {
  const xmlActor = await getXmlActor();
  const flowActor = await getXmlFlowActor();
  const actor = xmlActor ?? flowActor;
  if (!actor) return new Response(null, { status: 403 });
  if (!env.DB || !env.BUCKET) return new Response(null, { status: 503 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^\d{4}:\d{44}$/.test(id)) return new Response(null, { status: 400 });
  const requestedKind = new URL(request.url).searchParams.get("kind") ?? "";
  if (requestedKind && requestedKind !== "event") return new Response(null, { status: 400 });
  let file: StoredFile | undefined = (await filesFor([id]))[0];
  if (requestedKind === "event") file = await env.DB.prepare("SELECT invoice_id AS invoiceId, branch, access_key AS accessKey, kind, object_key AS objectKey, nsu FROM received_xml_files WHERE invoice_id = ? AND kind = 'event' ORDER BY nsu DESC LIMIT 1").bind(id).first<StoredFile>() ?? undefined;
  if (!file || !((xmlActor && branchAllowed(xmlActor.portalAccess, file.branch)) || (flowActor && await canAccessFlowDocument(flowActor, id)))) return new Response(null, { status: 404 });
  const object = await env.BUCKET.get(file.objectKey);
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="${filename(file)}"`, "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor) return new Response(null, { status: 403 });
  if (!env.DB || !env.BUCKET) return new Response(null, { status: 503 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null) as { ids?: unknown } | null;
  if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 20 || body.ids.some((id) => typeof id !== "string" || !/^\d{4}:\d{44}$/.test(id))) return new Response(null, { status: 400 });
  const ids = [...new Set(body.ids as string[])];
  const files = await filesFor(ids);
  if (files.length !== ids.length || files.some((file) => !branchAllowed(actor.portalAccess, file.branch))) return new Response(null, { status: 404 });
  const eventRows = await env.DB.prepare(`SELECT invoice_id AS invoiceId, branch, access_key AS accessKey, kind, object_key AS objectKey, nsu FROM received_xml_files WHERE kind = 'event' AND invoice_id IN (${ids.map(() => "?").join(",")}) ORDER BY nsu DESC`).bind(...ids).all<StoredFile>();
  const archive: Record<string, Uint8Array> = {};
  let total = 0;
  for (const file of [...files, ...eventRows.results.filter((event) => !files.some((file) => file.nsu === event.nsu))]) {
    const object = await env.BUCKET.get(file.objectKey);
    if (!object) return new Response(null, { status: 404 });
    const bytes = new Uint8Array(await object.arrayBuffer());
    total += bytes.byteLength;
    if (total > 20_000_000) return Response.json({ error: "Selecione menos arquivos; o lote excede 20 MB." }, { status: 413 });
    archive[filename(file)] = bytes;
  }
  archive["LEIA-ME.txt"] = strToU8("Resumo XML não é a NF-e completa. O XML completo só é disponibilizado pela SEFAZ conforme as regras de distribuição e manifestação do destinatário.\n");
  const zip = zipSync(archive, { level: 1 });
  return new Response(zip.buffer as ArrayBuffer, { headers: { "Content-Type": "application/zip", "Content-Disposition": "attachment; filename=xml-recebidos.zip", "Cache-Control": "no-store" } });
}

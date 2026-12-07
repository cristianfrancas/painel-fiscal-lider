import { getXmlActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { loadIssuedXml } from "@/lib/issued-nfe-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor) return new Response(null, { status: 403 });
  const query = new URL(request.url).searchParams;
  const branch = query.get("branch") ?? "";
  const invoice = query.get("invoice") ?? "";
  const series = query.get("series") ?? "";
  if (!/^01\d{2}$/.test(branch) || !branchAllowed(actor.portalAccess, branch) ||
    !/^\d{1,12}$/.test(invoice) || !/^[A-Za-z0-9]{1,5}$/.test(series)) return new Response(null, { status: 400 });
  try {
    const file = await loadIssuedXml(branch, invoice, series);
    if (!file) return Response.json({ error: "NF-e não encontrada no Protheus." }, { status: 404 });
    return new Response(file.xml.buffer as ArrayBuffer, { headers: { "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${branch}_${file.accessKey}-procNFe.xml"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível baixar o XML emitido." }, { status: 502 });
  }
}

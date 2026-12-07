import { getTransfersActor } from "@/lib/fiscal-access";
import { getTransferData } from "@/lib/transfer-store";
import { canFetchTransferDanfe, reconcileTransfers, validNfeKey } from "@/lib/transfers";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { loadIssuedXml } from "@/lib/issued-nfe-service";
import { IssuedXmlValidationError } from "@/lib/issued-nfe-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getTransfersActor();
  if (!actor || actor.mustChangePassword) return new Response(null, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id || id.length > 180) return new Response(null, { status: 400 });
  try {
    const data = await getTransferData();
    if (!data.storageAvailable) return Response.json({ error: "Base de transferências indisponível." }, { status: 503 });
    const transfer = reconcileTransfers(data.documents, data.branches, data.canceledKeys, data.canceledDocuments, todayInBrazil())
      .find((item) => item.id === id);
    if (!transfer || actor.portalAccess.branchCodes !== null && !actor.portalAccess.branchCodes.includes(transfer.origin)) {
      return Response.json({ error: "Transferência não encontrada." }, { status: 404 });
    }
    if (transfer.status === "Concluída") return Response.json({ error: "A consulta de XML de transferências concluídas está indisponível." }, { status: 403 });
    if (!canFetchTransferDanfe(transfer)) return Response.json({ error: "Número ou série de NF-e inválidos." }, { status: 400 });
    const file = await loadIssuedXml(transfer.origin, transfer.documento, transfer.serie,
      validNfeKey(transfer.chaveNfe) ? transfer.chaveNfe : undefined);
    if (!file) return Response.json({ error: "O XML desta transferência não foi encontrado no Protheus." }, { status: 404 });
    return new Response(file.xml.buffer as ArrayBuffer, { headers: { "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="TRANSFERENCIA_${file.accessKey}-procNFe.xml"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    const status = error instanceof IssuedXmlValidationError ? 409 : 502;
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar o XML no Protheus." }, { status });
  }
}

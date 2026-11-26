import { env } from "cloudflare:workers";
import { getToolboxActor } from "@/lib/fiscal-access";
import { createParcelamentosReport } from "@/lib/parcelamentos-report";
import { getParcelamentosData } from "@/lib/parcelamentos";
import { readParcelamentoGuideDetails } from "@/lib/parcelamento-guide";
import { filialGuideTotal, financialRows, isAutomaticDebit, parcelamentoAttachmentFor, type ParcelamentoAttachment } from "@/lib/parcelamentos-model";
import { branchAllowed, branchCodeForName } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getToolboxActor();
  if (!actor?.portalAccess.modules.parcelamentos || actor.mustChangePassword) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Documentos indisponíveis." }, { status: 503 });
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Response.json({ error: "Mês inválido." }, { status: 400 });
  try {
    const data = await getParcelamentosData();
    if (!data.storageAvailable) return Response.json({ error: "Parcelamentos indisponíveis." }, { status: 503 });
    const rows = data.rows.filter((row) => row.month === month && branchAllowed(actor.portalAccess, branchCodeForName(row.branch) ?? "")).sort((a, b) => a.branch.localeCompare(b.branch, "pt-BR") || a.reference.localeCompare(b.reference, "pt-BR"));
    if (!rows.length) return Response.json({ error: "Não há parcelamentos neste mês." }, { status: 404 });
    if (rows.length > 80) return Response.json({ error: "Mês com muitos lançamentos para um único PDF. Consulte o administrador." }, { status: 413 });
    let totalBytes = 0;
    const files = new Map<string, { metadata: ParcelamentoAttachment; bytes: Uint8Array }>();
    async function readFile(attachment: ParcelamentoAttachment | undefined) {
      if (!attachment) return null;
      const cached = files.get(attachment.objectKey);
      if (cached) return cached;
      totalBytes += attachment.size;
      if (totalBytes > 45_000_000) throw new Error("Os anexos somam mais de 45 MB. Reduza o tamanho dos arquivos antes de gerar o PDF.");
      const object = await env.BUCKET!.get(attachment.objectKey);
      if (!object) throw new Error(`Anexo não encontrado: ${attachment.filename}.`);
      const file = { metadata: attachment, bytes: new Uint8Array(await object.arrayBuffer()) };
      files.set(attachment.objectKey, file);
      return file;
    }
    const reportRows = [];
    for (const row of rows) {
      const guide = isAutomaticDebit(row) ? null : await readFile(parcelamentoAttachmentFor(data.attachments, row, rows, "guide"));
      const finance = isAutomaticDebit(row) ? null : await readFile(parcelamentoAttachmentFor(data.attachments, row, rows, "finance"));
      let details = null;
      if (guide?.metadata.mimeType === "application/pdf") {
        try {
          const extracted = await readParcelamentoGuideDetails(guide.bytes, { agency: row.agency, reference: row.reference, principal: row.principal });
          if (extracted.total === row.guideTotal) details = extracted;
        } catch (error) { console.warn(`Componentes da guia não extraídos para ${row.id}:`, error); }
      }
      const group = financialRows(row, rows);
      const sharedPaymentTotal = group.length > 1 ? filialGuideTotal(group, data.attachments, rows) : null;
      reportRows.push({ row, guide, finance, sharedPaymentTotal, details });
    }
    const pdf = await createParcelamentosReport(month, reportRows, data.closedMonths);
    return new Response(pdf as BodyInit, { headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="Parcelamentos_${month.replace("-", "")}.pdf"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    } });
  } catch (error) {
    console.error("Falha ao gerar PDF de parcelamentos:", error);
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível gerar o PDF." }, { status: 500 });
  }
}

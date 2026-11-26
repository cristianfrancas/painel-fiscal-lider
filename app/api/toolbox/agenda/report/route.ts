import { env } from "cloudflare:workers";
import { getToolboxActor } from "@/lib/fiscal-access";
import { createAgendaReport } from "@/lib/agenda-report";
import { branches, getAgendaAttachment, getAgendaData, getFiscalData } from "@/lib/data-store";
import { agendaRows, branchStates, currentAgendaAttachment } from "@/lib/fiscal-agenda";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getToolboxActor();
  if (!actor?.portalAccess.modules.agenda || actor.mustChangePassword) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Documentos indisponíveis." }, { status: 503 });
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? "";
  const filial = url.searchParams.get("filial") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !branches[filial] || !branchAllowed(actor.portalAccess, filial)) return Response.json({ error: "Mês ou filial inválida." }, { status: 400 });
  try {
    const [fiscal, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
    if (!fiscal.storageAvailable || !agenda.storageAvailable) return Response.json({ error: "Agenda indisponível." }, { status: 503 });
    const row = agendaRows(month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps).find((item) => item.filial === filial);
    const step = agenda.steps.find((item) => item.month === month && item.filial === filial);
    const guide = currentAgendaAttachment(agenda.attachments, step, "guide");
    const finance = currentAgendaAttachment(agenda.attachments, step, "finance");
    const balance = fiscal.balances.find((item) => item.month === month && item.filial === filial);
    if (!row?.guideDone || !guide || !finance || !balance) return Response.json({ error: "Anexe a guia e o lançamento financeiro antes de gerar o PDF." }, { status: 409 });
    const [guideStore, financeStore] = await Promise.all([
      getAgendaAttachment(month, filial, "guide"), getAgendaAttachment(month, filial, "finance"),
    ]);
    if (!guideStore || !financeStore) return Response.json({ error: "Anexos não encontrados." }, { status: 404 });
    const [guideFile, financeFile] = await Promise.all([
      env.BUCKET.get(guideStore.objectKey), env.BUCKET.get(financeStore.objectKey),
    ]);
    if (!guideFile || !financeFile) return Response.json({ error: "Arquivo não encontrado no armazenamento." }, { status: 404 });
    const pdf = await createAgendaReport({
      month, filial, branchName: branches[filial], state: branchStates[filial] ?? "",
      summaries: fiscal.summaries, balance,
      guide: { metadata: guide, bytes: new Uint8Array(await guideFile.arrayBuffer()) },
      finance: { metadata: finance, bytes: new Uint8Array(await financeFile.arrayBuffer()) },
    });
    return new Response(pdf as BodyInit, { headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="Detalhamento_ICMS_${month.replace("-", "")}_${filial}.pdf"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    } });
  } catch (error) {
    console.error("Falha ao gerar PDF da Agenda Fiscal:", error);
    return Response.json({ error: "Não foi possível gerar o PDF. Verifique os anexos e tente novamente." }, { status: 500 });
  }
}

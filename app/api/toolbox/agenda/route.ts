import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, closeAgendaGroup, completeAgendaStep, getAgendaData, getFiscalData } from "@/lib/data-store";
import { agendaDates, agendaRows, branchStates, currentAgendaAttachment, todayInBrazil, type AgendaGroup } from "@/lib/fiscal-agenda";

export const dynamic = "force-dynamic";

type Action = "close_sft" | "complete_apuracao" | "confirm_guide" | "complete_finance";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Envie os dados da tarefa." }, { status: 415 });
  try {
    const body = await request.json() as { action?: Action; month?: string; filial?: string; group?: AgendaGroup };
    const { action, month, filial, group } = body;
    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !["close_sft", "complete_apuracao", "confirm_guide", "complete_finance"].includes(action ?? "")) {
      return Response.json({ error: "Tarefa ou mês inválido." }, { status: 400 });
    }
    const [fiscal, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
    if (!fiscal.storageAvailable || !agenda.storageAvailable) return Response.json({ error: "Agenda indisponível. Tente novamente." }, { status: 503 });
    if (!fiscal.periods.some((item) => item.month === month)) return Response.json({ error: "Importe a SFT deste mês primeiro." }, { status: 409 });
    if (action === "close_sft") {
      if (group !== "SC_SP" && group !== "PR_RS") return Response.json({ error: "Grupo de filiais inválido." }, { status: 400 });
      const readyOn = agendaDates(month, group === "SC_SP" ? "SC" : "PR").readyOn;
      if (todayInBrazil() < readyOn) return Response.json({ error: `Este fechamento só pode ser confirmado a partir de ${readyOn.slice(8, 10)}/${readyOn.slice(5, 7)}/${readyOn.slice(0, 4)}.` }, { status: 409 });
      await closeAgendaGroup(month, group, user.email);
      return Response.json({ ok: true });
    }
    if (!filial || !branches[filial] || !branchStates[filial]) return Response.json({ error: "Filial inválida." }, { status: 400 });
    const row = agendaRows(month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps)
      .find((item) => item.filial === filial)!;
    if (action === "complete_apuracao") {
      if (!row.ready) return Response.json({ error: "Aguarde o fechamento da SFT, o prazo de cancelamento e o saldo anterior desta filial." }, { status: 409 });
      if (!row.apuracaoDone) await completeAgendaStep(month, filial, "apuracao");
    } else if (action === "confirm_guide") {
      if (!row.apuracaoDone || !row.spedMatches || row.result === null || row.result >= 0) {
        return Response.json({ error: "Conclua a apuração e confira o SPED antes de confirmar o documento de arrecadação." }, { status: 409 });
      }
      if (!row.guideDone) await completeAgendaStep(month, filial, "guide");
    } else {
      if (!row.guideDone) return Response.json({ error: "Confirme primeiro o documento de arrecadação." }, { status: 409 });
      const step = agenda.steps.find((item) => item.month === month && item.filial === filial);
      if (!currentAgendaAttachment(agenda.attachments, step, "guide") || !currentAgendaAttachment(agenda.attachments, step, "finance")) {
        return Response.json({ error: "Anexe a guia e a imagem do lançamento financeiro antes de concluir." }, { status: 409 });
      }
      if (!row.financeDone) await completeAgendaStep(month, filial, "finance");
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao atualizar agenda fiscal:", error);
    return Response.json({ error: "Não foi possível atualizar a agenda." }, { status: 500 });
  }
}

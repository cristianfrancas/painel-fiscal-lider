import { branches, getAgendaData, getFiscalData } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { agendaMonthCompleted, agendaRows } from "@/lib/fiscal-agenda";
import { fiscalMonthCsv, fiscalMonthExportRows } from "@/lib/fiscal-month-export";
import { branchAllowed, scopeByBranch } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getFiscalActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Response.json({ error: "Mês inválido." }, { status: 400 });
  try {
    const [fiscal, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
    if (!fiscal.storageAvailable || !agenda.storageAvailable) return Response.json({ error: "A apuração está indisponível." }, { status: 503 });
    if (!fiscal.periods.some((period) => period.month === month)) return Response.json({ error: "Mês sem apuração." }, { status: 404 });
    const rows = agendaRows(month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps);
    if (!agendaMonthCompleted(month, rows, agenda.attachments, agenda.steps, fiscal.spedResults)) {
      return Response.json({ error: "Conclua a Agenda Fiscal de todas as filiais deste mês antes de exportar a planilha." }, { status: 409 });
    }
    const visibleBranches = Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)));
    const csv = fiscalMonthCsv(month, fiscalMonthExportRows(month, visibleBranches, scopeByBranch(fiscal.summaries, actor.portalAccess), scopeByBranch(fiscal.balances, actor.portalAccess)));
    return new Response(new TextEncoder().encode(csv), { headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="apuracao_fiscal_resumo_${month.replace("-", "")}.csv"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    } });
  } catch (error) {
    console.error("Falha ao exportar apuração fiscal:", error);
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível exportar a apuração." }, { status: 500 });
  }
}

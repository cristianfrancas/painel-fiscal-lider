import { redirect } from "next/navigation";
import { branches, getAgendaData, getFiscalData, getNfeKeyCounts } from "@/lib/data-store";
import { getPortalActor } from "@/lib/fiscal-access";
import { agendaMonthCompleted, agendaRows } from "@/lib/fiscal-agenda";
import { FiscalDashboard } from "./fiscal-dashboard";
import { branchAllowed, scopeByBranch } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export default async function FiscalPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await getPortalActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const canViewFiscal = actor.portalAccess.modules.apuracao;
  const canViewAgenda = actor.portalAccess.modules.agenda;
  if (!canViewFiscal && !actor.adjustmentAccess && !canViewAgenda && !actor.owner) redirect("/");
  const [data, agenda, keyCounts] = await Promise.all([getFiscalData(), getAgendaData(), actor.owner ? getNfeKeyCounts().catch(() => null) : Promise.resolve(null)]);
  const completedMonths = data.storageAvailable && agenda.storageAvailable ? data.periods.filter((period) => {
    const rows = agendaRows(period.month, branches, data.periods, data.summaries, data.balances, data.spedResults, agenda.closures, agenda.steps);
    return agendaMonthCompleted(period.month, rows, agenda.attachments, agenda.steps, data.spedResults);
  }).map((period) => period.month) : [];
  const visibleBranches = Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)));
  const visibleSummaries = scopeByBranch(data.summaries, actor.portalAccess);
  const visiblePeriods = actor.portalAccess.branchCodes === null ? data.periods : data.periods.map((period) => ({ ...period,
    rows: visibleSummaries.filter((summary) => summary.month === period.month).reduce((count, summary) => count + summary.lines, 0) }));
  const requestedTab = (await searchParams).tab;
  const permittedTabs = [canViewFiscal && "apuracao", canViewFiscal && "sped", actor.adjustmentAccess && "ajustes", canViewAgenda && "agenda", actor.owner && "chaves"].filter((tab): tab is "apuracao" | "sped" | "ajustes" | "agenda" | "chaves" => Boolean(tab));
  const initialTab = permittedTabs.find((tab) => tab === requestedTab) ?? permittedTabs[0];
  return <FiscalDashboard {...data} periods={visiblePeriods} summaries={visibleSummaries} balances={scopeByBranch(data.balances, actor.portalAccess)} spedResults={scopeByBranch(data.spedResults, actor.portalAccess)} agendaSteps={scopeByBranch(agenda.steps, actor.portalAccess)} agendaData={{ ...agenda, steps: scopeByBranch(agenda.steps, actor.portalAccess), attachments: scopeByBranch(agenda.attachments, actor.portalAccess) }} keyCounts={keyCounts} completedMonths={completedMonths} branches={visibleBranches} initialTab={initialTab} userEmail={actor.username}
    canViewFiscal={canViewFiscal} canViewAgenda={canViewAgenda}
    isOwner={actor.owner} canAdjust={actor.adjustmentAccess} canAccessToolbox={actor.toolboxAccess} canAccessCrm={actor.crmAccess} canAccessTransfers={actor.transfersAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} signOutPath={actor.signOutPath} />;
}

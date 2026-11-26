import { redirect } from "next/navigation";
import { branches, getAgendaData, getFiscalData } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { agendaMonthCompleted, agendaRows } from "@/lib/fiscal-agenda";
import { FiscalDashboard } from "./fiscal-dashboard";

export const dynamic = "force-dynamic";

export default async function FiscalPage() {
  const actor = await getFiscalActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [data, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
  const completedMonths = data.storageAvailable && agenda.storageAvailable ? data.periods.filter((period) => {
    const rows = agendaRows(period.month, branches, data.periods, data.summaries, data.balances, data.spedResults, agenda.closures, agenda.steps);
    return agendaMonthCompleted(period.month, rows, agenda.attachments, agenda.steps, data.spedResults);
  }).map((period) => period.month) : [];
  return <FiscalDashboard {...data} agendaSteps={agenda.steps} completedMonths={completedMonths} branches={branches} userEmail={actor.username}
    isOwner={actor.owner} canAdjust={actor.adjustmentAccess} canAccessToolbox={actor.toolboxAccess} canAccessCrm={actor.crmAccess} canAccessTransfers={actor.transfersAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} signOutPath={actor.signOutPath} />;
}

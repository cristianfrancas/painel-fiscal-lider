import { redirect } from "next/navigation";
import { branches, getAgendaData, getFiscalData } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { FiscalDashboard } from "./fiscal-dashboard";

export const dynamic = "force-dynamic";

export default async function FiscalPage() {
  const actor = await getFiscalActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [data, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
  return <FiscalDashboard {...data} agendaSteps={agenda.steps} branches={branches} userEmail={actor.username}
    isOwner={actor.owner} canAdjust={actor.adjustmentAccess} canAccessToolbox={actor.toolboxAccess} signOutPath={actor.signOutPath} />;
}

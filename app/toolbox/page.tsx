import { redirect } from "next/navigation";
import { branches, getAgendaData, getFiscalData, getNfeKeyCounts } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { getRetidosData } from "@/lib/retidos-store";
import { ToolboxDashboard } from "./toolbox-dashboard";

export const dynamic = "force-dynamic";

export default async function ToolboxPage() {
  const actor = await getFiscalActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [fiscal, agenda, keyCounts, retidos] = await Promise.all([
    getFiscalData(), getAgendaData(), actor.owner ? getNfeKeyCounts().catch((error) => {
      console.error("Não foi possível ler o banco de chaves:", error);
      return null;
    }) : Promise.resolve(null), actor.owner ? getRetidosData() : Promise.resolve({ periods: [], entries: [], guides: [], issGuides: [], storageAvailable: true }),
  ]);
  return <ToolboxDashboard branches={branches} fiscal={fiscal} agenda={agenda} keyCounts={keyCounts} retidos={retidos}
    isOwner={actor.owner} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

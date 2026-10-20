import { redirect } from "next/navigation";
import { branches, getAgendaData, getFiscalData, getModalityData, getNfeKeyCounts } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { getRetidosData } from "@/lib/retidos-store";
import { getParcelamentosData } from "@/lib/parcelamentos";
import { ToolboxDashboard } from "./toolbox-dashboard";

export const dynamic = "force-dynamic";

export default async function ToolboxPage() {
  const actor = await getFiscalActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [fiscal, agenda, modality, keyCounts, retidos, parcelamentos] = await Promise.all([
    getFiscalData(), getAgendaData(), getModalityData(), actor.owner ? getNfeKeyCounts().catch((error) => {
      console.error("Não foi possível ler o banco de chaves:", error);
      return null;
    }) : Promise.resolve(null), actor.owner ? getRetidosData() : Promise.resolve({ periods: [], entries: [], guides: [], issGuides: [], storageAvailable: true }), getParcelamentosData(),
  ]);
  return <ToolboxDashboard branches={branches} fiscal={fiscal} agenda={agenda} modality={modality} keyCounts={keyCounts} retidos={retidos} parcelamentos={parcelamentos}
    isOwner={actor.owner} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

import { redirect } from "next/navigation";
import { branches, getFiscalData } from "@/lib/data-store";
import { getFiscalActor } from "@/lib/fiscal-access";
import { FiscalDashboard } from "./fiscal-dashboard";

export const dynamic = "force-dynamic";

export default async function FiscalPage() {
  const actor = await getFiscalActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const data = await getFiscalData();
  return <FiscalDashboard {...data} branches={branches} userEmail={actor.username}
    isOwner={actor.owner} signOutPath={actor.signOutPath} />;
}

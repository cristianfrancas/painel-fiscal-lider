import { redirect } from "next/navigation";
import { getTransfersActor } from "@/lib/fiscal-access";
import { getTransferData } from "@/lib/transfer-store";
import { TransfersDashboard } from "./transfers-dashboard";

export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const actor = await getTransfersActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const data = await getTransferData();
  return <TransfersDashboard data={data} isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess}
    canAccessToolbox={actor.toolboxAccess} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

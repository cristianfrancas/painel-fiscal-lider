import { redirect } from "next/navigation";
import { getTransfersActor } from "@/lib/fiscal-access";
import { getTransferData, getTransferExclusions } from "@/lib/transfer-store";
import { TransfersDashboard } from "./transfers-dashboard";

export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const actor = await getTransfersActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [data, exclusions] = await Promise.all([getTransferData(), actor.owner ? getTransferExclusions() : Promise.resolve([])]);
  return <TransfersDashboard data={data} exclusions={exclusions} isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess}
    canAccessToolbox={actor.toolboxAccess} canAccessCrm={actor.crmAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

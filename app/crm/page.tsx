import { redirect } from "next/navigation";
import { getCrmActor } from "@/lib/fiscal-access";
import { CrmDashboard } from "./crm-dashboard";

export const dynamic = "force-dynamic";

export default async function CrmPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await getCrmActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  return <CrmDashboard isOwner={actor.owner} userEmail={actor.username} crmBranches={actor.crmBranches} canAccessModalities={actor.crmModalitiesAccess} initialModalities={(await searchParams).tab === "modalidades"} canAccessFiscal={actor.fiscalAccess}
    canAccessToolbox={actor.toolboxAccess} canAccessTransfers={actor.transfersAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} signOutPath={actor.signOutPath} />;
}

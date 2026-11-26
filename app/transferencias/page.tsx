import { redirect } from "next/navigation";
import { getTransfersActor } from "@/lib/fiscal-access";
import { getTransferData, getTransferExclusions } from "@/lib/transfer-store";
import { reconcileTransfers } from "@/lib/transfers";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { scopeByBranch } from "@/lib/portal-access";
import { TransfersDashboard } from "./transfers-dashboard";

export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const actor = await getTransfersActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [data, exclusions] = await Promise.all([getTransferData(), actor.owner ? getTransferExclusions() : Promise.resolve([])]);
  const allowed = actor.portalAccess.branchCodes;
  const precomputedResults = allowed === null ? null : reconcileTransfers(data.documents, data.branches, data.canceledKeys, data.canceledDocuments, todayInBrazil()).filter((item) => allowed.includes(item.origin));
  const visibleData = allowed === null ? data : { ...data,
    documents: scopeByBranch(data.documents, actor.portalAccess), canceledKeys: [], canceledDocuments: [], history: null,
    months: data.months.filter((month) => data.documents.some((doc) => doc.month === month && allowed.includes(doc.filial))),
    branches: data.branches.filter((branch) => allowed.includes(branch.code) || precomputedResults?.some((item) => item.destination?.split(", ").includes(branch.code)))
      .map((branch) => allowed.includes(branch.code) ? branch : { ...branch, cnpj: "", ie: "" }),
    coverage: Object.fromEntries(Object.entries(data.coverage).map(([month, codes]) => [month, codes.filter((code) => allowed.includes(code))])),
  };
  return <TransfersDashboard data={visibleData} precomputedResults={precomputedResults} allowedBranchCodes={allowed} exclusions={exclusions} isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess}
    canAccessToolbox={actor.toolboxAccess} canAccessCrm={actor.crmAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

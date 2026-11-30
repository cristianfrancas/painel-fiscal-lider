import { redirect } from "next/navigation";
import { getTransfersActor } from "@/lib/fiscal-access";
import { getTransferData, getTransferExclusions } from "@/lib/transfer-store";
import { reconcileTransfers } from "@/lib/transfers";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { TransfersDashboard } from "./transfers-dashboard";

export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const actor = await getTransfersActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [data, exclusions] = await Promise.all([getTransferData(), actor.owner ? getTransferExclusions() : Promise.resolve([])]);
  const allowed = actor.portalAccess.branchCodes;
  const reconciled = allowed === null ? null : reconcileTransfers(data.documents, data.branches, data.canceledKeys, data.canceledDocuments, todayInBrazil())
    .filter((item) => allowed.includes(item.origin));
  const precomputedResults = reconciled?.map((item) => ({ ...item, input: null })) ?? null;
  const relevantMonths = new Set(data.documents.filter((doc) => allowed === null || allowed.includes(doc.filial)).map((doc) => doc.month));
  const visibleData = allowed === null ? data : { ...data,
    documents: [], canceledKeys: [], canceledDocuments: [], history: null,
    months: allowed === null ? data.months : data.months.filter((month) => relevantMonths.has(month)),
    branches: data.branches.filter((branch) => allowed.includes(branch.code) || reconciled?.some((item) => item.destination?.split(", ").includes(branch.code)))
      .map((branch) => allowed.includes(branch.code) ? branch : { ...branch, cnpj: "", ie: "" }),
    coverage: Object.fromEntries(Object.entries(data.coverage).map(([month, codes]) => [month, codes.filter((code) => allowed.includes(code))])),
  };
  return <TransfersDashboard data={visibleData} precomputedResults={precomputedResults} allowedBranchCodes={allowed} exclusions={exclusions} isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess}
    canAccessToolbox={actor.toolboxAccess} canAccessCrm={actor.crmAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

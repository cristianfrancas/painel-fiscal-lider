import { redirect } from "next/navigation";
import { isActiveCancellation, makePublicData, type QueryRecord } from "@/lib/dashboard";
import { branches, getCancellationView, getRecentImports } from "@/lib/data-store";
import { getCancellationActor } from "@/lib/fiscal-access";
import { branchAllowed, scopeByBranch } from "@/lib/portal-access";
import { PublicDashboard } from "../public-dashboard";

export const dynamic = "force-dynamic";

export default async function CancellationsPage() {
  const actor = await getCancellationActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [{ records: allRecords, exclusions, storageAvailable }, recentImports] = await Promise.all([getCancellationView(), getRecentImports()]);
  const records = scopeByBranch(allRecords, actor.portalAccess);
  const visibleBranches = Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)));
  const data = makePublicData(records, visibleBranches);
  const queryRecords: QueryRecord[] = records.filter(isActiveCancellation).map((record) => ({
    chave: record.chave,
    filial: record.filial,
    nomeFilial: record.nomeFilial,
    documento: record.documento,
    serie: record.serie,
    dataEmissao: record.dataEmissao,
    dataCancelamento: record.dataCancelamento,
    chaveNfe: record.chaveNfe,
    cliente: record.cliente,
    qtdItens: record.qtdItens,
    valorCancelado: record.valorCancelado,
    codigosItens: record.codigosItens,
    itensDetalhe: record.itensDetalhe,
  }));
  return <PublicDashboard data={data} records={queryRecords} exclusions={actor.owner ? exclusions : []} storageAvailable={storageAvailable}
    isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess} canAccessToolbox={actor.toolboxAccess} canAccessCrm={actor.crmAccess} canAccessTransfers={actor.transfersAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess}
    lastImportAt={recentImports[0]?.uploadedAt ?? null} userEmail={actor.username} signOutPath={actor.signOutPath} />;
}

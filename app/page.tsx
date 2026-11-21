import { redirect } from "next/navigation";
import { chatGPTSignOutPath, getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { isActiveCancellation, makePublicData, type QueryRecord } from "@/lib/dashboard";
import { branches, getCancellationView, getRecentImports } from "@/lib/data-store";
import { getViewerSession } from "@/lib/viewer-auth";
import { PublicDashboard } from "./public-dashboard";
import { RestrictedPortalHome } from "./restricted-portal-home";

export const dynamic = "force-dynamic";

export default async function Home() {
  const chatGPTUser = await getChatGPTUser();
  const owner = Boolean(chatGPTUser && isOwner(chatGPTUser.email));
  const viewer = owner ? null : await getViewerSession();
  if (!owner && !viewer) redirect("/entrar");
  if (viewer?.mustChangePassword) redirect("/trocar-senha");
  if (viewer?.crmBranches.length) return <RestrictedPortalHome viewer={viewer} />;
  const [{ records, exclusions, storageAvailable }, recentImports] = await Promise.all([getCancellationView(), getRecentImports()]);
  const data = makePublicData(records, branches);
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
  return <PublicDashboard data={data} records={queryRecords} exclusions={owner ? exclusions : []} storageAvailable={storageAvailable}
    isOwner={owner} canAccessFiscal={owner || Boolean(viewer?.fiscalAccess)} canAccessToolbox={owner || Boolean(viewer?.toolboxAccess)} canAccessCrm={owner || Boolean(viewer?.crmAccess)} canAccessTransfers={owner || Boolean(viewer?.transfersAccess)} canAccessOrderInvoice={owner || Boolean(viewer?.orderInvoiceAccess)} canAccessXml={owner || Boolean(viewer?.xmlAccess)}
    lastImportAt={recentImports[0]?.uploadedAt ?? null} userEmail={owner ? chatGPTUser!.email : viewer!.username} signOutPath={owner ? chatGPTSignOutPath("/") : ""} />;
}

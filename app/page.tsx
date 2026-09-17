import { chatGPTSignOutPath, requireChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner, mayView } from "@/lib/access";
import { isActiveCancellation, makePublicData, type QueryRecord } from "@/lib/dashboard";
import { branches, getMergedRecords } from "@/lib/data-store";
import { PublicDashboard } from "./public-dashboard";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireChatGPTUser("/");
  if (!(await mayView(user.email))) {
    return (
      <main className="access-denied">
        <h1>Acesso não autorizado</h1>
        <p>Seu e-mail ainda não está autorizado para consultar os cancelamentos. Solicite acesso ao administrador.</p>
        <a href={chatGPTSignOutPath("/")} target="_top">Sair desta conta</a>
      </main>
    );
  }
  const { records, storageAvailable } = await getMergedRecords();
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
  return <PublicDashboard data={data} records={queryRecords} storageAvailable={storageAvailable}
    isOwner={isOwner(user.email)} userEmail={user.email} signOutPath={chatGPTSignOutPath("/")} />;
}

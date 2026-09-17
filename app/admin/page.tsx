import { requireChatGPTUser, chatGPTSignOutPath } from "@/app/chatgpt-auth";
import { getMergedRecords, getRecentImports, branches } from "@/lib/data-store";
import { AdminDashboard } from "./admin-dashboard";
import { isOwner } from "@/lib/access";
import { listViewerAccounts } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await requireChatGPTUser("/admin");
  if (!isOwner(user.email)) {
    return (
      <main className="access-denied">
        <h1>Acesso não autorizado</h1>
        <p>Esta área é reservada à conta administradora do painel.</p>
        <a href="/">Voltar ao painel</a>
      </main>
    );
  }
  const [{ records, storageAvailable }, history, viewers] = await Promise.all([
    getMergedRecords(),
    getRecentImports(),
    listViewerAccounts().catch((error) => {
      console.error("Falha ao listar os acessos:", error);
      return null;
    }),
  ]);
  return (
    <AdminDashboard
      records={records}
      branches={branches}
      history={history}
      viewers={viewers}
      storageAvailable={storageAvailable}
      userEmail={user.email}
      signOutPath={chatGPTSignOutPath("/")}
    />
  );
}

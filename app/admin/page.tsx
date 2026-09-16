import { requireChatGPTUser, chatGPTSignOutPath } from "@/app/chatgpt-auth";
import { getMergedRecords, getRecentImports, branches } from "@/lib/data-store";
import { AdminDashboard } from "./admin-dashboard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await requireChatGPTUser("/admin");
  if (user.email.trim().toLowerCase() !== "cristian.silva@liderdrywall.com") {
    return (
      <main className="access-denied">
        <h1>Acesso não autorizado</h1>
        <p>Esta área é reservada à conta administradora do painel.</p>
        <a href="/">Voltar ao painel público</a>
      </main>
    );
  }
  const [{ records, storageAvailable }, history] = await Promise.all([
    getMergedRecords(),
    getRecentImports(),
  ]);
  return (
    <AdminDashboard
      records={records}
      branches={branches}
      history={history}
      storageAvailable={storageAvailable}
      userEmail={user.email}
      signOutPath={chatGPTSignOutPath("/")}
    />
  );
}

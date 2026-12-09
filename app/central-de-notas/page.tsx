import { redirect } from "next/navigation";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { XmlPurchaseFlow } from "@/app/xml-recebidos/xml-purchase-flow";

export const dynamic = "force-dynamic";

export default async function CentralDeNotasPage() {
  const actor = await getXmlFlowActor();
  if (!actor) redirect("/");
  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-20 flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><strong className="brand-title">Central de Notas</strong></div>
      <nav aria-label="Navegação"><a className="admin-link" href="/">Voltar ao início</a></nav>
    </div></header>
    <main><XmlPurchaseFlow role={actor.portalAccess.xmlFlowRole} owner={actor.owner}
      allowedBranches={actor.owner || actor.portalAccess.xmlFlowRole !== "comum" ? null : actor.portalAccess.branchCodes} /></main>
  </div>;
}

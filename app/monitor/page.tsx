import { redirect } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { getMonitorActor } from "@/lib/fiscal-access";
import { MonitorDashboard } from "./monitor-dashboard";

export const dynamic = "force-dynamic";

export default async function MonitorPage() {
  const actor = await getMonitorActor();
  if (!actor) redirect("/");
  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-20 flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><Image src="/lider-logo.png" alt="Líder Construção a seco" width={160} height={65} unoptimized /></div><strong className="brand-title">Monitor</strong></div>
      <nav aria-label="Navegação"><Link className="admin-link" href="/">Voltar ao início</Link></nav>
    </div></header>
    <main><MonitorDashboard allowedBranches={actor.owner ? null : actor.portalAccess.branchCodes} /></main>
  </div>;
}

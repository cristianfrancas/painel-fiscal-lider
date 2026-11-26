import { redirect } from "next/navigation";
import { branches, getFiscalData, getModalityData } from "@/lib/data-store";
import { getModalityActor } from "@/lib/fiscal-access";
import { branchAllowed, scopeByBranch } from "@/lib/portal-access";
import { ModalityPanel } from "@/app/toolbox/modality-panel";

export const dynamic = "force-dynamic";

export default async function ModalityErrorsPage() {
  const actor = await getModalityActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const [modality, fiscal] = await Promise.all([getModalityData(), getFiscalData()]);
  const visibleBranches = Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)));
  const visibleContext = <T,>(values: Record<string, T>) => Object.fromEntries(Object.entries(values).filter(([key]) => branchAllowed(actor.portalAccess, key.slice(0, 4)))) as Record<string, T>;
  const scopedModality = { ...modality, alerts: scopeByBranch(modality.alerts, actor.portalAccess), sd2: { ...modality.sd2,
    ordersByDocument: visibleContext(modality.sd2.ordersByDocument), sellersByDocument: visibleContext(modality.sd2.sellersByDocument) } };
  return <div className="min-h-screen bg-[var(--background)]"><header className="site-header"><div className="site-container flex min-h-20 flex-wrap items-center justify-between gap-3 py-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><nav aria-label="Navegação"><a className="admin-link" href="/">Voltar ao início</a></nav></div></header><main className="site-container space-y-5 pb-16 pt-8"><div><p className="section-eyebrow">PAINEL FISCAL</p><h1 className="page-title">Erro de Modalidade</h1><p className="toolbox-muted mt-2">Notas da série R com ICMS e sem data de cancelamento.</p></div><ModalityPanel data={scopedModality} branches={visibleBranches} fiscalMonths={fiscal.periods.map((period) => period.month)} isOwner={actor.owner} /></main></div>;
}

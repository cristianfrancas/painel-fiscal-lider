import { redirect } from "next/navigation";
import { branches, getAgendaData, getFiscalData, getNfeKeyCounts } from "@/lib/data-store";
import { getToolboxActor } from "@/lib/fiscal-access";
import { branchAllowed, branchCodeForName, scopeByBranch } from "@/lib/portal-access";
import { getRetidosData } from "@/lib/retidos-store";
import { getParcelamentosData } from "@/lib/parcelamentos";
import { ToolboxDashboard } from "./toolbox-dashboard";

export const dynamic = "force-dynamic";

export default async function ToolboxPage({ searchParams }: { searchParams: Promise<{ area?: string }> }) {
  const actor = await getToolboxActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const allowed = actor.portalAccess.modules;
  const permittedAreas = [allowed.agenda && "agenda", allowed.parcelamentos && "parcelamentos", allowed.retidos && "retidos", actor.owner && "chaves"].filter((item): item is "agenda" | "parcelamentos" | "retidos" | "chaves" => Boolean(item));
  const requestedArea = (await searchParams).area;
  const initialArea = permittedAreas.find((item) => item === requestedArea) ?? permittedAreas[0];
  if (!initialArea) redirect("/");
  const [fiscal, agenda, keyCounts, retidos, parcelamentos] = await Promise.all([
    getFiscalData(), getAgendaData(), actor.owner ? getNfeKeyCounts().catch((error) => {
      console.error("Não foi possível ler o banco de chaves:", error);
      return null;
    }) : Promise.resolve(null), getRetidosData(), getParcelamentosData(),
  ]);
  const visibleBranches = Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)));
  const visibleParcelamentos = parcelamentos.rows.filter((row) => {
    const code = branchCodeForName(row.branch);
    return code !== null && branchAllowed(actor.portalAccess, code);
  });
  const visibleRowIds = new Set(visibleParcelamentos.map((row) => row.id));
  const visibleRetidos = scopeByBranch(retidos.entries, actor.portalAccess);
  const invoiceKeys = new Set(visibleRetidos.map((row) => row.invoiceKey));
  return <ToolboxDashboard key={initialArea} branches={visibleBranches}
    fiscal={{ ...fiscal, summaries: scopeByBranch(fiscal.summaries, actor.portalAccess), balances: scopeByBranch(fiscal.balances, actor.portalAccess), spedResults: scopeByBranch(fiscal.spedResults, actor.portalAccess) }}
    agenda={{ ...agenda, steps: scopeByBranch(agenda.steps, actor.portalAccess), attachments: scopeByBranch(agenda.attachments, actor.portalAccess) }}
    keyCounts={keyCounts} retidos={{ ...retidos, entries: visibleRetidos, guides: actor.portalAccess.branchCodes === null ? retidos.guides : [], issGuides: retidos.issGuides.filter((guide) => invoiceKeys.has(guide.invoiceKey)) }}
    parcelamentos={{ ...parcelamentos, rows: visibleParcelamentos, attachments: parcelamentos.attachments.filter((item) => visibleRowIds.has(item.rowId)) }}
    isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess} canAccessCrm={actor.crmAccess} canAccessTransfers={actor.transfersAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} userEmail={actor.username} signOutPath={actor.signOutPath}
    initialArea={initialArea} canAccessAgenda={allowed.agenda} canAccessParcelamentos={allowed.parcelamentos} canAccessRetidos={allowed.retidos} />;
}

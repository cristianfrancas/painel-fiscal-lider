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
  const visibleFiscalSummaries = scopeByBranch(fiscal.summaries, actor.portalAccess);
  const visibleFiscalPeriods = actor.portalAccess.branchCodes === null ? fiscal.periods : fiscal.periods.map((period) => ({ ...period,
    rows: visibleFiscalSummaries.filter((summary) => summary.month === period.month).reduce((count, summary) => count + summary.lines, 0) }));
  const visibleParcelamentos = parcelamentos.rows.filter((row) => {
    const code = branchCodeForName(row.branch);
    return code !== null && branchAllowed(actor.portalAccess, code);
  });
  const visibleRowIds = new Set(visibleParcelamentos.map((row) => row.id));
  const visibleRetidos = scopeByBranch(retidos.entries, actor.portalAccess);
  const invoiceKeys = new Set(visibleRetidos.map((row) => row.invoiceKey));
  const scopedRetidos = actor.portalAccess.branchCodes !== null;
  const retidosPeriods = scopedRetidos ? retidos.periods.filter((period) => visibleRetidos.some((entry) => entry.month === period.month)).map((period) => {
    const entries = visibleRetidos.filter((entry) => entry.month === period.month);
    return { ...period, filename: "Base da filial", sourceRows: 0,
      invoiceCount: new Set(entries.map((entry) => entry.invoiceKey)).size,
      inssRows: entries.filter((entry) => entry.tributo === "INSS").length,
      inssAmount: entries.filter((entry) => entry.tributo === "INSS").reduce((total, entry) => total + entry.amount, 0) };
  }) : retidos.periods;
  const visibleGuides = scopedRetidos ? retidos.guides.flatMap((guide) => {
    const all = retidos.entries.filter((entry) => entry.month === guide.month);
    const total = (tax: "CSRF" | "IRRF") => all.filter((entry) => entry.tributo === tax).reduce((sum, entry) => sum + entry.amount, 0);
    if (guide.csrfAmount !== total("CSRF") || guide.irrfAmount !== total("IRRF")) return [];
    const owned = visibleRetidos.filter((entry) => entry.month === guide.month);
    const ownedTotal = (tax: "CSRF" | "IRRF") => owned.filter((entry) => entry.tributo === tax).reduce((sum, entry) => sum + entry.amount, 0);
    return [{ ...guide, filename: "Guia central conferida", csrfAmount: ownedTotal("CSRF"), irrfAmount: ownedTotal("IRRF") }];
  }) : retidos.guides;
  return <ToolboxDashboard key={initialArea} branches={visibleBranches}
    fiscal={{ ...fiscal, periods: visibleFiscalPeriods, summaries: visibleFiscalSummaries, balances: scopeByBranch(fiscal.balances, actor.portalAccess), spedResults: scopeByBranch(fiscal.spedResults, actor.portalAccess) }}
    agenda={{ ...agenda, steps: scopeByBranch(agenda.steps, actor.portalAccess), attachments: scopeByBranch(agenda.attachments, actor.portalAccess) }}
    keyCounts={keyCounts} retidos={{ ...retidos, scoped: scopedRetidos, periods: retidosPeriods, entries: visibleRetidos, guides: visibleGuides, issGuides: retidos.issGuides.filter((guide) => invoiceKeys.has(guide.invoiceKey)) }}
    parcelamentos={{ ...parcelamentos, rows: visibleParcelamentos, attachments: parcelamentos.attachments.filter((item) => visibleRowIds.has(item.rowId)) }}
    isOwner={actor.owner} canAccessFiscal={actor.fiscalAccess} canAccessCrm={actor.crmAccess} canAccessTransfers={actor.transfersAccess} canAccessOrderInvoice={actor.orderInvoiceAccess} canAccessXml={actor.xmlAccess} userEmail={actor.username} signOutPath={actor.signOutPath}
    initialArea={initialArea} canAccessAgenda={allowed.agenda} canAccessParcelamentos={allowed.parcelamentos} canAccessRetidos={allowed.retidos} />;
}

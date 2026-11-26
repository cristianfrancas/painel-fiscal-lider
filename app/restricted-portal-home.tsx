import type { ViewerSession } from "@/lib/viewer-auth";

export function RestrictedPortalHome({ viewer }: { viewer: ViewerSession }) {
  const links = [
    viewer.crmAccess && { href: "/crm", label: "CRM Gerencial" },
    viewer.fiscalAccess && { href: "/fiscal", label: "Apuração Fiscal" },
    viewer.transfersAccess && { href: "/transferencias", label: "Transferências" },
    viewer.portalAccess.modules.agenda && { href: "/toolbox?area=agenda", label: "Agenda Fiscal" },
    viewer.portalAccess.modules.parcelamentos && { href: "/toolbox?area=parcelamentos", label: "Parcelamentos" },
    viewer.portalAccess.modules.retidos && { href: "/toolbox?area=retidos", label: "Retidos Federais" },
    viewer.orderInvoiceAccess && { href: "/pedido-nf", label: "Pedido ↔ NF" },
    viewer.xmlAccess && { href: "/xml-recebidos", label: "XML Recebidos" },
  ].filter((item): item is { href: string; label: string } => Boolean(item));
  return <main className="site-container" style={{ paddingTop: 48, paddingBottom: 60 }}>
    <div className="brand-logo" style={{ marginBottom: 24 }}><img src="/lider-logo.png" alt="Líder Construção a seco" /></div>
    <h1 className="page-title">Painel Líder</h1>
    <p className="toolbox-muted" style={{ marginTop: 8 }}>Escolha uma das áreas disponíveis para sua conta.</p>
    <div className="portal-module-grid" style={{ marginTop: 28 }}>{links.map((item) => <a className="portal-module" href={item.href} key={item.href}><strong>{item.label}</strong></a>)}</div>
  </main>;
}

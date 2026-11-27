"use client";

import { useState } from "react";
import { AlertTriangle, ArrowLeftRight, BadgeDollarSign, CalendarDays, Calculator, ChartNoAxesCombined, FileCode2, FileSearch2, FileText, LockKeyhole, ReceiptText, UsersRound, Wallet } from "lucide-react";
import { PORTAL_MODULES, type PortalAccess } from "@/lib/portal-access";

const icons = {
  files: FileText, calculator: Calculator, adjustments: ChartNoAxesCombined,
  calendar: CalendarDays, alert: AlertTriangle, wallet: Wallet, receipt: ReceiptText,
  transfer: ArrowLeftRight, search: FileSearch2, users: UsersRound,
  chart: BadgeDollarSign, xml: FileCode2,
} as const;

export function PortalHome({ access, isOwner, username, signOutPath }: {
  access: PortalAccess; isOwner: boolean; username: string; signOutPath: string;
}) {
  const [signingOut, setSigningOut] = useState(false);
  const modules = PORTAL_MODULES.filter(({ key }) => key !== "modalidadesCrm" && access.modules[key]);

  async function signOut() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/viewer/logout", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Falha ao sair");
      window.location.assign("/entrar");
    } catch { setSigningOut(false); }
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[82px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Painel Líder</h1></div>
      <div className="flex flex-wrap items-center gap-3"><span className="header-date">{username}</span>{!isOwner && <a className="admin-link" href="/trocar-senha">Trocar senha</a>}{isOwner ? <a className="admin-link" href={signOutPath} target="_top">Sair</a> : <button className="admin-link" type="button" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? "Saindo…" : "Sair"}</button>}</div>
    </div></header>
    <main className="site-container pb-16 pt-9">
      <div className="mb-7"><p className="section-eyebrow">SUAS FUNÇÕES</p><h2 className="page-title">O que você quer acessar?</h2><p className="toolbox-muted mt-2">Escolha uma área. Os cards mostram apenas as funções liberadas para sua conta.</p></div>
      {modules.length ? <div className="portal-module-grid">{modules.map(({ key, href, label, description, icon }) => {
        const Icon = icons[icon];
        return <a href={href} className="portal-module" key={key}><Icon size={25} aria-hidden="true" /><strong>{label}</strong><span>{description}</span></a>;
      })}{isOwner && <a href="/toolbox?area=chaves" className="portal-module"><FileCode2 size={25} aria-hidden="true" /><strong>Correção SPED</strong><span>Chaves fiscais e arquivo corrigido</span></a>}{isOwner && <a href="/admin" className="portal-module"><LockKeyhole size={25} aria-hidden="true" /><strong>Administração</strong><span>Importações e controle de acesso</span></a>}</div> : <p className="storage-warning">Nenhuma função está liberada para sua conta. Solicite acesso ao administrador.</p>}
      {!isOwner && access.branchCodes !== null && <p className="toolbox-muted mt-6">Filiais permitidas: {access.branchCodes.length ? access.branchCodes.join(", ") : "nenhuma"}.</p>}
    </main>
  </div>;
}

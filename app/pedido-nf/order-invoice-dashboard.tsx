"use client";

import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import type { FiscalActor } from "@/lib/fiscal-access";
import { OrderInvoicePanel } from "./order-invoice-panel";

export function OrderInvoiceDashboard({ branches, year, actor }: { branches: Record<string, string>; year: number; actor: FiscalActor }) {
  const [signingOut, setSigningOut] = useState(false);

  async function signOutViewer() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/viewer/logout", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Não foi possível sair.");
      window.location.assign("/entrar");
    } catch { setSigningOut(false); }
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Pedido ↔ NF</h1></div>
      <nav aria-label="Navegação"><a href="/" className="admin-link">Voltar ao início</a></nav>
    </div></header>
    <main className="site-container space-y-5 pb-16 pt-7"><div><p className="section-eyebrow">CONSULTA RÁPIDA · {year}</p><h2 className="page-title">Pedido ↔ Nota fiscal</h2><p className="toolbox-muted mt-1">Localize o pedido de uma nota ou as notas de um pedido, escolhendo a filial.</p></div><OrderInvoicePanel branches={branches} year={year} /></main>
  </div>;
}

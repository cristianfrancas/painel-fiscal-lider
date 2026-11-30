"use client";

import { useState } from "react";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";

const integer = new Intl.NumberFormat("pt-BR");

export function SftApiUpdate() {
  const [month, setMonth] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function update() {
    if (busy || !month || !username.trim() || !password) return;
    setBusy(true);
    setFeedback(null);
    let totalRows = 0;
    const runId = crypto.randomUUID();
    try {
      for (const [index, branch] of fiscalBookBranches.entries()) {
        setProgress(`Consultando filial ${branch} (${index + 1} de ${fiscalBookBranches.length}) · ${integer.format(totalRows)} linhas recebidas`);
        const response = await fetch("/api/sft-api/delegated", {
          method: "POST", credentials: "same-origin", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ month, branch, runId, username: username.trim(), password }),
        });
        const result = await response.json() as { rows?: number; error?: string };
        if (!response.ok || typeof result.rows !== "number") throw new Error(`${branch}: ${result.error || "Falha na consulta da filial."}`);
        totalRows += result.rows;
      }
      setProgress(`Aplicando ${integer.format(totalRows)} linhas ao painel…`);
      const response = await fetch("/api/sft-api/delegated", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, branch: "commit", runId }),
      });
      const result = await response.json() as { rows?: number; documents?: number; fiscalRows?: number; error?: string };
      if (!response.ok || typeof result.rows !== "number") throw new Error(result.error || "Não foi possível aplicar os dados da API.");
      setFeedback({ ok: true, text: `${integer.format(result.rows)} linhas atualizadas nas ${fiscalBookBranches.length} filiais. ${integer.format(result.documents ?? 0)} NFs canceladas processadas e ${integer.format(result.fiscalRows ?? 0)} linhas de apuração atualizadas.` });
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : "Falha na atualização. Nenhum dado foi alterado." });
    } finally {
      setPassword("");
      setProgress("");
      setBusy(false);
    }
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Atualizar SFT pela API</h1></div>
      <a className="admin-link" href="/">Voltar ao início</a>
    </div></header>
    <main className="site-container pb-16 pt-7">
      <section className="surface-card admin-upload-card">
        <div><p className="section-eyebrow">PROTHEUS · CONSULTA POR FILIAL</p><h2 className="page-title">Atualizar SFT pela API</h2>
          <p>Escolha o mês de entrada e informe seu próprio acesso ao Protheus. A atualização consulta as 12 filiais e alimenta Cancelamentos, Apuração Fiscal, Erro de Modalidade e Transferências pelas regras atuais. Mantenha esta página aberta até terminar.</p>
          <p className="surface-note">Esta permissão atualiza todas as filiais do painel. A senha é usada apenas nesta execução e apagada do formulário ao terminar.</p>
        </div>
        <form className="upload-controls sft-api-controls" onSubmit={(event) => { event.preventDefault(); void update(); }}>
          <label>Mês <input type="month" required value={month} onChange={(event) => setMonth(event.target.value)} disabled={busy} /></label>
          <label>Usuário Protheus <input type="text" required autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} disabled={busy} /></label>
          <label>Senha Protheus <input type="password" required autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
          <button type="submit" className="primary-button" disabled={busy || !month || !username.trim() || !password}>{busy ? "Consultando…" : "Atualizar pela API"}</button>
        </form>
        {progress && <p className="surface-note" role="status">{progress}</p>}
        {feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
      </section>
    </main>
  </div>;
}

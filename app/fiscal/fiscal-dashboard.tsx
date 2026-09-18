"use client";

import { useMemo, useState } from "react";
import { FileDown, LockKeyhole, Save } from "lucide-react";
import { brl, integer, monthLabel } from "@/lib/dashboard";
import type { FiscalBalance, FiscalPeriod } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";

type Props = {
  summaries: FiscalSummary[];
  periods: FiscalPeriod[];
  balances: FiscalBalance[];
  branches: Record<string, string>;
  storageAvailable: boolean;
  userEmail: string;
  signOutPath: string;
};

function currency(cents: number): string { return brl.format(cents / 100); }
function inputAmount(cents: number): string { return (cents / 100).toFixed(2).replace(".", ","); }
function csvCell(value: string | number): string {
  const text = String(value);
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function FiscalDashboard({ summaries, periods, balances, branches, storageAvailable, userEmail, signOutPath }: Props) {
  const [month, setMonth] = useState(periods[0]?.month ?? "");
  const [filial, setFilial] = useState("all");
  const [balanceList, setBalanceList] = useState(balances);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const period = periods.find((item) => item.month === month);
  const monthRows = useMemo(() => summaries.filter((item) => item.month === month), [summaries, month]);
  const branchCodes = [...new Set(monthRows.map((item) => item.filial))].sort();
  const branchRows = branchCodes.map((code) => {
    const rows = monthRows.filter((item) => item.filial === code);
    const entradas = rows.filter((item) => item.direction === "Entradas");
    const saidas = rows.filter((item) => item.direction === "Saídas");
    const sum = (group: FiscalSummary[], field: "accounting" | "icms" | "icmsComplement") => group.reduce((total, item) => total + item[field], 0);
    const saldo = balanceList.find((item) => item.month === month && item.filial === code)?.amount;
    const icmsEntrada = sum(entradas, "icms");
    const icmsSaida = sum(saidas, "icms");
    const difal = sum(entradas, "icmsComplement");
    return { code, name: branches[code] ?? code, entradas: sum(entradas, "accounting"), saidas: sum(saidas, "accounting"), icmsEntrada, icmsSaida, difal, saldo,
      resultado: saldo === undefined ? null : saldo + icmsEntrada - icmsSaida - difal };
  });
  const details = monthRows.filter((item) => filial === "all" || item.filial === filial);

  async function saveBalance(code: string) {
    const amount = (drafts[code] ?? "").trim();
    if (!/^-?\d{1,12}(?:,\d{1,2})?$/.test(amount)) { setError("Informe o saldo anterior em reais, por exemplo 2834,32. Use 0,00 se não houver saldo."); return; }
    setSaving(code); setError(""); setFeedback("");
    try {
      const response = await fetch("/api/fiscal/balance", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ month, filial: code, amount }), credentials: "same-origin" });
      const result = await response.json() as { ok?: boolean; amount?: number; error?: string };
      if (!response.ok || !result.ok || result.amount === undefined) throw new Error(result.error ?? "Não foi possível salvar.");
      setBalanceList((items) => [...items.filter((item) => !(item.month === month && item.filial === code)), { month, filial: code, amount: result.amount! }]);
      setDrafts((items) => { const copy = { ...items }; delete copy[code]; return copy; });
      setFeedback(`Saldo anterior de ${branches[code]} salvo para ${monthLabel(month)}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar."); }
    finally { setSaving(null); }
  }

  function exportDetails() {
    const headings = ["Mês", "Filial", "Tipo", "CFOP", "Linhas", "Vlr Contábil", "Base ICMS", "Valor ICMS", "Vlr Isen ICM", "Vlr Out ICMS", "Vlr ICMS Com", "Vlr Base IPI", "Valor IPI"];
    const rows = details.map((row) => [row.month, `${row.filial} ${branches[row.filial] ?? ""}`, row.direction, row.cfop, row.lines,
      row.accounting, row.icmsBase, row.icms, row.icmsExempt, row.icmsOther, row.icmsComplement, row.ipiBase, row.ipi]
      .map((value, index) => index >= 5 ? (Number(value) / 100).toFixed(2).replace(".", ",") : value));
    const csv = "\uFEFF" + [headings, ...rows].map((row) => row.map(csvCell).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `apuracao_fiscal_${month}${filial === "all" ? "" : `_${filial}`}.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Apuração Fiscal</h1></div>
      <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a href="/" className="admin-link">Cancelamentos</a><a href="/fiscal" className="admin-link" aria-current="page">Apuração Fiscal</a><a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a><a href={signOutPath} target="_top" className="admin-link">Sair</a></div>
    </div></header>
    <main className="site-container space-y-5 pb-16 pt-7">
      <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">SOMENTE ADMINISTRADOR</p><h2 className="page-title">Apuração Fiscal</h2><p className="surface-note">Resumo mensal por filial e código fiscal, conforme o modelo da planilha.</p></div></div>
      {!storageAvailable && <p className="storage-warning" role="alert">A base da apuração está indisponível. Tente novamente mais tarde.</p>}
      {storageAvailable && !periods.length && <section className="surface-card"><h3>Nenhum mês apurado</h3><p>Envie uma SFT mensal em Administração. As linhas sem data de cancelamento e fora da série R formarão a apuração.</p><a className="primary-button mt-4 inline-flex" href="/admin">Adicionar SFT</a></section>}
      {periods.length > 0 && <>
        <section className="surface-card"><div className="flex flex-wrap items-end gap-4"><div><label className="filter-label" htmlFor="fiscal-month">Mês de entrada</label><select id="fiscal-month" value={month} onChange={(event) => { setMonth(event.target.value); setFilial("all"); setFeedback(""); setError(""); }} className="clear-input"><option value="">Selecione</option>{periods.map((item) => <option key={item.month} value={item.month}>{monthLabel(item.month)}</option>)}</select></div><div><label className="filter-label" htmlFor="fiscal-branch">Filial</label><select id="fiscal-branch" value={filial} onChange={(event) => setFilial(event.target.value)} className="clear-input"><option value="all">Todas as filiais</option>{branchCodes.map((code) => <option key={code} value={code}>{code} · {branches[code]}</option>)}</select></div><p className="surface-note">{period ? `${integer.format(period.rows)} linhas · ${period.filename} · enviado em ${new Date(period.importedAt).toLocaleString("pt-BR")}` : ""}</p></div></section>
        {feedback && <p className="upload-success" role="status">{feedback}</p>}{error && <p className="upload-error" role="alert">{error}</p>}
        <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">ICMS POR FILIAL</p><h3>Créditos, débitos e saldo</h3></div></div><p className="surface-note mb-4">Saldo calculado = saldo anterior + ICMS das entradas − ICMS das saídas − Vlr ICMS Com das entradas (DIFAL no modelo). Resultado positivo: a recuperar; negativo: a recolher. Informe o saldo anterior de cada filial; ele não vem na SFT.</p>
          <div className="admin-table-scroll"><table className="w-full min-w-[1080px] text-sm"><thead><tr className="border-b text-left"><th className="p-3">Filial</th><th className="p-3 text-right">Entradas</th><th className="p-3 text-right">Saídas</th><th className="p-3 text-right">ICMS entradas</th><th className="p-3 text-right">ICMS saídas</th><th className="p-3 text-right">DIFAL</th><th className="p-3">Saldo anterior (R$)</th><th className="p-3 text-right">Resultado</th></tr></thead><tbody>{branchRows.filter((row) => filial === "all" || row.code === filial).map((row) => <tr key={row.code} className="border-b"><td className="p-3 font-semibold">{row.code} · {row.name}</td><td className="p-3 text-right">{currency(row.entradas)}</td><td className="p-3 text-right">{currency(row.saidas)}</td><td className="p-3 text-right">{currency(row.icmsEntrada)}</td><td className="p-3 text-right">{currency(row.icmsSaida)}</td><td className="p-3 text-right">{currency(row.difal)}</td><td className="p-3"><div className="flex items-center gap-2"><input aria-label={`Saldo anterior ${row.name}`} className="clear-input w-28" value={drafts[row.code] ?? (row.saldo === undefined ? "" : inputAmount(row.saldo))} onChange={(event) => setDrafts((items) => ({ ...items, [row.code]: event.target.value }))} placeholder="0,00" inputMode="decimal" /><button type="button" className="text-button" onClick={() => void saveBalance(row.code)} disabled={saving !== null} title="Salvar saldo anterior"><Save size={17} /></button></div></td><td className="p-3 text-right font-semibold">{row.resultado === null ? "Pendente" : <><span>{currency(row.resultado)}</span><small className="block font-normal">{row.resultado >= 0 ? "A recuperar" : "A recolher"}</small></>}</td></tr>)}</tbody></table></div>
        </section>
        <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">DETALHAMENTO</p><h3>Por filial e CFOP</h3></div><button type="button" onClick={exportDetails} className="primary-button" disabled={!details.length}><FileDown size={16} /> Exportar CSV</button></div><div className="admin-table-scroll"><table className="w-full min-w-[1120px] text-sm"><thead><tr className="border-b text-left">{["Filial", "Tipo", "CFOP", "Linhas", "Vlr Contábil", "Base ICMS", "Valor ICMS", "Isen ICMS", "Out ICMS", "ICMS Com", "Base IPI", "Valor IPI"].map((label) => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{details.map((row) => <tr key={`${row.filial}-${row.direction}-${row.cfop}`} className="border-b"><td className="p-3">{row.filial} · {branches[row.filial]}</td><td className="p-3">{row.direction}</td><td className="p-3 font-semibold">{row.cfop}</td><td className="p-3">{integer.format(row.lines)}</td>{[row.accounting, row.icmsBase, row.icms, row.icmsExempt, row.icmsOther, row.icmsComplement, row.ipiBase, row.ipi].map((value, index) => <td key={index} className="p-3 whitespace-nowrap">{currency(value)}</td>)}</tr>)}</tbody></table></div></section>
      </>}
    </main>
  </div>;
}

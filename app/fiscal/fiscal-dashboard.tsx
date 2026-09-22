"use client";

import { Fragment, useMemo, useState } from "react";
import { FileDown, LockKeyhole, Save } from "lucide-react";
import { brl, integer, monthLabel } from "@/lib/dashboard";
import type { FiscalBalance, FiscalPeriod } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";
import { FiscalLinesPanel } from "./fiscal-lines-panel";

type Props = {
  summaries: FiscalSummary[];
  periods: FiscalPeriod[];
  balances: FiscalBalance[];
  branches: Record<string, string>;
  storageAvailable: boolean;
  userEmail: string;
  isOwner: boolean;
  signOutPath: string;
};

function currency(cents: number): string { return brl.format(cents / 100); }
function inputAmount(cents: number): string { return (cents / 100).toFixed(2).replace(".", ","); }
function csvCell(value: string | number): string {
  const text = String(value);
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

type FiscalTotals = Pick<FiscalSummary, "lines" | "accounting" | "icmsBase" | "icms" | "icmsExempt" | "icmsOther" | "icmsComplement" | "ipiBase" | "ipi">;

function fiscalTotals(rows: FiscalSummary[]): FiscalTotals {
  return rows.reduce<FiscalTotals>((total, row) => ({
    lines: total.lines + row.lines,
    accounting: total.accounting + row.accounting,
    icmsBase: total.icmsBase + row.icmsBase,
    icms: total.icms + row.icms,
    icmsExempt: total.icmsExempt + row.icmsExempt,
    icmsOther: total.icmsOther + row.icmsOther,
    icmsComplement: total.icmsComplement + row.icmsComplement,
    ipiBase: total.ipiBase + row.ipiBase,
    ipi: total.ipi + row.ipi,
  }), { lines: 0, accounting: 0, icmsBase: 0, icms: 0, icmsExempt: 0, icmsOther: 0, icmsComplement: 0, ipiBase: 0, ipi: 0 });
}

function moneyCells(values: number[]) {
  return values.map((value, index) => <td key={index} className="whitespace-nowrap p-3 text-right tabular-nums">{currency(value)}</td>);
}

export function FiscalDashboard({ summaries, periods, balances, branches, storageAvailable, userEmail, isOwner, signOutPath }: Props) {
  const [month, setMonth] = useState(periods[0]?.month ?? "");
  const [filial, setFilial] = useState("all");
  const [balanceList, setBalanceList] = useState(balances);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const period = periods.find((item) => item.month === month);
  const monthRows = useMemo(() => summaries.filter((item) => item.month === month), [summaries, month]);
  const branchCodes = [...new Set(monthRows.map((item) => item.filial))].sort();
  const cfops = [...new Set(monthRows.map((item) => item.cfop))].sort();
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
  const detailBranches = branchCodes.filter((code) => filial === "all" || filial === code).map((code) => ({
    code,
    name: branches[code] ?? code,
    entradas: monthRows.filter((item) => item.filial === code && item.direction === "Entradas").sort((a, b) => a.cfop.localeCompare(b.cfop)),
    saidas: monthRows.filter((item) => item.filial === code && item.direction === "Saídas").sort((a, b) => a.cfop.localeCompare(b.cfop)),
  }));
  const consolidated = branchRows.reduce((total, row) => ({
    entradas: total.entradas + row.entradas,
    saidas: total.saidas + row.saidas,
    icmsEntrada: total.icmsEntrada + row.icmsEntrada,
    icmsSaida: total.icmsSaida + row.icmsSaida,
    difal: total.difal + row.difal,
    saldo: total.saldo + (row.saldo ?? 0),
    resultado: total.resultado + (row.resultado ?? 0),
    pending: total.pending + (row.resultado === null ? 1 : 0),
  }), { entradas: 0, saidas: 0, icmsEntrada: 0, icmsSaida: 0, difal: 0, saldo: 0, resultado: 0, pending: 0 });

  async function signOutViewer() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/viewer/logout", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Não foi possível sair.");
      window.location.assign("/entrar");
    } catch {
      setError("Não foi possível sair. Tente novamente.");
      setSigningOut(false);
    }
  }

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
      <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a href="/" className="admin-link">Cancelamentos</a><a href="/fiscal" className="admin-link" aria-current="page">Apuração Fiscal</a>{isOwner && <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a>}{isOwner ? <a href={signOutPath} target="_top" className="admin-link">Sair</a> : <button type="button" className="admin-link" onClick={() => void signOutViewer()} disabled={signingOut}>{signingOut ? "Saindo…" : "Sair"}</button>}</div>
    </div></header>
    <main className="site-container space-y-5 pb-16 pt-7">
      <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ACESSO AUTORIZADO</p><h2 className="page-title">Apuração Fiscal</h2><p className="surface-note">Resumo mensal por filial e código fiscal, conforme o modelo da planilha.</p></div></div>
      {!storageAvailable && <p className="storage-warning" role="alert">A base da apuração está indisponível. Tente novamente mais tarde.</p>}
      {storageAvailable && !periods.length && <section className="surface-card"><h3>Nenhum mês apurado</h3><p>{isOwner ? "Envie uma SFT mensal em Administração. As linhas sem data de cancelamento e fora da série R formarão a apuração." : "Aguarde a importação da apuração pelo administrador."}</p>{isOwner && <a className="primary-button mt-4 inline-flex" href="/admin">Adicionar SFT</a>}</section>}
      {periods.length > 0 && <>
        <section className="surface-card"><div className="flex flex-wrap items-end gap-4"><div><label className="filter-label" htmlFor="fiscal-month">Mês de entrada</label><select id="fiscal-month" value={month} onChange={(event) => { setMonth(event.target.value); setFilial("all"); setFeedback(""); setError(""); }} className="clear-input"><option value="">Selecione</option>{periods.map((item) => <option key={item.month} value={item.month}>{monthLabel(item.month)}</option>)}</select></div><div><label className="filter-label" htmlFor="fiscal-branch">Filial</label><select id="fiscal-branch" value={filial} onChange={(event) => setFilial(event.target.value)} className="clear-input"><option value="all">Todas as filiais</option>{branchCodes.map((code) => <option key={code} value={code}>{code} · {branches[code]}</option>)}</select></div><p className="surface-note">{period ? `${integer.format(period.rows)} linhas · ${period.filename} · enviado em ${new Date(period.importedAt).toLocaleString("pt-BR")}` : ""}</p></div></section>
        {feedback && <p className="upload-success" role="status">{feedback}</p>}{error && <p className="upload-error" role="alert">{error}</p>}
        <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">ICMS POR FILIAL</p><h3>Créditos, débitos e saldo</h3></div></div><p className="surface-note mb-4">Saldo calculado = saldo anterior + ICMS das entradas − ICMS das saídas − Vlr ICMS Com das entradas (DIFAL no modelo). Resultado positivo: a recuperar; negativo: a recolher. Informe o saldo anterior de cada filial; ele não vem na SFT.</p>
          <div className="mb-5 grid gap-3 rounded-xl border border-[#9fb4d0] bg-[#eaf1fa] p-4 text-[#15253e] sm:grid-cols-[1fr_auto] sm:items-center dark:border-[#496584] dark:bg-[#243a58] dark:text-white"><div><p className="section-eyebrow">RESULTADO CONSOLIDADO · TODAS AS FILIAIS</p><p className="mt-1 text-sm">Soma do saldo anterior e dos créditos, menos débitos e DIFAL de todas as filiais.</p></div><div className="text-left sm:text-right">{consolidated.pending ? <><strong className="text-xl">Pendente</strong><small className="block">Informe o saldo anterior de {integer.format(consolidated.pending)} filial(is)</small></> : <><strong className="text-2xl">{currency(consolidated.resultado)}</strong><small className="block">{consolidated.resultado >= 0 ? "ICMS a recuperar" : "ICMS a recolher"}</small></>}</div></div>
          <div className="admin-table-scroll"><table className="w-full min-w-[1080px] text-sm"><thead><tr className="border-b text-left"><th className="p-3">Filial</th><th className="p-3 text-right">Entradas</th><th className="p-3 text-right">Saídas</th><th className="p-3 text-right">ICMS entradas</th><th className="p-3 text-right">ICMS saídas</th><th className="p-3 text-right">DIFAL</th><th className="p-3">Saldo anterior (R$)</th><th className="p-3 text-right">Resultado</th></tr></thead><tbody>{branchRows.filter((row) => filial === "all" || row.code === filial).map((row) => <tr key={row.code} className="border-b"><td className="p-3 font-semibold">{row.code} · {row.name}</td><td className="p-3 text-right">{currency(row.entradas)}</td><td className="p-3 text-right">{currency(row.saidas)}</td><td className="p-3 text-right">{currency(row.icmsEntrada)}</td><td className="p-3 text-right">{currency(row.icmsSaida)}</td><td className="p-3 text-right">{currency(row.difal)}</td><td className="p-3">{isOwner ? <div className="flex items-center gap-2"><input aria-label={`Saldo anterior ${row.name}`} className="clear-input w-28" value={drafts[row.code] ?? (row.saldo === undefined ? "" : inputAmount(row.saldo))} onChange={(event) => setDrafts((items) => ({ ...items, [row.code]: event.target.value }))} placeholder="0,00" inputMode="decimal" /><button type="button" className="text-button" onClick={() => void saveBalance(row.code)} disabled={saving !== null} title="Salvar saldo anterior"><Save size={17} /></button></div> : (row.saldo === undefined ? "Não informado" : currency(row.saldo))}</td><td className="p-3 text-right font-semibold">{row.resultado === null ? "Pendente" : <><span>{currency(row.resultado)}</span><small className="block font-normal">{row.resultado >= 0 ? "A recuperar" : "A recolher"}</small></>}</td></tr>)}</tbody></table></div>
        </section>
        <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">DETALHAMENTO</p><h3>Entradas e saídas por filial e CFOP</h3></div><button type="button" onClick={exportDetails} className="primary-button" disabled={!details.length}><FileDown size={16} /> Exportar CSV</button></div><div className="admin-table-scroll"><table className="w-full min-w-[1220px] text-sm"><thead><tr className="border-b bg-[#dcecf9] text-left text-[#15253e] dark:bg-[#294563] dark:text-white">{["Filial", "Cod. Fiscal2", "Cod. Fiscal", "Linhas", "Vlr Contábil", "Base ICMS", "Valor ICMS", "Vlr Isen ICM", "Vlr Out ICMS", "Vlr ICMS Com", "Vlr Base IPI", "Valor IPI"].map((label, index) => <th key={label} className={`p-3 ${index >= 3 ? "text-right" : ""}`}>{label}</th>)}</tr></thead><tbody>{detailBranches.map((branch) => <Fragment key={branch.code}>
            <tr className="bg-[#18365f] text-white"><th colSpan={12} className="p-3 text-left text-sm font-bold">{branch.code} · {branch.name}</th></tr>
            {([ ["Entradas", branch.entradas], ["Saídas", branch.saidas] ] as const).map(([direction, rows]) => {
              const total = fiscalTotals(rows);
              return <Fragment key={direction}>{rows.map((row, rowIndex) => <tr key={`${row.filial}-${row.direction}-${row.cfop}`} className="border-b"><td className="p-3">{rowIndex === 0 ? branch.code : ""}</td><td className="p-3 font-medium">{rowIndex === 0 ? direction : ""}</td><td className="p-3 font-semibold">{row.cfop}</td><td className="p-3 text-right tabular-nums">{integer.format(row.lines)}</td>{moneyCells([row.accounting, row.icmsBase, row.icms, row.icmsExempt, row.icmsOther, row.icmsComplement, row.ipiBase, row.ipi])}</tr>)}
                <tr className="border-y border-amber-300 bg-amber-100 font-bold text-[#15253e] dark:bg-amber-300"><td className="p-3"></td><td className="p-3" colSpan={2}>{direction} Total</td><td className="p-3 text-right tabular-nums">{integer.format(total.lines)}</td>{moneyCells([total.accounting, total.icmsBase, total.icms, total.icmsExempt, total.icmsOther, total.icmsComplement, total.ipiBase, total.ipi])}</tr>
              </Fragment>;
            })}
          </Fragment>)}</tbody></table></div></section>
        <FiscalLinesPanel key={month} month={month} branches={branches} branchCodes={branchCodes} cfops={cfops} isOwner={isOwner} />
      </>}
    </main>
  </div>;
}

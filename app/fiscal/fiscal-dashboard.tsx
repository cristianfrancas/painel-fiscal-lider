"use client";

import { Fragment, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, FileDown, LockKeyhole, Save } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { brl, integer, monthLabel } from "@/lib/dashboard";
import type { FiscalBalance, FiscalPeriod, SpedResult } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";
import type { AgendaAttachment, AgendaPeriod, AgendaStep } from "@/lib/fiscal-agenda";
import { ToolboxDashboard } from "@/app/toolbox/toolbox-dashboard";
import { FiscalLinesPanel } from "./fiscal-lines-panel";
import { FiscalAdjustmentsPanel } from "./fiscal-adjustments-panel";
import { SpedPanel } from "./sped-panel";

type Props = {
  summaries: FiscalSummary[];
  periods: FiscalPeriod[];
  balances: FiscalBalance[];
  spedResults: SpedResult[];
  agendaSteps: AgendaStep[];
  agendaData: { closures: AgendaPeriod[]; steps: AgendaStep[]; attachments: AgendaAttachment[]; storageAvailable: boolean };
  keyCounts: Record<string, number> | null;
  completedMonths: string[];
  branches: Record<string, string>;
  storageAvailable: boolean;
  userEmail: string;
  isOwner: boolean;
  canAdjust: boolean;
  canViewFiscal: boolean;
  canViewAgenda: boolean;
  canAccessToolbox: boolean;
  canAccessCrm: boolean;
  canAccessTransfers: boolean;
  canAccessOrderInvoice: boolean;
  canAccessXml: boolean;
  signOutPath: string;
  initialTab: "apuracao" | "sped" | "ajustes" | "agenda" | "chaves";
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

export function FiscalDashboard({ summaries, periods, balances, spedResults, agendaSteps, agendaData, keyCounts, completedMonths, branches, storageAvailable, userEmail, isOwner, canAdjust, canViewFiscal, canViewAgenda, canAccessToolbox, canAccessCrm, canAccessTransfers, canAccessOrderInvoice, canAccessXml, signOutPath, initialTab }: Props) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [month, setMonth] = useState(periods[0]?.month ?? "");
  const [filial, setFilial] = useState("all");
  const [balanceList, setBalanceList] = useState(balances);
  const [spedList, setSpedList] = useState(spedResults);
  const [guideSteps, setGuideSteps] = useState(agendaSteps);
  const [exportReadyMonths, setExportReadyMonths] = useState(completedMonths);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [pendingCfopAlerts, setPendingCfopAlerts] = useState<number | null>(null);
  const updatePendingCfopAlerts = useCallback((count: number) => setPendingCfopAlerts(count), []);
  const period = periods.find((item) => item.month === month);
  const monthRows = useMemo(() => summaries.filter((item) => item.month === month), [summaries, month]);
  const branchCodes = [...new Set(monthRows.map((item) => item.filial))].sort();
  const cfops = [...new Set(monthRows.map((item) => item.cfop))].sort();
  const branchRows = branchCodes.map((code) => {
    const rows = monthRows.filter((item) => item.filial === code);
    const entradas = rows.filter((item) => item.direction === "Entradas");
    const saidas = rows.filter((item) => item.direction === "Saídas");
    const sum = (group: FiscalSummary[], field: "accounting" | "icms" | "icmsComplement") => group.reduce((total, item) => total + item[field], 0);
    const balance = balanceList.find((item) => item.month === month && item.filial === code);
    const saldo = balance?.amount;
    const icmsEntrada = sum(entradas, "icms");
    const icmsSaida = sum(saidas, "icms");
    const difal = sum(entradas, "icmsComplement");
    const result = saldo === undefined ? null : saldo + icmsEntrada - icmsSaida - difal;
    const sped = spedList.find((item) => item.month === month && item.filial === code);
    const spedValue = sped ? sped.credit - sped.payable : null;
    return { code, name: branches[code] ?? code, entradas: sum(entradas, "accounting"), saidas: sum(saidas, "accounting"), icmsEntrada, icmsSaida, difal, saldo,
      balanceSource: balance?.source, previousMonth: balance?.previousMonth,
      resultado: result, spedValue, spedMatches: result !== null && spedValue !== null && result === spedValue };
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
    sped: total.sped + (row.spedValue ?? 0),
    spedPending: total.spedPending + (row.spedValue === null ? 1 : 0),
    spedDivergent: total.spedDivergent + (row.resultado !== null && row.spedValue !== null && !row.spedMatches ? 1 : 0),
  }), { entradas: 0, saidas: 0, icmsEntrada: 0, icmsSaida: 0, difal: 0, saldo: 0, resultado: 0, pending: 0, sped: 0, spedPending: 0, spedDivergent: 0 });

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
      setGuideSteps((items) => items.filter((item) => !(item.month === month && item.filial === code)));
      setExportReadyMonths((items) => items.filter((item) => item !== month));
      setDrafts((items) => { const copy = { ...items }; delete copy[code]; return copy; });
      setFeedback(`Saldo anterior de ${branches[code]} salvo para ${monthLabel(month)}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar."); }
    finally { setSaving(null); }
  }

  function balanceControl(row: (typeof branchRows)[number]) {
    if (row.balanceSource === "automatic") return <div>
      <strong>{currency(row.saldo ?? 0)}</strong>
      <small className="block surface-note">Automático · {row.previousMonth ? monthLabel(row.previousMonth) : "mês anterior"}</small>
    </div>;
    if (!isOwner) return row.saldo === undefined ? "Não informado" : currency(row.saldo);
    return <div className="flex items-center gap-2">
      <input aria-label={`Saldo anterior ${row.name}`} className="clear-input w-28"
        value={drafts[row.code] ?? (row.saldo === undefined ? "" : inputAmount(row.saldo))}
        onChange={(event) => setDrafts((items) => ({ ...items, [row.code]: event.target.value }))}
        placeholder="0,00" inputMode="decimal" />
      <button type="button" className="text-button" onClick={() => void saveBalance(row.code)}
        disabled={saving !== null} title="Salvar saldo anterior"><Save size={17} /></button>
    </div>;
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
      <nav aria-label="Navegação"><Link href="/" className="admin-link" onClick={(event) => { event.preventDefault(); window.location.assign("/"); }}>Voltar ao início</Link></nav>
    </div></header>
    <main className="site-container pb-16 pt-7">
      <Tabs value={activeTab} onValueChange={(tab) => setActiveTab(tab as Props["initialTab"])} className="gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ACESSO AUTORIZADO</p><h2 className="page-title">Apuração Fiscal</h2><p className="surface-note">Resumo mensal, detalhamento e conferência com o SPED.</p></div><div className="max-w-full overflow-x-auto pb-1"><TabsList variant="line" className="public-tabs">{canViewFiscal && <><TabsTrigger value="apuracao">Apuração</TabsTrigger><TabsTrigger value="sped">SPED</TabsTrigger></>}{canAdjust && <TabsTrigger value="ajustes">Ajustes Fiscais</TabsTrigger>}{canViewAgenda && <TabsTrigger value="agenda">Agenda Fiscal</TabsTrigger>}{isOwner && <TabsTrigger value="chaves">Correção SPED</TabsTrigger>}</TabsList></div></div>
        {(canViewFiscal || canAdjust) && !storageAvailable && <p className="storage-warning" role="alert">A base da apuração está indisponível. Tente novamente mais tarde.</p>}
        {(canViewFiscal || canAdjust) && storageAvailable && !periods.length && <section className="surface-card"><h3>Nenhum mês apurado</h3><p>{isOwner ? "Envie uma SFT mensal em Administração. As linhas sem data de cancelamento e fora da série R formarão a apuração." : "Aguarde a importação da apuração pelo administrador."}</p>{isOwner && <a className="primary-button mt-4 inline-flex" href="/admin">Adicionar SFT</a>}</section>}
        {periods.length > 0 && <>
          {(canViewFiscal || canAdjust) && (activeTab === "apuracao" || activeTab === "sped" || activeTab === "ajustes") && <section className="surface-card"><div className="flex flex-wrap items-end gap-4"><div><label className="filter-label" htmlFor="fiscal-month">Mês de entrada</label><select id="fiscal-month" value={month} onChange={(event) => { setMonth(event.target.value); setFilial("all"); setFeedback(""); setError(""); setPendingCfopAlerts(null); }} className="clear-input"><option value="">Selecione</option>{periods.map((item) => <option key={item.month} value={item.month}>{monthLabel(item.month)}</option>)}</select></div><div><label className="filter-label" htmlFor="fiscal-branch">Filial</label><select id="fiscal-branch" value={filial} onChange={(event) => setFilial(event.target.value)} className="clear-input"><option value="all">Todas as filiais</option>{branchCodes.map((code) => <option key={code} value={code}>{code} · {branches[code]}</option>)}</select></div><p className="surface-note">{period ? `${integer.format(period.rows)} linhas · ${period.filename} · enviado em ${new Date(period.importedAt).toLocaleString("pt-BR")}` : ""}</p></div></section>}
          {canViewFiscal && <TabsContent value="apuracao" className="space-y-5">
            {feedback && <p className="upload-success" role="status">{feedback}</p>}{error && <p className="upload-error" role="alert">{error}</p>}
            {pendingCfopAlerts !== null && pendingCfopAlerts > 0 && <a href="#cfop-alertas" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400 bg-amber-100 p-4 font-semibold text-amber-950 dark:bg-amber-900/40 dark:text-amber-100"><AlertTriangle size={20} /> {integer.format(pendingCfopAlerts)} linha(s) com possível divergência de CFOP e ICMS. Revisar no Detalhamento Geral.</a>}
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">ICMS POR FILIAL</p><h3>Créditos, débitos e saldo</h3></div>{exportReadyMonths.includes(month) ? <a className="primary-button inline-flex items-center gap-2" href={`/api/fiscal/export?month=${encodeURIComponent(month)}`}><FileDown size={16} /> Exportar planilha do mês</a> : <button type="button" className="primary-button inline-flex items-center gap-2" disabled title="Disponível quando todas as filiais deste mês estiverem concluídas na Agenda Fiscal"><FileDown size={16} /> Exportar planilha do mês</button>}</div><p className="surface-note mb-4">Saldo calculado = saldo anterior + ICMS das entradas − ICMS das saídas − Vlr ICMS Com das entradas (DIFAL no modelo). Resultado positivo: a recuperar; negativo: a recolher. O crédito apurado no mês anterior é levado automaticamente para o próximo; se houve ICMS a recolher, o próximo saldo anterior é zero. Meses sem apuração anterior na base exigem preenchimento manual. Saldos já registrados são preservados. A planilha mensal traz Entradas, Saídas e ICMS a pagar por filial quando a Agenda estiver concluída.</p>
              <div className="mb-5 grid gap-4 rounded-xl border border-[#9fb4d0] bg-[#eaf1fa] p-4 text-[#15253e] md:grid-cols-[1fr_auto_auto] md:items-center dark:border-[#496584] dark:bg-[#243a58] dark:text-white"><div><p className="section-eyebrow">RESULTADO CONSOLIDADO · TODAS AS FILIAIS</p><p className="mt-1 text-sm">Comparação do cálculo da SFT com os valores dos registros E110 enviados.</p></div><div className="md:border-l md:border-[#9fb4d0] md:pl-5 dark:md:border-[#496584]"><small className="block font-semibold uppercase">Apuração</small>{consolidated.pending ? <><strong className="text-xl">Pendente</strong><small className="block">{integer.format(consolidated.pending)} saldo(s) anterior(es)</small></> : <><strong className="text-2xl">{currency(consolidated.resultado)}</strong><small className="block">{consolidated.resultado >= 0 ? "ICMS a recuperar" : "ICMS a recolher"}</small></>}</div><div className="md:min-w-44 md:border-l md:border-[#9fb4d0] md:pl-5 dark:md:border-[#496584]"><small className="block font-semibold uppercase">SPED</small>{consolidated.spedPending ? <><strong className="text-xl">Pendente</strong><small className="block">Faltam {integer.format(consolidated.spedPending)} arquivo(s)</small></> : <><strong className="text-2xl">{currency(consolidated.sped)}</strong><small className={`block font-semibold ${consolidated.spedDivergent ? "text-red-600 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300"}`}>{consolidated.spedDivergent ? `${integer.format(consolidated.spedDivergent)} filial(is) divergente(s)` : "Valores conferem"}</small></>}</div></div>
              <div className="admin-table-scroll"><table className="w-full min-w-[1320px] text-sm"><thead><tr className="border-b text-left"><th className="p-3">Filial</th><th className="p-3 text-right">Entradas</th><th className="p-3 text-right">Saídas</th><th className="p-3 text-right">ICMS entradas</th><th className="p-3 text-right">ICMS saídas</th><th className="p-3 text-right">DIFAL</th><th className="p-3">Saldo anterior (R$)</th><th className="p-3 text-right">Resultado</th><th className="p-3 text-right">SPED</th><th className="p-3">Conferência</th></tr></thead><tbody>{branchRows.filter((row) => filial === "all" || row.code === filial).map((row) => <tr key={row.code} className="border-b"><td className="p-3 font-semibold">{row.code} · {row.name}</td><td className="p-3 text-right">{currency(row.entradas)}</td><td className="p-3 text-right">{currency(row.saidas)}</td><td className="p-3 text-right">{currency(row.icmsEntrada)}</td><td className="p-3 text-right">{currency(row.icmsSaida)}</td><td className="p-3 text-right">{currency(row.difal)}</td><td className="p-3">{balanceControl(row)}</td><td className="p-3 text-right font-semibold">{row.resultado === null ? "Pendente" : <><span>{currency(row.resultado)}</span><small className="block font-normal">{row.resultado >= 0 ? "A recuperar" : "A recolher"}</small></>}</td><td className="p-3 text-right font-semibold">{row.spedValue === null ? "—" : currency(row.spedValue)}</td><td className="p-3">{row.spedValue === null ? <span className="surface-note">Aguardando SPED</span> : row.resultado === null ? <span className="surface-note">Informe o saldo</span> : row.spedMatches ? <span className="font-semibold text-emerald-700 dark:text-emerald-300">Confere</span> : <span className="font-semibold text-red-600 dark:text-red-300">Divergente</span>}</td></tr>)}</tbody></table></div>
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
            <FiscalLinesPanel key={month} month={month} branches={branches} branchCodes={branchCodes} cfops={cfops} isOwner={isOwner} onPendingAlertsChange={updatePendingCfopAlerts} />
          </TabsContent>}
          {canViewFiscal && <TabsContent value="sped" className="space-y-5"><SpedPanel key={month} month={month} rows={branchRows.map((row) => ({ code: row.code, name: row.name, result: row.resultado }))} results={spedList} guideSteps={guideSteps} isOwner={isOwner} onGuideConfirmed={(code) => setGuideSteps((items) => [...items.filter((item) => !(item.month === month && item.filial === code)), { month, filial: code, apuracaoAt: new Date().toISOString(), guideAt: new Date().toISOString(), financeAt: null, receiptVerifiedAt: null }])} onImported={(result) => { setSpedList((items) => [...items.filter((item) => !(item.month === result.month && item.filial === result.filial)), result]); setGuideSteps((items) => items.map((item) => item.month === result.month && item.filial === result.filial ? { ...item, guideAt: null, financeAt: null } : item)); setExportReadyMonths((items) => items.filter((item) => item !== result.month)); }} /></TabsContent>}
          {canAdjust && <TabsContent value="ajustes" className="space-y-5"><FiscalAdjustmentsPanel month={month} branches={branchRows.map((row) => ({ code: row.code, name: row.name, entradas: row.entradas, saidas: row.saidas, resultado: row.resultado }))} /></TabsContent>}
        </>}
        {canViewAgenda && <TabsContent value="agenda" className="space-y-5"><ToolboxDashboard embedded branches={branches} fiscal={{ summaries, periods, balances: balanceList, spedResults: spedList, storageAvailable }} agenda={agendaData} keyCounts={null} isOwner={isOwner} initialArea="agenda" canAccessAgenda canAccessParcelamentos={false} canAccessRetidos={false} /></TabsContent>}
        {isOwner && <TabsContent value="chaves" className="space-y-5"><ToolboxDashboard embedded branches={branches} fiscal={{ summaries, periods, balances: balanceList, spedResults: spedList, storageAvailable }} agenda={agendaData} keyCounts={keyCounts} isOwner initialArea="chaves" canAccessAgenda={false} canAccessParcelamentos={false} canAccessRetidos={false} /></TabsContent>}
      </Tabs>
    </main>
  </div>;
}

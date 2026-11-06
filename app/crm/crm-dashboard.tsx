"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, FileUp, LockKeyhole } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CRM_TABS, analyzeCrm, type CrmTab } from "@/lib/crm-analytics";
import { crmColumns, crmValue, type CrmColumn } from "@/lib/crm-columns";
import { parseCrmWorkbook } from "@/lib/crm-import";

type Report = ReturnType<typeof analyzeCrm> & { imports: { month: string; filename: string; rowCount: number; updatedAt: string }[]; storageAvailable: boolean };
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const monthLabel = (month: string) => month ? `${month.slice(4)}/${month.slice(0, 4)}` : "—";

function display(value: unknown, column: CrmColumn): string {
  if (value === null || value === undefined || value === "") return "—";
  if (column.kind === "money") return brl.format(Number(value));
  if (column.kind === "number") return integer.format(Number(value));
  if (column.kind === "percent") return percent.format(Number(value));
  if (column.kind === "month") return monthLabel(String(value));
  return String(value);
}

function CrmTable({ report, tab, page, onPage }: { report: Report; tab: CrmTab; page: number; onPage: (page: number) => void }) {
  const columns = crmColumns(tab, report.selectedMonths ?? []);
  if (!columns.length) return null;
  return <section className="surface-card crm-table-card">
    <div className="surface-heading"><div><p className="section-eyebrow">{integer.format(report.table.total)} REGISTROS</p><h3>{CRM_TABS.find((item) => item.id === tab)?.label}</h3></div><span className="surface-note">Página {report.table.page} de {report.table.pages}</span></div>
    <div className="crm-table-scroll"><table className="toolbox-table crm-table"><thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>
      {report.table.rows.map((row, index) => <tr key={`${page}-${index}`}>{columns.map((column) => <td key={column.key} className={column.kind === "money" || column.kind === "number" || column.kind === "percent" ? "crm-numeric" : ""}>{display(crmValue(row, column.key), column)}</td>)}</tr>)}
    </tbody></table></div>
    {!report.table.rows.length && <p className="toolbox-muted mt-4">Nenhum resultado para os filtros selecionados.</p>}
    {report.table.pages > 1 && <div className="crm-pagination"><button type="button" className="toolbox-action" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</button><span>{report.table.page} / {report.table.pages}</span><button type="button" className="toolbox-action" disabled={page >= report.table.pages} onClick={() => onPage(page + 1)}>Próxima</button></div>}
  </section>;
}

export function CrmDashboard({ isOwner, userEmail, canAccessFiscal, canAccessToolbox, canAccessTransfers, signOutPath }: {
  isOwner: boolean; userEmail: string; canAccessFiscal: boolean; canAccessToolbox: boolean; canAccessTransfers: boolean; signOutPath: string;
}) {
  const [tab, setTab] = useState<CrmTab>("executivo");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [branch, setBranch] = useState("");
  const [seller, setSeller] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const params = useMemo(() => {
    const p = new URLSearchParams({ aba: tab, pagina: String(page) });
    if (from) p.set("de", from); if (to) p.set("ate", to); if (branch) p.set("filial", branch);
    if (seller) p.set("vendedor", seller); if (search) p.set("busca", search);
    return p.toString();
  }, [tab, page, from, to, branch, seller, search]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/crm/report?${params}`, { cache: "no-store", signal });
      const data = await response.json() as Report & { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar o CRM.");
      setReport(data);
    } catch (issue) {
      if ((issue as Error).name !== "AbortError") setError((issue as Error).message);
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [params]);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);

  const selectTab = (next: CrmTab) => { setTab(next); setSearch(""); setPage(1); if (next === "individual" && !seller && report?.sellerRanking?.[0]) setSeller(report.sellerRanking[0].vendedor); };
  const changeFilter = (set: (value: string) => void, value: string) => { set(value); setPage(1); };

  async function signOutViewer() {
    setSigningOut(true);
    try { await fetch("/api/viewer/logout", { method: "POST" }); } finally { window.location.href = "/entrar"; }
  }

  async function upload() {
    if (!file || uploading) return;
    setUploading(true); setFeedback(null);
    try {
      const parsed = await parseCrmWorkbook(file);
      const response = await fetch("/api/crm/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month: parsed.month, rows: parsed.rows, filename: file.name }) });
      const data = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(data.error || "Falha ao importar a base.");
      setFeedback({ ok: true, text: data.message || "Base atualizada." });
      setFile(null);
      await refresh();
    } catch (issue) { setFeedback({ ok: false, text: (issue as Error).message }); }
    finally { setUploading(false); }
  }

  const selectedTab = CRM_TABS.find((item) => item.id === tab)?.label ?? "CRM";
  const totals = report?.totals;
  const comparison = report?.comparison;
  return <div className="min-h-screen bg-[var(--background)]"><header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
    <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">CRM</h1></div>
    <nav className="flex flex-wrap items-center gap-3" aria-label="Menu principal"><span className="header-date">{userEmail}</span><a href="/" className="admin-link">Cancelamentos</a>{canAccessFiscal && <a href="/fiscal" className="admin-link">Apuração Fiscal</a>}{canAccessTransfers && <a href="/transferencias" className="admin-link">Transferências</a>}{canAccessToolbox && <a href="/toolbox" className="admin-link">TOOLBOX</a>}<a href="/crm" className="admin-link" aria-current="page">CRM</a>{isOwner && <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a>}{isOwner ? <a href={signOutPath} target="_top" className="admin-link">Sair</a> : <button type="button" className="admin-link" onClick={() => void signOutViewer()} disabled={signingOut}>Sair</button>}</nav>
  </div></header><main className="site-container pb-16 pt-7 crm-main">
    <section className="surface-card crm-intro"><div><p className="section-eyebrow">HISTÓRICO DESDE JANEIRO DE 2024</p><h2 className="page-title">CRM gerencial</h2><p className="toolbox-muted mt-2">Vendas, clientes, vendedores e evolução em uma base única. Os indicadores acompanham o último mês disponível e os filtros selecionados.</p></div>{report?.latest && <span className="crm-period-badge">Base até {monthLabel(report.latest)}</span>}</section>
    {isOwner && <section className="surface-card crm-import"><div><p className="section-eyebrow">ATUALIZAÇÃO SEMANAL · SOMENTE ADMINISTRADOR</p><h3>Enviar mês acumulado</h3><p className="toolbox-muted mt-2">Toda segunda, envie o XLSX “Base dados” com todas as vendas do mês até o domingo anterior. O envio substitui integralmente esse mês; não soma as semanas nem duplica registros entre envios. Os demais meses permanecem no histórico. Envie um mês por arquivo.</p></div><div className="crm-import-controls"><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setFeedback(null); }} disabled={uploading} /><button type="button" className="primary-button" disabled={!file || uploading || !report?.storageAvailable} onClick={() => void upload()}><FileUp size={16} /> {uploading ? "Atualizando…" : "Substituir mês"}</button></div>{feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role="status">{feedback.text}</p>}{report && !report.storageAvailable && <p className="storage-warning">O banco de dados está indisponível para novos envios; o histórico permanece consultável.</p>}{report?.imports?.length ? <p className="surface-note">Última atualização: {monthLabel(report.imports[report.imports.length - 1].month)} · {report.imports[report.imports.length - 1].filename} · {integer.format(report.imports[report.imports.length - 1].rowCount)} linhas</p> : null}</section>}
    <section className="surface-card"><div className="surface-heading"><h3>Filtros</h3><span className="surface-note">Aplicados a todas as análises</span></div><div className="crm-filters">
      <label className="filter-label">De<select value={from || report?.filters?.de || ""} onChange={(event) => changeFilter(setFrom, event.target.value)}>{report?.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Até<select value={to || report?.filters?.ate || ""} onChange={(event) => changeFilter(setTo, event.target.value)}>{report?.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Filial<select value={branch} onChange={(event) => changeFilter(setBranch, event.target.value)}><option value="">Todas as filiais</option>{report?.branches.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <label className="filter-label">Vendedor<select value={seller} onChange={(event) => changeFilter(setSeller, event.target.value)}><option value="">Todos os vendedores</option>{report?.sellers.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
    </div></section>
    <nav className="crm-tabs" aria-label="Abas do CRM">{CRM_TABS.map((item) => <button key={item.id} type="button" className={item.id === tab ? "crm-tab active" : "crm-tab"} aria-current={item.id === tab ? "page" : undefined} onClick={() => selectTab(item.id)}>{item.label}</button>)}</nav>
    {error && <p className="upload-error" role="alert">{error}</p>}
    {loading && !report && <section className="surface-card"><p>Carregando o histórico do CRM…</p></section>}
    {report && <>
      <div className="crm-section-heading"><div><p className="section-eyebrow">{monthLabel(report.filters?.de || "")} A {monthLabel(report.filters?.ate || "")}</p><h3>{selectedTab}</h3></div>{tab !== "executivo" && <div className="crm-table-actions"><input aria-label="Buscar na tabela" placeholder="Buscar na tabela" value={search} onChange={(event) => changeFilter(setSearch, event.target.value)} /><a className="primary-button" href={`/api/crm/export?${params}`}><ArrowDownToLine size={16} /> Exportar CSV</a></div>}</div>
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && totals && <div className="crm-metrics">
        {[ ["Faturamento", brl.format(totals.faturamento)], ["Clientes", integer.format(totals.clientes)], ["Pedidos", integer.format(totals.pedidos)], ["Ticket médio", brl.format(totals.ticketMedio)], ["Ativos", integer.format(totals.ativos)], ["Atenção", integer.format(totals.atencao)], ["Inativos", integer.format(totals.inativos)], ["Novos " + (report.filters?.ate?.slice(0,4) || ""), integer.format(totals.novos)], ["Recuperados recentes", integer.format(totals.recuperados)] ].map(([label,value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p></div>)}
      </div>}
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && <div className="crm-chart-grid"><section className="surface-card"><div className="surface-heading"><h3>Evolução mensal</h3></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={report.trend}><defs><linearGradient id="crmFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4da4eb" stopOpacity={0.5} /><stop offset="100%" stopColor="#4da4eb" stopOpacity={0.02} /></linearGradient></defs><CartesianGrid stroke="#375574" strokeDasharray="3 5" /><XAxis dataKey="mes" tickFormatter={(value: string) => value.slice(4)+"/"+value.slice(2,4)} stroke="#9db4cc" fontSize={11} /><YAxis tickFormatter={(value: number) => `${Math.round(value/1_000_000)} mi`} stroke="#9db4cc" fontSize={11} /><Tooltip formatter={(value) => brl.format(Number(value ?? 0))} labelFormatter={(value) => monthLabel(String(value))} /><Area type="monotone" dataKey="faturamento" stroke="#4da4eb" strokeWidth={2} fill="url(#crmFill)" /></AreaChart></ResponsiveContainer></div></section>
        <section className="surface-card"><div className="surface-heading"><h3>Comparativo anual</h3></div>{comparison && <div className="crm-comparison"><div><small>Jan–{String(comparison.ateMes).padStart(2,"0")}/{comparison.anoAnterior}</small><strong>{brl.format(comparison.anterior)}</strong></div><div><small>Jan–{String(comparison.ateMes).padStart(2,"0")}/{comparison.anoAtual}</small><strong>{brl.format(comparison.atual)}</strong></div><div><small>Crescimento</small><strong className={comparison.crescimento !== null && comparison.crescimento < 0 ? "crm-negative" : "crm-positive"}>{comparison.crescimento === null ? "—" : percent.format(comparison.crescimento)}</strong></div></div>}</section></div>}
      {tab === "vendedores" && report.sellerHighlights && <div className="crm-metrics">
        {[["Maior faturamento", report.sellerHighlights.maiorFaturamento?.vendedor, brl.format(report.sellerHighlights.maiorFaturamento?.faturamento ?? 0)], ["Maior carteira", report.sellerHighlights.maiorCarteira?.vendedor, integer.format(report.sellerHighlights.maiorCarteira?.clientes ?? 0)], ["Maior perda", report.sellerHighlights.maiorPerda?.vendedor, integer.format(report.sellerHighlights.maiorPerda?.perdidos ?? 0)], ["Maior recuperação", report.sellerHighlights.maiorRecuperacao?.vendedor, integer.format(report.sellerHighlights.maiorRecuperacao?.recuperados ?? 0)]].map(([label, vendor, value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="surface-note">{vendor}</p></div>)}
      </div>}
      {tab === "executivo" && <div className="crm-three-col"><section className="surface-card"><h3>Top clientes</h3><ol className="crm-rank-list">{report.customerRanking.map((r) => <li key={r.documento}><span>{r.cliente}</span><strong>{brl.format(r.totalGeral)}</strong></li>)}</ol></section><section className="surface-card"><h3>Top vendedores</h3><ol className="crm-rank-list">{report.sellerRanking.map((r) => <li key={r.vendedor}><span>{r.vendedor}</span><strong>{brl.format(r.faturamento)}</strong></li>)}</ol></section><section className="surface-card"><h3>Filiais</h3><ol className="crm-rank-list">{report.branchRanking.map((r) => <li key={r.filial}><span>{r.filial}</span><strong>{brl.format(r.faturamento)}</strong></li>)}</ol></section></div>}
      {tab === "individual" && !seller && <p className="storage-warning">Selecione um vendedor no filtro para abrir o painel individual.</p>}
      {tab !== "executivo" && <CrmTable report={report} tab={tab} page={page} onPage={setPage} />}
      {loading && <p className="surface-note">Atualizando resultados…</p>}
    </>}
  </main></div>;
}

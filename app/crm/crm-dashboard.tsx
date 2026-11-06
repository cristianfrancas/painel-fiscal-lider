"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, FileUp, LockKeyhole } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CRM_TABS, analyzeCrm, type CrmTab } from "@/lib/crm-analytics";
import { crmColumns, crmValue, type CrmColumn } from "@/lib/crm-columns";
import { parseCrmWorkbook } from "@/lib/crm-import";

type Report = ReturnType<typeof analyzeCrm> & { imports: { month: string; filename: string; rowCount: number; updatedAt: string }[]; storageAvailable: boolean };
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const monthLabel = (month: string) => month ? `${month.slice(4)}/${month.slice(0, 4)}` : "—";
const chartColors = ["#3ca478", "#4889cc", "#d2a942", "#a974c7", "#d36f61"];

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
      {report.table.rows.map((row, index) => <tr key={`${page}-${index}`} className={row.atencao === "Sem venda" || row.atencao === "Atenção" ? "crm-attention-row" : ""}>{columns.map((column) => { const value = crmValue(row, column.key); return <td key={column.key} className={`${column.kind === "money" || column.kind === "number" || column.kind === "percent" ? "crm-numeric" : ""} ${typeof value === "number" && value < 0 ? "crm-negative" : ""}`}>{display(value, column)}</td>; })}</tr>)}
    </tbody></table></div>
    {!report.table.rows.length && <p className="toolbox-muted mt-4">Nenhum resultado para os filtros selecionados.</p>}
    {report.table.pages > 1 && <div className="crm-pagination"><button type="button" className="toolbox-action" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</button><span>{report.table.page} / {report.table.pages}</span><button type="button" className="toolbox-action" disabled={page >= report.table.pages} onClick={() => onPage(page + 1)}>Próxima</button></div>}
  </section>;
}

function EvolutionChart({ title, series }: { title: string; series: { name: string; values: { mes: string; faturamento: number }[] }[] }) {
  const points = series[0]?.values.map(({ mes }, index) => Object.fromEntries([["mes", mes], ...series.map((item, n) => [`s${n}`, item.values[index]?.faturamento ?? 0])])) ?? [];
  return <section className="surface-card"><div className="surface-heading"><h3>{title}</h3><span className="surface-note">5 maiores no período · últimos 12 meses</span></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={points}><CartesianGrid stroke="#375574" strokeDasharray="3 5" /><XAxis dataKey="mes" tickFormatter={(value: string) => value.slice(4)+"/"+value.slice(2,4)} stroke="#9db4cc" fontSize={11} /><YAxis tickFormatter={(value: number) => `${Math.round(value/1000)} mil`} stroke="#9db4cc" fontSize={11} /><Tooltip formatter={(value) => brl.format(Number(value ?? 0))} labelFormatter={(value) => monthLabel(String(value))} /><Legend />{series.map((item, index) => <Line key={item.name} type="monotone" dataKey={`s${index}`} name={item.name} stroke={chartColors[index]} strokeWidth={2} dot={false} />)}</LineChart></ResponsiveContainer></div></section>;
}

export function CrmDashboard({ isOwner, userEmail, canAccessFiscal, canAccessToolbox, canAccessTransfers, signOutPath }: {
  isOwner: boolean; userEmail: string; canAccessFiscal: boolean; canAccessToolbox: boolean; canAccessTransfers: boolean; signOutPath: string;
}) {
  const [tab, setTab] = useState<CrmTab>("executivo");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [branch, setBranch] = useState("");
  const [seller, setSeller] = useState("");
  const [riskCurve, setRiskCurve] = useState("");
  const [riskDrop, setRiskDrop] = useState("30");
  const [riskMinimum, setRiskMinimum] = useState("1000");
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
    if (tab === "risco") { if (riskCurve) p.set("riscoCurva", riskCurve); p.set("riscoQueda", String(Number(riskDrop) / 100)); p.set("riscoMinimo", riskMinimum); }
    return p.toString();
  }, [tab, page, from, to, branch, seller, search, riskCurve, riskDrop, riskMinimum]);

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
    <section className="surface-card crm-intro"><div><p className="section-eyebrow">HISTÓRICO DESDE JANEIRO DE 2024</p><h2 className="page-title">CRM gerencial</h2><p className="toolbox-muted mt-2">Vendas, clientes, vendedores e evolução em uma base única. Os filtros selecionados afetam todas as análises.</p>{report?.insights?.partialMonth && <p className="crm-insight-note">{monthLabel(report.insights.partialMonth)} está em andamento. Alertas de queda e retenção usam o último mês fechado: {monthLabel(report.insights.closedMonth)}.</p>}</div>{report?.latest && <span className="crm-period-badge">Base até {monthLabel(report.latest)}</span>}</section>
    {isOwner && <section className="surface-card crm-import"><div><p className="section-eyebrow">ATUALIZAÇÃO SEMANAL · SOMENTE ADMINISTRADOR</p><h3>Enviar mês acumulado</h3><p className="toolbox-muted mt-2">Toda segunda, envie o XLSX “Base dados” com todas as vendas do mês até o domingo anterior. O envio substitui integralmente esse mês; não soma as semanas nem duplica registros entre envios. Os demais meses permanecem no histórico. Envie um mês por arquivo.</p></div><div className="crm-import-controls"><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setFeedback(null); }} disabled={uploading} /><button type="button" className="primary-button" disabled={!file || uploading || !report?.storageAvailable} onClick={() => void upload()}><FileUp size={16} /> {uploading ? "Atualizando…" : "Substituir mês"}</button></div>{feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role="status">{feedback.text}</p>}{report && !report.storageAvailable && <p className="storage-warning">O banco de dados está indisponível para novos envios; o histórico permanece consultável.</p>}{report?.imports?.length ? <p className="surface-note">Última atualização: {monthLabel(report.imports[report.imports.length - 1].month)} · {report.imports[report.imports.length - 1].filename} · {integer.format(report.imports[report.imports.length - 1].rowCount)} linhas</p> : null}</section>}
    <section className="surface-card"><div className="surface-heading"><h3>Filtros</h3><span className="surface-note">Filial e vendedor em todas as análises; “Até” define o mês de referência dos alertas</span></div><div className="crm-filters">
      <label className="filter-label">De<select value={from || report?.filters?.de || ""} onChange={(event) => changeFilter(setFrom, event.target.value)}>{report?.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Até<select value={to || report?.filters?.ate || ""} onChange={(event) => changeFilter(setTo, event.target.value)}>{report?.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Filial<select value={branch} onChange={(event) => changeFilter(setBranch, event.target.value)}><option value="">Todas as filiais</option>{report?.branches.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <label className="filter-label">Vendedor<select value={seller} onChange={(event) => changeFilter(setSeller, event.target.value)}><option value="">Todos os vendedores</option>{report?.sellers.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
    </div></section>
    <nav className="crm-tabs" aria-label="Abas do CRM">{CRM_TABS.map((item) => <button key={item.id} type="button" className={item.id === tab ? "crm-tab active" : "crm-tab"} aria-current={item.id === tab ? "page" : undefined} onClick={() => selectTab(item.id)}>{item.label}</button>)}</nav>
    {tab === "risco" && <section className="surface-card"><div className="surface-heading"><h3>Prioridades de contato</h3><span className="surface-note">Compara os 3 meses fechados mais recentes aos 3 anteriores</span></div><div className="crm-filters crm-risk-filters"><label className="filter-label">Curva ABC<select value={riskCurve} onChange={(event) => changeFilter(setRiskCurve, event.target.value)}><option value="">Todas</option><option value="A">A</option><option value="B">B</option><option value="C">C</option></select></label><label className="filter-label">Queda mínima<select value={riskDrop} onChange={(event) => changeFilter(setRiskDrop, event.target.value)}><option value="20">20%</option><option value="30">30%</option><option value="50">50%</option><option value="75">75%</option><option value="100">100%</option></select></label><label className="filter-label">Vendas mínimas no período anterior<select value={riskMinimum} onChange={(event) => changeFilter(setRiskMinimum, event.target.value)}><option value="0">Qualquer valor</option><option value="1000">R$ 1.000</option><option value="5000">R$ 5.000</option><option value="10000">R$ 10.000</option><option value="50000">R$ 50.000</option></select></label></div></section>}
    {error && <p className="upload-error" role="alert">{error}</p>}
    {loading && !report && <section className="surface-card"><p>Carregando o histórico do CRM…</p></section>}
    {report && <>
      <div className="crm-section-heading"><div><p className="section-eyebrow">{monthLabel(report.filters?.de || "")} A {monthLabel(report.filters?.ate || "")}</p><h3>{selectedTab}</h3></div>{tab !== "executivo" && <div className="crm-table-actions"><input aria-label="Buscar na tabela" placeholder="Buscar na tabela" value={search} onChange={(event) => changeFilter(setSearch, event.target.value)} /><a className="primary-button" href={`/api/crm/export?${params}`}><ArrowDownToLine size={16} /> Exportar CSV</a></div>}</div>
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && totals && <div className="crm-metrics">
        {[ ["Faturamento", brl.format(totals.faturamento)], ["Clientes", integer.format(totals.clientes)], ["Linhas da base", integer.format(totals.pedidos)], ["Média por linha", brl.format(totals.ticketMedio)], ["Ativos", integer.format(totals.ativos)], ["Atenção", integer.format(totals.atencao)], ["Inativos", integer.format(totals.inativos)], ["Novos " + (report.filters?.ate?.slice(0,4) || ""), integer.format(totals.novos)], ["Recuperados recentes", integer.format(totals.recuperados)] ].map(([label,value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p></div>)}
      </div>}
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && <div className="crm-chart-grid"><section className="surface-card"><div className="surface-heading"><h3>Evolução mensal</h3></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={report.trend}><defs><linearGradient id="crmFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4da4eb" stopOpacity={0.5} /><stop offset="100%" stopColor="#4da4eb" stopOpacity={0.02} /></linearGradient></defs><CartesianGrid stroke="#375574" strokeDasharray="3 5" /><XAxis dataKey="mes" tickFormatter={(value: string) => value.slice(4)+"/"+value.slice(2,4)} stroke="#9db4cc" fontSize={11} /><YAxis tickFormatter={(value: number) => `${Math.round(value/1_000_000)} mi`} stroke="#9db4cc" fontSize={11} /><Tooltip formatter={(value) => brl.format(Number(value ?? 0))} labelFormatter={(value) => monthLabel(String(value))} /><Area type="monotone" dataKey="faturamento" stroke="#4da4eb" strokeWidth={2} fill="url(#crmFill)" /></AreaChart></ResponsiveContainer></div></section>
        <section className="surface-card"><div className="surface-heading"><h3>Comparativo anual</h3></div>{comparison && <div className="crm-comparison"><div><small>Jan–{String(comparison.ateMes).padStart(2,"0")}/{comparison.anoAnterior}</small><strong>{brl.format(comparison.anterior)}</strong></div><div><small>Jan–{String(comparison.ateMes).padStart(2,"0")}/{comparison.anoAtual}</small><strong>{brl.format(comparison.atual)}</strong></div><div><small>Crescimento</small><strong className={comparison.crescimento !== null && comparison.crescimento < 0 ? "crm-negative" : "crm-positive"}>{comparison.crescimento === null ? "—" : percent.format(comparison.crescimento)}</strong></div></div>}</section></div>}
      {tab === "vendedores" && report.sellerHighlights && <div className="crm-metrics">
        {[["Maior faturamento", report.sellerHighlights.maiorFaturamento?.vendedor, brl.format(report.sellerHighlights.maiorFaturamento?.faturamento ?? 0)], ["Maior carteira", report.sellerHighlights.maiorCarteira?.vendedor, integer.format(report.sellerHighlights.maiorCarteira?.clientes ?? 0)], ["Maior perda", report.sellerHighlights.maiorPerda?.vendedor, integer.format(report.sellerHighlights.maiorPerda?.perdidos ?? 0)], ["Maior recuperação", report.sellerHighlights.maiorRecuperacao?.vendedor, integer.format(report.sellerHighlights.maiorRecuperacao?.recuperados ?? 0)]].map(([label, vendor, value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="surface-note">{vendor}</p></div>)}
      </div>}
      {tab === "executivo" && <div className="crm-three-col"><section className="surface-card"><h3>Top clientes</h3><ol className="crm-rank-list">{report.customerRanking.map((r) => <li key={r.documento}><span>{r.cliente}</span><strong>{brl.format(r.totalGeral)}</strong></li>)}</ol></section><section className="surface-card"><h3>Top vendedores</h3><ol className="crm-rank-list">{report.sellerRanking.map((r) => <li key={r.vendedor}><span>{r.vendedor}</span><strong>{brl.format(r.faturamento)}</strong></li>)}</ol></section><section className="surface-card"><h3>Filiais</h3><ol className="crm-rank-list">{report.branchRanking.map((r) => <li key={r.filial}><span>{r.filial}</span><strong>{brl.format(r.faturamento)}</strong></li>)}</ol></section></div>}
      {tab === "risco" && report.insights && <><div className="crm-metrics"><div className="metric-card"><p className="metric-label">Clientes que precisam de contato</p><p className="metric-value">{integer.format(report.insights.riskCount)}</p></div><div className="metric-card"><p className="metric-label">Diferença de receita nos 3 meses</p><p className="metric-value">{brl.format(report.insights.riskGap)}</p></div><div className="metric-card"><p className="metric-label">Último mês fechado da análise</p><p className="metric-value">{monthLabel(report.insights.closedMonth)}</p></div></div><p className="crm-insight-note">A diferença de receita indica prioridade comercial, não previsão de venda. Atribuição ao vendedor da última compra registrada.</p></>}
      {tab === "evolucao" && report.insights && <><div className="crm-metrics"><div className="metric-card"><p className="metric-label">Mês analisado</p><p className="metric-value">{monthLabel(report.insights.closedMonth)}</p></div><div className="metric-card"><p className="metric-label">Filial × vendedor com queda de 20% ou sem venda</p><p className="metric-value">{integer.format(report.insights.evolutionAttention)}</p></div><div className="metric-card"><p className="metric-label">Comparação</p><p className="metric-value crm-metric-small">Mês anterior e mesmo mês do ano passado</p></div></div><div className="crm-chart-grid"><EvolutionChart title="Evolução por filial" series={report.insights.branchSeries} /><EvolutionChart title="Evolução por vendedor" series={report.insights.sellerSeries} /></div><p className="crm-insight-note">A tabela abaixo começa pelas maiores quedas em reais. “Atenção” indica queda de pelo menos 20% em relação ao mês anterior.</p></>}
      {tab === "retencao" && report.insights && <section className="surface-card"><div className="surface-heading"><h3>Novos, recorrentes e recuperados</h3><span className="surface-note">Somente meses fechados</span></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={report.insights.retentionRows}><CartesianGrid stroke="#375574" strokeDasharray="3 5" /><XAxis dataKey="mes" tickFormatter={(value: string) => value.slice(4)+"/"+value.slice(2,4)} stroke="#9db4cc" fontSize={11} /><YAxis stroke="#9db4cc" fontSize={11} /><Tooltip labelFormatter={(value) => monthLabel(String(value))} /><Legend /><Bar dataKey="novos" name="Novos" stackId="clientes" fill="#3ca478" /><Bar dataKey="recorrentes" name="Recorrentes" stackId="clientes" fill="#4889cc" /><Bar dataKey="retornos" name="Retornos" stackId="clientes" fill="#d2a942" /><Bar dataKey="recuperados" name="Recuperados" stackId="clientes" fill="#a974c7" /></BarChart></ResponsiveContainer></div><p className="crm-insight-note">Retenção = clientes que compraram em dois meses seguidos ÷ clientes compradores do mês anterior. “Recuperados” ficaram pelo menos 3 meses completos sem comprar.</p></section>}
      {tab === "individual" && !seller && <p className="storage-warning">Selecione um vendedor no filtro para abrir o painel individual.</p>}
      {tab !== "executivo" && <CrmTable report={report} tab={tab} page={page} onPage={setPage} />}
      {loading && <p className="surface-note">Atualizando resultados…</p>}
    </>}
  </main></div>;
}

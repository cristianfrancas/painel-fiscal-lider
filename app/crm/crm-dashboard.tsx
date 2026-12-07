"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, FileUp, LockKeyhole, MessageCircle, NotebookPen, Trash2, X } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CRM_TABS, analyzeCrm, type CrmTab } from "@/lib/crm-analytics";
import { crmColumns, crmValue, type CrmColumn } from "@/lib/crm-columns";
import type { AdminCrmConsideration, CrmConsideration } from "@/lib/crm-considerations";
import { parseCrmWorkbook } from "@/lib/crm-import";
import { CrmModalities } from "./crm-modalities";

type Report = ReturnType<typeof analyzeCrm> & { imports: { month: string; filename: string; rowCount: number; updatedAt: string }[]; storageAvailable: boolean };
type ProtheusOrders = { count: number; previousYear: number; currentYear: number; from: string; to: string; checkedAt: string };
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

type ConsiderationScope = { fromMonth: string; toMonth: string; branch: string; sellerFilter: string };
type ConsiderationDialog = { row: Record<string, unknown>; scope: ConsiderationScope; item: CrmConsideration | null };
const considerationScope = (report: Report): ConsiderationScope => ({
  fromMonth: report.filters?.de ?? "", toMonth: report.filters?.ate ?? "",
  branch: report.filters?.filial ?? "", sellerFilter: report.filters?.vendedor ?? "",
});
const considerationIdentity = (seller: string, scope: ConsiderationScope) => JSON.stringify([seller, scope.fromMonth, scope.toMonth, scope.branch, scope.sellerFilter]);
const commentIdentity = (item: CrmConsideration) => considerationIdentity(item.seller, item);

function CrmTable({ report, tab, page, onPage, comments, onOpen, onList, onAdminList }: {
  report: Report; tab: CrmTab; page: number; onPage: (page: number) => void;
  comments: Map<string, CrmConsideration>; onOpen: (row: Record<string, unknown>) => void; onList: () => void; onAdminList?: () => void;
}) {
  const columns = crmColumns(tab, report.selectedMonths ?? []);
  if (!columns.length) return null;
  return <section className="surface-card crm-table-card">
    <div className="surface-heading"><div><p className="section-eyebrow">{integer.format(report.table.total)} REGISTROS</p><div className="crm-table-title"><h3>{CRM_TABS.find((item) => item.id === tab)?.label}</h3>{tab === "ranking" && <button type="button" className="toolbox-action crm-my-comments" onClick={onList}><MessageCircle size={15} /> Meus comentários</button>}{tab === "ranking" && onAdminList && <button type="button" className="toolbox-action crm-my-comments" onClick={onAdminList}><MessageCircle size={15} /> Todas as anotações</button>}</div></div><span className="surface-note">Página {report.table.page} de {report.table.pages}</span></div>
    <div className="crm-table-scroll"><table className="toolbox-table crm-table"><thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}{tab === "ranking" && <th>Considerações</th>}</tr></thead><tbody>
      {report.table.rows.map((row, index) => {
        const comment = tab === "ranking" ? comments.get(considerationIdentity(String(row.vendedor), considerationScope(report))) : null;
        return <tr key={`${page}-${index}`} className={tab === "ranking" ? "crm-comment-row" : undefined} tabIndex={tab === "ranking" ? 0 : undefined}
          title={tab === "ranking" ? comment?.comment ?? "Clique para adicionar uma consideração" : undefined}
          aria-label={tab === "ranking" ? `${String(row.vendedor)}. ${comment ? `Consideração: ${comment.comment}` : "Adicionar consideração"}` : undefined}
          onClick={tab === "ranking" ? () => onOpen(row) : undefined}
          onKeyDown={tab === "ranking" ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(row); } } : undefined}>
          {columns.map((column) => <td key={column.key} className={column.kind === "money" || column.kind === "number" || column.kind === "percent" ? "crm-numeric" : ""}>{display(crmValue(row, column.key), column)}</td>)}
          {tab === "ranking" && <td className="crm-comment-cell"><span className={comment ? "crm-comment-indicator saved" : "crm-comment-indicator"}><NotebookPen size={14} />{comment ? "Ver comentário" : "Adicionar"}</span></td>}
        </tr>;
      })}
    </tbody></table></div>
    {!report.table.rows.length && <p className="toolbox-muted mt-4">Nenhum resultado para os filtros selecionados.</p>}
    {report.table.pages > 1 && <div className="crm-pagination"><button type="button" className="toolbox-action" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</button><span>{report.table.page} / {report.table.pages}</span><button type="button" className="toolbox-action" disabled={page >= report.table.pages} onClick={() => onPage(page + 1)}>Próxima</button></div>}
  </section>;
}

export function CrmDashboard({ isOwner, userEmail, crmBranches, canAccessModalities, initialModalities, canAccessFiscal, canAccessToolbox, canAccessTransfers, canAccessOrderInvoice, canAccessXml, signOutPath }: {
  isOwner: boolean; userEmail: string; crmBranches: string[]; canAccessModalities: boolean; initialModalities: boolean; canAccessFiscal: boolean; canAccessToolbox: boolean; canAccessTransfers: boolean; canAccessOrderInvoice: boolean; canAccessXml: boolean; signOutPath: string;
}) {
  const [tab, setTab] = useState<CrmTab>("executivo");
  const [showModalities, setShowModalities] = useState(initialModalities && canAccessModalities);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [branch, setBranch] = useState(crmBranches.length === 1 ? crmBranches[0] : "");
  const [seller, setSeller] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<Report | null>(null);
  const [protheusOrders, setProtheusOrders] = useState<ProtheusOrders | null>(null);
  const [protheusOrdersLoading, setProtheusOrdersLoading] = useState(false);
  const [protheusOrdersError, setProtheusOrdersError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [comments, setComments] = useState<CrmConsideration[]>([]);
  const [commentsError, setCommentsError] = useState("");
  const [commentDialog, setCommentDialog] = useState<ConsiderationDialog | null>(null);
  const [commentListOpen, setCommentListOpen] = useState(false);
  const [adminListOpen, setAdminListOpen] = useState(false);
  const [adminComments, setAdminComments] = useState<AdminCrmConsideration[]>([]);
  const [adminCommentsLoading, setAdminCommentsLoading] = useState(false);
  const [adminCommentsError, setAdminCommentsError] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [savingComment, setSavingComment] = useState(false);
  const [commentFeedback, setCommentFeedback] = useState("");
  const [confirmDeleteComment, setConfirmDeleteComment] = useState(false);
  const [deletingComment, setDeletingComment] = useState(false);

  const commentsByRow = useMemo(() => new Map(comments.map((item) => [commentIdentity(item), item])), [comments]);
  useEffect(() => {
    let active = true;
    fetch("/api/crm/considerations", { cache: "no-store" }).then(async (response) => {
      const data = await response.json() as { items?: CrmConsideration[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar suas considerações.");
      if (active) setComments(data.items ?? []);
    }).catch((issue) => { if (active) setCommentsError((issue as Error).message); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!commentDialog && !commentListOpen && !adminListOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") { setCommentDialog(null); setCommentListOpen(false); setAdminListOpen(false); } };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commentDialog, commentListOpen, adminListOpen]);

  async function openAdminComments() {
    if (!isOwner) return;
    setAdminListOpen(true); setAdminCommentsLoading(true); setAdminCommentsError("");
    try {
      const response = await fetch("/api/crm/considerations/admin", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json() as { items?: AdminCrmConsideration[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar as anotações.");
      setAdminComments(data.items ?? []);
    } catch (issue) { setAdminCommentsError((issue as Error).message); }
    finally { setAdminCommentsLoading(false); }
  }

  function openComment(row: Record<string, unknown>) {
    if (!report) return;
    if (crmBranches.length > 1 && !branch) { setError("Selecione uma filial para comentar o ranking de vendedores."); return; }
    const scope = considerationScope(report);
    const item = commentsByRow.get(considerationIdentity(String(row.vendedor), scope)) ?? null;
    setCommentDialog({ row, scope, item }); setCommentDraft(item?.comment ?? ""); setCommentFeedback(""); setConfirmDeleteComment(false);
  }

  function openSavedComment(item: CrmConsideration) {
    setCommentListOpen(false);
    setCommentDialog({ row: item.snapshot, scope: item, item });
    setCommentDraft(item.comment); setCommentFeedback(""); setConfirmDeleteComment(false);
  }

  async function saveComment() {
    if (!commentDialog || savingComment || !commentDraft.trim()) return;
    setSavingComment(true); setCommentFeedback("");
    try {
      const response = await fetch("/api/crm/considerations", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seller: commentDialog.row.vendedor, ...commentDialog.scope, comment: commentDraft }) });
      const data = await response.json() as { item?: CrmConsideration; error?: string };
      if (!response.ok || !data.item) throw new Error(data.error || "Não foi possível salvar a consideração.");
      const item = data.item;
      setComments((current) => [item, ...current.filter((existing) => existing.key !== item.key)]);
      setCommentDialog({ row: item.snapshot, scope: item, item });
      setCommentDraft(item.comment); setCommentFeedback("Consideração salva.");
    } catch (issue) { setCommentFeedback((issue as Error).message); }
    finally { setSavingComment(false); }
  }

  async function deleteComment() {
    const item = commentDialog?.item;
    if (!item || deletingComment || !confirmDeleteComment) return;
    setDeletingComment(true); setCommentFeedback("");
    try {
      const response = await fetch("/api/crm/considerations", { method: "DELETE", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: item.key }) });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível excluir o comentário.");
      setComments((current) => current.filter((existing) => existing.key !== item.key));
      setCommentDialog(null); setConfirmDeleteComment(false); setCommentDraft("");
    } catch (issue) { setCommentFeedback((issue as Error).message); }
    finally { setDeletingComment(false); }
  }

  function whatsappLink(item: CrmConsideration): string {
    const columns = crmColumns("ranking");
    const metrics = columns.map((column) => `${column.label}: ${display(crmValue(item.snapshot, column.key), column)}`).join("\n");
    const period = `${monthLabel(item.fromMonth)} a ${monthLabel(item.toMonth)}`;
    const message = `CRM · Ranking Vendedores\nPeríodo: ${period}\nFilial: ${item.branch || "Todas"}\n${metrics}\n\nConsideração: ${item.comment}`;
    return `https://wa.me/?text=${encodeURIComponent(message)}`;
  }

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
  useEffect(() => {
    if (!report?.filters || showModalities) return;
    const controller = new AbortController();
    setProtheusOrders(null); setProtheusOrdersError(""); setProtheusOrdersLoading(true);
    const query = new URLSearchParams({ de: report.filters.de, ate: report.filters.ate });
    if (report.filters.filial) query.set("filial", report.filters.filial);
    if (report.filters.vendedor) query.set("vendedor", report.filters.vendedor);
    void fetch(`/api/crm/protheus-orders?${query}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data = await response.json() as ProtheusOrders & { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível consultar os pedidos no Protheus.");
      if (!controller.signal.aborted) setProtheusOrders(data);
    }).catch((issue) => { if (!controller.signal.aborted) setProtheusOrdersError((issue as Error).message); })
      .finally(() => { if (!controller.signal.aborted) setProtheusOrdersLoading(false); });
    return () => controller.abort();
  }, [report?.filters?.de, report?.filters?.ate, report?.filters?.filial, report?.filters?.vendedor, showModalities]);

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
  const ordersMetric = protheusOrders ? { anterior: protheusOrders.previousYear, atual: protheusOrders.currentYear,
    crescimento: protheusOrders.previousYear ? protheusOrders.currentYear / protheusOrders.previousYear - 1 : null } : null;
  const comparisonRows = comparison ? [
    { label: "Faturamento", values: comparison.metricas.faturamento, format: (value: number) => brl.format(value) },
    { label: "Clientes", values: comparison.metricas.clientes, format: (value: number) => integer.format(value) },
    { label: "Pedidos no Protheus", values: ordersMetric, format: (value: number) => integer.format(value) },
    { label: "Ticket médio (REP001)", values: comparison.metricas.ticketMedio, format: (value: number) => brl.format(value) },
  ] : [];
  return <div className="min-h-screen bg-[var(--background)]"><header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
    <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">CRM</h1></div>
    <nav aria-label="Navegação"><a href="/" className="admin-link">Voltar ao início</a></nav>
  </div></header><main className="site-container pb-16 pt-7 crm-main">
    {!showModalities && <section className="surface-card crm-intro"><div><p className="section-eyebrow">HISTÓRICO DESDE JANEIRO DE 2024</p><h2 className="page-title">CRM gerencial</h2><p className="toolbox-muted mt-2">Vendas, clientes, vendedores e evolução em uma base única. Os indicadores acompanham o último mês disponível e os filtros selecionados.</p></div>{report?.latest && <span className="crm-period-badge">Base até {monthLabel(report.latest)}</span>}</section>}
    {!showModalities && isOwner && <section className="surface-card crm-import"><div><p className="section-eyebrow">ATUALIZAÇÃO SEMANAL · SOMENTE ADMINISTRADOR</p><h3>Enviar mês acumulado</h3><p className="toolbox-muted mt-2">Toda segunda, envie o XLSX original “REP001 Vendas x Clientes” com todas as vendas do mês até o domingo anterior. Série e Contato são ignorados, e CGC é reconhecido como CPF/CNPJ. O modelo “Base dados” também continua aceito. O envio substitui integralmente esse mês, sem duplicar registros; os demais meses permanecem no histórico. Envie um mês por arquivo.</p></div><div className="crm-import-controls"><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setFeedback(null); }} disabled={uploading} /><button type="button" className="primary-button" disabled={!file || uploading || !report?.storageAvailable} onClick={() => void upload()}><FileUp size={16} /> {uploading ? "Atualizando…" : "Substituir mês"}</button></div>{feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role="status">{feedback.text}</p>}{report && !report.storageAvailable && <p className="storage-warning">O banco de dados está indisponível para novos envios; o histórico permanece consultável.</p>}{report?.imports?.length ? <p className="surface-note">Última atualização: {monthLabel(report.imports[report.imports.length - 1].month)} · {report.imports[report.imports.length - 1].filename} · {integer.format(report.imports[report.imports.length - 1].rowCount)} linhas</p> : null}</section>}
    {!showModalities && <section className="surface-card"><div className="surface-heading"><h3>Filtros</h3><span className="surface-note">Aplicados a todas as análises</span></div><div className="crm-filters">
      <label className="filter-label">De<select value={from || report?.filters?.de || ""} onChange={(event) => changeFilter(setFrom, event.target.value)}>{report?.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Até<select value={to || report?.filters?.ate || ""} onChange={(event) => changeFilter(setTo, event.target.value)}>{report?.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Filial<select value={branch} onChange={(event) => { changeFilter(setBranch, event.target.value); setSeller(""); }} disabled={crmBranches.length === 1}>{crmBranches.length !== 1 && <option value="">{crmBranches.length ? "Todas as minhas filiais" : "Todas as filiais"}</option>}{(crmBranches.length ? crmBranches : report?.branches ?? []).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <label className="filter-label">Vendedor<select value={seller} onChange={(event) => changeFilter(setSeller, event.target.value)}><option value="">Todos os vendedores</option>{report?.sellers.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
    </div></section>}
    <nav className="crm-tabs" aria-label="Abas do CRM">{CRM_TABS.map((item) => <button key={item.id} type="button" className={!showModalities && item.id === tab ? "crm-tab active" : "crm-tab"} aria-current={!showModalities && item.id === tab ? "page" : undefined} onClick={() => { setShowModalities(false); selectTab(item.id); }}>{item.label}</button>)}{canAccessModalities && <button type="button" className={showModalities ? "crm-tab active" : "crm-tab"} aria-current={showModalities ? "page" : undefined} onClick={() => setShowModalities(true)}>NFE e NFS-E</button>}</nav>
    {showModalities && canAccessModalities && <CrmModalities isOwner={isOwner} crmBranches={crmBranches} />}
    {!showModalities && error && <p className="upload-error" role="alert">{error}</p>}
    {!showModalities && loading && !report && <section className="surface-card"><p>Carregando o histórico do CRM…</p></section>}
    {!showModalities && report && <>
      <div className="crm-section-heading"><div><p className="section-eyebrow">{monthLabel(report.filters?.de || "")} A {monthLabel(report.filters?.ate || "")}</p><h3>{selectedTab}</h3></div>{tab !== "executivo" && <div className="crm-table-actions"><input aria-label="Buscar na tabela" placeholder="Buscar na tabela" value={search} onChange={(event) => changeFilter(setSearch, event.target.value)} /><a className="primary-button" href={`/api/crm/export?${params}`}><ArrowDownToLine size={16} /> Exportar CSV</a></div>}</div>
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && totals && <div className="crm-metrics">
        {[ ["Faturamento", brl.format(totals.faturamento)], ["Clientes", integer.format(totals.clientes)], ["Pedidos no Protheus", protheusOrdersLoading ? "Consultando…" : protheusOrders ? integer.format(protheusOrders.count) : "—"], ["Ticket médio (REP001)", brl.format(totals.ticketMedio)], ["Ativos", integer.format(totals.ativos)], ["Atenção", integer.format(totals.atencao)], ["Inativos", integer.format(totals.inativos)], ["Novos " + (report.filters?.ate?.slice(0,4) || ""), integer.format(totals.novos)], ["Recuperados recentes", integer.format(totals.recuperados)] ].map(([label,value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p></div>)}
      </div>}
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && !report.filters?.filial && new Set<string>(report.branches).has("PERFILAR") && <p className="crm-comparison-note">Pedidos no Protheus: apenas filiais 0101 a 0112. PERFILAR não consta nos acessos da API atual.</p>}
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && protheusOrdersError && <p className="upload-error" role="status">Pedidos no Protheus indisponíveis: {protheusOrdersError}</p>}
      {tab === "ranking" && commentsError && <p className="upload-error" role="alert">{commentsError}</p>}
      {tab !== "executivo" && <CrmTable report={report} tab={tab} page={page} onPage={setPage} comments={commentsByRow} onOpen={openComment} onList={() => setCommentListOpen(true)} onAdminList={isOwner ? () => void openAdminComments() : undefined} />}
      {(tab === "executivo" || tab === "vendedores" || tab === "individual") && <div className="crm-chart-grid"><section className="surface-card"><div className="surface-heading"><h3>Evolução mensal</h3></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={report.trend}><defs><linearGradient id="crmFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4da4eb" stopOpacity={0.5} /><stop offset="100%" stopColor="#4da4eb" stopOpacity={0.02} /></linearGradient></defs><CartesianGrid stroke="#375574" strokeDasharray="3 5" /><XAxis dataKey="mes" tickFormatter={(value: string) => value.slice(4)+"/"+value.slice(2,4)} stroke="#9db4cc" fontSize={11} /><YAxis tickFormatter={(value: number) => `${Math.round(value/1_000_000)} mi`} stroke="#9db4cc" fontSize={11} /><Tooltip formatter={(value) => brl.format(Number(value ?? 0))} labelFormatter={(value) => monthLabel(String(value))} /><Area type="monotone" dataKey="faturamento" stroke="#4da4eb" strokeWidth={2} fill="url(#crmFill)" /></AreaChart></ResponsiveContainer></div></section>
        <section className="surface-card"><div className="surface-heading"><h3>Comparativo anual</h3></div>{comparison && <><div className="crm-comparison-scroll"><table className="crm-comparison-table"><caption className="sr-only">Comparativo de janeiro até o mês selecionado nos dois anos</caption><thead><tr><th>Indicador</th><th>Jan–{String(comparison.ateMes).padStart(2, "0")}/{comparison.anoAnterior}</th><th>Jan–{String(comparison.ateMes).padStart(2, "0")}/{comparison.anoAtual}</th><th>Variação</th></tr></thead><tbody>{comparisonRows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.values ? row.format(row.values.anterior) : "—"}</td><td>{row.values ? row.format(row.values.atual) : "—"}</td><td className={!row.values || row.values.crescimento === null ? "" : row.values.crescimento < 0 ? "crm-negative" : "crm-positive"}>{!row.values || row.values.crescimento === null ? "—" : percent.format(row.values.crescimento)}</td></tr>)}</tbody></table></div><p className="crm-comparison-note">Pedidos: SC5 do Protheus por data de emissão, inclusive pedidos ainda não faturados. Faturamento e ticket médio seguem a planilha REP001.</p></>}</section></div>}
      {tab === "vendedores" && report.sellerHighlights && <div className="crm-metrics">
        {[["Maior faturamento", report.sellerHighlights.maiorFaturamento?.vendedor, brl.format(report.sellerHighlights.maiorFaturamento?.faturamento ?? 0)], ["Maior carteira", report.sellerHighlights.maiorCarteira?.vendedor, integer.format(report.sellerHighlights.maiorCarteira?.clientes ?? 0)], ["Maior perda", report.sellerHighlights.maiorPerda?.vendedor, integer.format(report.sellerHighlights.maiorPerda?.perdidos ?? 0)], ["Maior recuperação", report.sellerHighlights.maiorRecuperacao?.vendedor, integer.format(report.sellerHighlights.maiorRecuperacao?.recuperados ?? 0)]].map(([label, vendor, value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="surface-note">{vendor}</p></div>)}
      </div>}
      {tab === "executivo" && <div className="crm-three-col"><section className="surface-card"><h3>Top clientes</h3><ol className="crm-rank-list">{report.customerRanking.map((r) => <li key={r.documento}><span>{r.cliente}</span><strong>{brl.format(r.totalGeral)}</strong></li>)}</ol></section><section className="surface-card"><h3>Top vendedores</h3><ol className="crm-rank-list">{report.sellerRanking.map((r) => <li key={r.vendedor}><span>{r.vendedor}</span><strong>{brl.format(r.faturamento)}</strong></li>)}</ol></section><section className="surface-card"><h3>Filiais</h3><ol className="crm-rank-list">{report.branchRanking.map((r) => <li key={r.filial}><span>{r.filial}</span><strong>{brl.format(r.faturamento)}</strong></li>)}</ol></section></div>}
      {tab === "individual" && !seller && <p className="storage-warning">Selecione um vendedor no filtro para abrir o painel individual.</p>}
      {loading && <p className="surface-note">Atualizando resultados…</p>}
    </>}
  </main>
    {commentListOpen && <div className="crm-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommentListOpen(false); }}><section className="crm-modal" role="dialog" aria-modal="true" aria-label="Meus comentários"><div className="crm-modal-heading"><div><p className="section-eyebrow">CONSIDERAÇÕES</p><h3>Meus comentários</h3></div><button type="button" className="crm-modal-close" aria-label="Fechar" onClick={() => setCommentListOpen(false)}><X size={18} /></button></div>{comments.length ? <div className="crm-comment-list">{comments.map((item) => <button type="button" key={item.key} onClick={() => openSavedComment(item)}><strong>{item.seller}</strong><span>{monthLabel(item.fromMonth)} a {monthLabel(item.toMonth)} · {item.branch || "Todas as filiais"}{item.sellerFilter ? " · Filtro individual" : ""}</span><p>{item.comment}</p></button>)}</div> : <p className="toolbox-muted">Nenhum comentário salvo ainda.</p>}</section></div>}
    {isOwner && adminListOpen && <div className="crm-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAdminListOpen(false); }}><section className="crm-modal" role="dialog" aria-modal="true" aria-label="Todas as anotações do CRM"><div className="crm-modal-heading"><div><p className="section-eyebrow">VISÃO DO ADMINISTRADOR</p><h3>Todas as anotações</h3></div><button type="button" className="crm-modal-close" aria-label="Fechar" onClick={() => setAdminListOpen(false)}><X size={18} /></button></div>{adminCommentsLoading ? <p className="toolbox-muted">Carregando anotações…</p> : adminCommentsError ? <p className="upload-error" role="alert">{adminCommentsError}</p> : adminComments.length ? <div className="crm-comment-list crm-admin-comment-list">{adminComments.map((item) => <article key={item.key}><strong>{item.seller}</strong><span>{item.username} · {monthLabel(item.fromMonth)} a {monthLabel(item.toMonth)} · {item.branch || "Todas as filiais"} · {new Date(item.updatedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</span><p>{item.comment}</p></article>)}</div> : <p className="toolbox-muted">Nenhuma anotação salva ainda.</p>}</section></div>}
    {commentDialog && <div className="crm-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommentDialog(null); }}><section className="crm-modal" role="dialog" aria-modal="true" aria-label={`Considerações sobre ${String(commentDialog.row.vendedor)}`}><div className="crm-modal-heading"><div><p className="section-eyebrow">RANKING VENDEDORES · CONSIDERAÇÕES</p><h3>{String(commentDialog.row.vendedor)}</h3><p className="surface-note">{monthLabel(commentDialog.scope.fromMonth)} a {monthLabel(commentDialog.scope.toMonth)} · {commentDialog.scope.branch || "Todas as filiais"}</p></div><button type="button" className="crm-modal-close" aria-label="Fechar" onClick={() => setCommentDialog(null)}><X size={18} /></button></div><div className="crm-comment-metrics">{crmColumns("ranking").map((column) => <div key={column.key}><span>{column.label}</span><strong>{display(crmValue(commentDialog.row, column.key), column)}</strong></div>)}</div><label className="crm-comment-label" htmlFor="crm-comment-text">Sua consideração</label><textarea id="crm-comment-text" value={commentDraft} onChange={(event) => setCommentDraft(event.target.value)} maxLength={2000} rows={5} placeholder="Escreva sua análise sobre este vendedor neste período..." /><div className="crm-comment-footer"><span className="surface-note">{commentDraft.length}/2.000 caracteres</span><div><button type="button" className="primary-button" disabled={!commentDraft.trim() || savingComment || deletingComment} onClick={() => void saveComment()}>{savingComment ? "Salvando…" : "Salvar comentário"}</button>{commentDialog.item && <a className="toolbox-action crm-whatsapp-link" href={whatsappLink(commentDialog.item)} target="_blank" rel="noopener noreferrer">Compartilhar no WhatsApp</a>}{commentDialog.item && !confirmDeleteComment && <button type="button" className="toolbox-action crm-delete-button" disabled={savingComment || deletingComment} onClick={() => setConfirmDeleteComment(true)}><Trash2 size={14} /> Excluir comentário</button>}</div></div>{confirmDeleteComment && <div className="crm-delete-confirm" role="alert"><p>Excluir este comentário? Esta ação não pode ser desfeita.</p><div><button type="button" className="toolbox-action" disabled={deletingComment} onClick={() => setConfirmDeleteComment(false)}>Cancelar</button><button type="button" className="toolbox-action crm-delete-button" disabled={deletingComment} onClick={() => void deleteComment()}>{deletingComment ? "Excluindo…" : "Confirmar exclusão"}</button></div></div>}{commentFeedback && <p className={commentFeedback === "Consideração salva." ? "upload-success" : "upload-error"} role="status">{commentFeedback}</p>}</section></div>}
  </div>;
}

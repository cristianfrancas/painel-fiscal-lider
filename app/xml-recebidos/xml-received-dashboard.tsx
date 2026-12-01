"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileArchive, RefreshCw } from "lucide-react";

type Invoice = { id: string; branch: string; accessKey: string; supplierName: string | null; supplierCnpj: string | null; invoiceNumber: string | null; issueDate: string | null; amountCents: number | null; hasSummary: number; hasFullXml: number; canceled: number; eventCount: number; firstSeenAt: string; ciencia: string | null; bookkeeping: string | null };
type Bookkeeping = { status: "booked" | "unbooked" | "review"; detail: string; entryDate?: string | null; entryTime?: string | null; checkedAt: string };
type Cursor = { branch: string; cnpj: string; lastNsu: string; maxNsu: string; lastCheckedAt: string | null; nextCheckAt: string | null; lastStatus: string | null; lastError: string | null };
type Run = { branch: string; checkedAt: string; statusCode: string; documentCount: number; message: string | null };
type Payload = { records: Invoice[]; hasMore: boolean; summary: { total: number; full: number; summary: number; canceled: number; awaitingCiencia: number; booked: number; unbooked: number; review: number; pending: number } | null; branches: { code: string; city: string; displayName: string; uf: string; cnpj: string }[]; cursors: Cursor[]; runs: Run[]; syncConfigured: boolean; manualSyncConfigured: boolean; owner: boolean; access: { fiscal: boolean; transfers: boolean; toolbox: boolean; crm: boolean; orderInvoice: boolean } };
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const date = (value: string | null) => value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const canGiveCiencia = (row: Invoice) => Boolean(row.hasSummary && !row.hasFullXml && !row.canceled && !row.ciencia);
const cienciaProtocol = (value: string | null) => { try { return value ? (JSON.parse(value) as { protocol?: string }).protocol : null; } catch { return null; } };
const bookkeeping = (value: string | null): Bookkeeping | null => { try { const parsed = value ? JSON.parse(value) as Bookkeeping : null; return parsed && ["booked", "unbooked", "review"].includes(parsed.status) ? parsed : null; } catch { return null; } };
const bookkeepingLabel = (value: Bookkeeping | null) => {
  if (!value) return "Aguardando conferência";
  if (value.status === "unbooked") return "Não escriturado";
  if (value.status === "review") return "A conferir";
  const day = value.entryDate && /^\d{8}$/.test(value.entryDate) ? `${value.entryDate.slice(6, 8)}/${value.entryDate.slice(4, 6)}/${value.entryDate.slice(0, 4)}` : value.entryDate && /^\d{4}-\d{2}-\d{2}$/.test(value.entryDate) ? date(value.entryDate) : null;
  const time = value.entryTime?.replace(/^(\d{2}):?(\d{2})(?::?\d{2})?$/, "$1:$2");
  return day && time ? `Escriturado · ${day} ${time}` : "Escriturado";
};

export function XmlReceivedDashboard() {
  const [filters, setFilters] = useState({ branch: "", supplier: "", number: "", key: "", from: "", to: "", status: "", bookkeeping: "" });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [syncBranch, setSyncBranch] = useState("0101");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [bookkeepingBusy, setBookkeepingBusy] = useState(false);
  const [bookkeepingMessage, setBookkeepingMessage] = useState("");
  const [manifestBusy, setManifestBusy] = useState(false);
  const [manifestMessage, setManifestMessage] = useState("");
  const [manifestProgress, setManifestProgress] = useState<{ completed: number; total: number; accepted: number; rejected: number } | null>(null);
  const pageIds = data?.records.map((row) => row.id) ?? [];
  const selectedForCiencia = data?.records.filter((row) => selected.includes(row.id) && canGiveCiencia(row)).map((row) => row.id) ?? [];
  const load = useCallback(async (preserveSelection = false) => {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ ...applied, page: String(page) });
      const response = await fetch(`/api/xml-recebidos?${params}`, { cache: "no-store" });
      const payload = await response.json() as Payload & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível consultar os documentos.");
      setData(payload); if (!preserveSelection) setSelected([]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha na consulta."); }
    finally { setBusy(false); }
  }, [applied, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(true); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);
  const latestCheck = data?.cursors.map((item) => item.lastCheckedAt).filter((value): value is string => Boolean(value)).sort().at(-1);

  async function downloadZip() {
    if (!selected.length || selected.length > 20) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/xml-recebidos/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: selected }) });
      if (!response.ok) { const payload = await response.json().catch(() => ({})) as { error?: string }; throw new Error(payload.error ?? "Não foi possível baixar o ZIP."); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = url; link.download = "xml-recebidos.zip"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha no download."); }
    finally { setBusy(false); }
  }

  async function syncNow() {
    setSyncBusy(true); setSyncMessage("");
    try {
      const response = await fetch("/api/xml-recebidos/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branch: syncBranch }) });
      const payload = await response.json() as { error?: string; results?: { status: string; documents?: number; message?: string; nextCheckAt?: string }[] };
      if (!response.ok) throw new Error(payload.error ?? "Falha na consulta à SEFAZ.");
      const result = payload.results?.[0];
      setSyncMessage(result?.status === "138" ? `${result.documents ?? 0} documento(s) recebido(s) da SEFAZ.`
        : result?.status === "137" ? "Consulta concluída: nenhum documento novo disponível."
        : result?.status === "656" ? `SEFAZ recusou a consulta por consumo indevido. ${result.message ?? ""}`
        : result?.status === "cooldown" || result?.status === "skipped" ? `Consulta em espera. ${result.message ?? (result.nextCheckAt ? `Permitida após ${new Date(result.nextCheckAt).toLocaleString("pt-BR")}.` : "")}`
        : result?.message ?? "Consulta concluída.");
      await load();
    } catch (reason) { setSyncMessage(reason instanceof Error ? reason.message : "Falha na consulta."); }
    finally { setSyncBusy(false); }
  }

  async function compareNow() {
    setBookkeepingBusy(true); setBookkeepingMessage("");
    try {
      const response = await fetch("/api/xml-recebidos/escrituracao", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branch: syncBranch }), cache: "no-store" });
      const payload = await response.json() as { error?: string; months?: { compared: number; booked: number; unbooked: number; review: number }[]; errors?: { month: string; message: string }[] };
      if (!response.ok) throw new Error(payload.error ?? payload.errors?.[0]?.message ?? "Não foi possível consultar a SF1.");
      const totals = (payload.months ?? []).reduce((sum, month) => ({ compared: sum.compared + month.compared,
        booked: sum.booked + month.booked, unbooked: sum.unbooked + month.unbooked, review: sum.review + month.review }),
        { compared: 0, booked: 0, unbooked: 0, review: 0 });
      setBookkeepingMessage(`Filial ${syncBranch}: ${totals.compared} XML(s) conferido(s), ${totals.booked} escriturado(s), ${totals.unbooked} não escriturado(s), ${totals.review} a conferir.${payload.errors?.length ? ` ${payload.errors.length} mês(es) não atualizado(s): ${payload.errors[0].message}` : ""}`);
      await load(true);
    } catch (reason) { setBookkeepingMessage(reason instanceof Error ? reason.message : "Falha na conferência com a SF1."); }
    finally { setBookkeepingBusy(false); }
  }

  async function resumeFromSefaz(branch: string, nsu: string, localNsu: string) {
    if (!window.confirm(`A SEFAZ informou o NSU ${nsu}, mas este painel parou em ${localNsu}. Retomar desse ponto pode deixar XMLs anteriores fora do histórico. Deseja registrar a lacuna e continuar após o intervalo de espera?`)) return;
    setSyncBusy(true); setSyncMessage("");
    try {
      const response = await fetch("/api/xml-recebidos/resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branch, sefazNsu: nsu }) });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível retomar o NSU.");
      setSyncMessage(result.message ?? "NSU retomado.");
      await load();
    } catch (reason) { setSyncMessage(reason instanceof Error ? reason.message : "Falha na retomada."); }
    finally { setSyncBusy(false); }
  }

  async function giveCiencia(selectedIds?: string[]) {
    if (selectedIds && !selectedIds.length) return;
    setManifestBusy(true); setManifestMessage(selectedIds ? "" : "Preparando a lista de notas aptas..."); setManifestProgress(null);
    let accepted = 0;
    const rejected: { id: string; status: string; message: string }[] = [];
    try {
      let ids = selectedIds;
      if (!ids) {
        ids = [];
        let cursor: string | null = null;
        for (let page = 0; page < 200; page++) {
          const query = cursor ? `?after=${encodeURIComponent(cursor)}` : "";
          const response = await fetch(`/api/xml-recebidos/ciencia-pendentes${query}`, { cache: "no-store" });
          const payload = await response.json() as { ids?: string[]; nextCursor?: string | null; error?: string };
          if (!response.ok || !Array.isArray(payload.ids)) throw new Error(payload.error ?? "Não foi possível listar as notas aptas para Ciência.");
          ids.push(...payload.ids);
          if (!payload.nextCursor) break;
          if (payload.nextCursor === cursor || page === 199) throw new Error("A lista de notas não pôde ser concluída. Tente novamente.");
          cursor = payload.nextCursor;
        }
      }
      if (!ids.length) { setManifestMessage("Nenhuma nota apta para Ciência no momento."); return; }
      if (!window.confirm(`Registrar Ciência da Operação na SEFAZ para ${ids.length} NF-e${selectedIds ? " selecionada(s)" : " de todas as filiais e páginas"}? Essa ação fica registrada em cada nota e exige manifestação conclusiva posterior. O XML completo pode levar algum tempo para ser distribuído.`)) {
        setManifestMessage("Ciência não iniciada.");
        return;
      }
      setManifestMessage("");
      setManifestProgress({ completed: 0, total: ids.length, accepted: 0, rejected: 0 });
      for (let start = 0; start < ids.length; start += 20) {
        const batch = ids.slice(start, start + 20);
        const response = await fetch("/api/xml-recebidos/manifest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: batch }), cache: "no-store" });
        const payload = await response.json() as { error?: string; results?: { id: string; status: string; protocol: string | null; message: string }[] };
        if (!response.ok || payload.results?.length !== batch.length) throw new Error(payload.error ?? "A SEFAZ não confirmou todas as notas do lote. Confira o resultado antes de repetir.");
        accepted += payload.results.filter((item) => item.status === "135" && item.protocol).length;
        rejected.push(...payload.results.filter((item) => item.status !== "135" || !item.protocol));
        setManifestProgress({ completed: start + batch.length, total: ids.length, accepted, rejected: rejected.length });
      }
      setManifestMessage(`${accepted} Ciência(s) registrada(s) na SEFAZ.${rejected.length ? ` ${rejected.length} não registrada(s). Exemplos: ${rejected.slice(0, 5).map((item) => `${item.id.split(":")[0]} / ${item.id.slice(-9)} — ${item.status} ${item.message}`).join("; ")}` : " A próxima distribuição poderá trazer o XML completo."}`);
    } catch (reason) { setManifestMessage(`${accepted} Ciência(s) confirmada(s) antes da interrupção. ${reason instanceof Error ? reason.message : "Falha ao registrar Ciência."}`); }
    finally { await load(); setManifestBusy(false); }
  }

  return <main style={{ maxWidth: 1440, margin: "0 auto", padding: "28px 22px 60px", color: "var(--foreground)" }}>
    <nav className="page-back-nav" aria-label="Navegação"><a href="/" className="admin-link">Voltar ao início</a></nav>
    <div className="xml-hero">
      <div><p className="xml-eyebrow">PAINEL FISCAL · DOCUMENTOS DE ENTRADA</p><h1>XML Recebidos</h1><p>Consulte NF-e emitidas para as filiais, acompanhe o XML e confira o lançamento no Protheus.</p></div>
      <button type="button" onClick={() => void load()} disabled={busy} className="xml-button"><RefreshCw size={16} /> Atualizar tela</button>
    </div>
    <section className="xml-overview" aria-label="Visão geral dos XMLs">
      <div><span>Documentos na base</span><strong>{integer.format(data?.summary?.total ?? 0)}</strong><small>Filiais permitidas para seu acesso</small></div>
      <div><span>XML completo</span><strong>{integer.format(data?.summary?.full ?? 0)}</strong><small>Disponível para baixar e ver DANFE</small></div>
      <div><span>Somente resumo</span><strong>{integer.format(data?.summary?.summary ?? 0)}</strong><small>{integer.format(data?.summary?.awaitingCiencia ?? 0)} aguardando Ciência</small></div>
      <div><span>Canceladas</span><strong>{integer.format(data?.summary?.canceled ?? 0)}</strong><small>Separadas dos documentos ativos</small></div>
      <div><span>Escriturados</span><strong>{integer.format(data?.summary?.booked ?? 0)}</strong><small>Conferidos pela chave na SF1</small></div>
      <div><span>Não escriturados</span><strong>{integer.format(data?.summary?.unbooked ?? 0)}</strong><small>Não encontrados na SF1 consultada</small></div>
    </section>
    <div className="xml-routine"><span><strong>Busca e conferência com Protheus:</strong> de hora em hora</span><span><strong>Ciência automática:</strong> diariamente a partir das 07h (horário de Brasília)</span><span><strong>Última busca:</strong> {latestCheck ? new Date(latestCheck).toLocaleString("pt-BR") : "ainda não registrada"}</span></div>
    <section className="xml-card" style={{ marginTop: 24 }}>
      <strong>{data?.syncConfigured ? "Conector configurado" : "Consulta à SEFAZ ainda não ativada"}</strong>
      <p>{data?.syncConfigured ? "O histórico abaixo mostra as consultas reais recebidas do conector. A tela pode ser atualizada sem iniciar uma nova consulta à SEFAZ." : "O painel está preparado para armazenar e pesquisar documentos reais. A sincronização exige um conector de nuvem com certificado A1; nenhuma consulta foi simulada."}</p>
      <p>O painel consulta cada CNPJ por NSU de hora em hora. Às 07h, registra automaticamente a Ciência nas notas ativas que chegaram apenas como resumo. O XML completo pode chegar em uma consulta seguinte; a Ciência não substitui a manifestação conclusiva.</p>
      {data?.owner && <div className="xml-sync"><label>Filial<select value={syncBranch} onChange={(event) => setSyncBranch(event.target.value)}>{data.branches.map((branch) => <option key={branch.code} value={branch.code}>{branch.code} · {branch.displayName}</option>)}</select></label><button type="button" className="xml-button" onClick={() => void syncNow()} disabled={!data.manualSyncConfigured || syncBusy || Boolean(data.cursors.find((item) => item.branch === syncBranch)?.nextCheckAt && new Date(data.cursors.find((item) => item.branch === syncBranch)!.nextCheckAt!).getTime() > Date.now())}>{syncBusy ? "Consultando SEFAZ..." : "Consultar SEFAZ agora"}</button><button type="button" className="xml-button" onClick={() => void compareNow()} disabled={bookkeepingBusy}>{bookkeepingBusy ? "Conferindo SF1..." : "Conferir escrituração agora"}</button>{!data.manualSyncConfigured && <small>Consulta manual aguardando publicação do conector.</small>}{syncMessage && <p role="status">{syncMessage}</p>}{bookkeepingMessage && <p role="status">{bookkeepingMessage}</p>}</div>}
    </section>
    <form className="xml-card" style={{ marginTop: 18 }} onSubmit={(event) => { event.preventDefault(); setPage(1); setApplied({ ...filters }); }}>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 16 }}>Pesquisar documentos</h2>
      <div className="xml-filters">
        <label>Filial<select value={filters.branch} onChange={(event) => setFilters({ ...filters, branch: event.target.value })}><option value="">Todas</option>{data?.branches.map((branch) => <option key={branch.code} value={branch.code}>{branch.code} · {branch.displayName}/{branch.uf}</option>)}</select></label>
        <label>Fornecedor / CNPJ<input value={filters.supplier} onChange={(event) => setFilters({ ...filters, supplier: event.target.value })} /></label>
        <label>Número NF-e<input inputMode="numeric" value={filters.number} onChange={(event) => setFilters({ ...filters, number: event.target.value })} /></label>
        <label>Chave de acesso<input inputMode="numeric" value={filters.key} onChange={(event) => setFilters({ ...filters, key: event.target.value })} /></label>
        <label>Emissão desde<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
        <label>Emissão até<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
        <label>Situação<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todas</option><option value="full">XML completo</option><option value="summary">Somente resumo</option><option value="science">Ciência registrada</option><option value="awaiting_science">Aguardando Ciência</option><option value="canceled">Cancelada</option></select></label>
        <label>Escrituração<select value={filters.bookkeeping} onChange={(event) => setFilters({ ...filters, bookkeeping: event.target.value })}><option value="">Todas</option><option value="booked">Escriturado</option><option value="unbooked">Não escriturado</option><option value="review">A conferir</option><option value="pending">Aguardando conferência</option></select></label>
      </div>
      <button className="xml-button" type="submit" disabled={busy}>Pesquisar</button>
    </form>
    {error && <p role="alert" style={{ background: "#fee2e2", color: "#7f1d1d", padding: 12, borderRadius: 8, marginTop: 16 }}>{error}</p>}
    <section className="xml-card" style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><h2 style={{ fontSize: 18, fontWeight: 700 }}>Documentos encontrados</h2><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{data?.owner && <><button type="button" onClick={() => void giveCiencia()} disabled={!data.summary?.awaitingCiencia || manifestBusy} className="xml-button">Dar Ciência em todas ({integer.format(data.summary?.awaitingCiencia ?? 0)})</button><button type="button" onClick={() => void giveCiencia(selectedForCiencia)} disabled={!selectedForCiencia.length || manifestBusy} className="xml-button">Dar Ciência a {selectedForCiencia.length} selecionada(s)</button></>}<button type="button" onClick={() => void downloadZip()} disabled={!selected.length || selected.length > 20 || busy} className="xml-button"><FileArchive size={16} /> Baixar ZIP ({selected.length}/20)</button></div></div>
      {data?.owner && <p className="xml-all-note">“Dar Ciência em todas” inclui as notas aptas de todas as filiais e páginas, mesmo fora dos filtros atuais. A confirmação mostra a quantidade exata antes do envio.</p>}
      {manifestProgress && <div className="xml-progress" role="status" aria-live="polite"><label htmlFor="ciencia-progress">Ciência na SEFAZ: {integer.format(manifestProgress.completed)} de {integer.format(manifestProgress.total)} notas processadas ({Math.round(manifestProgress.completed / manifestProgress.total * 100)}%)</label><progress id="ciencia-progress" max={manifestProgress.total} value={manifestProgress.completed} /><small>{integer.format(manifestProgress.accepted)} confirmada(s) · {integer.format(manifestProgress.rejected)} não registrada(s){manifestBusy ? " · Aguarde a conclusão" : ""}</small></div>}
      {manifestMessage && <p role="status" style={{ marginTop: 12 }}>{manifestMessage}</p>}
      <div className="xml-bookkeeping-legend" aria-label="Legenda da escrituração"><span className="xml-bookkeeping is-booked">Escriturado</span><span className="xml-bookkeeping is-unbooked">Não escriturado</span><span className="xml-bookkeeping is-review">A conferir</span><span className="xml-bookkeeping is-pending">Aguardando conferência</span></div>
      <p className="xml-bookkeeping-help">A etiqueta considera a chave da NF-e na SF1 da filial. “A conferir” indica diferença ou pré-nota; falha de acesso à API não marca a nota como não escriturada. {integer.format(data?.summary?.pending ?? 0)} nota(s) aguardam a primeira conferência e {integer.format(data?.summary?.review ?? 0)} precisam de revisão.</p>
      {selected.length > 0 && <p style={{ marginTop: 10 }}>{selected.length} nota(s) selecionada(s) nesta página{data?.owner ? ` · ${selectedForCiencia.length} apta(s) para Ciência` : ""}. O ZIP aceita até 20 notas por vez; a Ciência é enviada em lotes de até 20.</p>}
      <div style={{ overflowX: "auto", marginTop: 14 }}><table className="xml-table"><thead><tr><th><input type="checkbox" aria-label="Selecionar todas as notas desta página" checked={pageIds.length > 0 && pageIds.every((id) => selected.includes(id))} disabled={manifestBusy} onChange={(event) => setSelected(event.target.checked ? pageIds : [])} /></th><th>Filial</th><th>NF-e</th><th>Fornecedor</th><th>CNPJ</th><th>Emissão</th><th>Valor</th><th>XML</th><th>Escrituração</th><th>Arquivo</th></tr></thead><tbody>
        {data?.records.map((row) => {
          const state = bookkeeping(row.bookkeeping);
          const appearance = row.canceled ? "is-canceled" : state ? `is-${state.status}` : "is-pending";
          return <tr key={row.id} className={`xml-row ${appearance}`}><td><input type="checkbox" aria-label={`Selecionar NF-e ${row.invoiceNumber ?? row.accessKey}`} checked={selected.includes(row.id)} disabled={manifestBusy} onChange={(event) => setSelected((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} /></td><td>{row.branch === "0101" ? "0101 · Matriz" : row.branch}</td><td title={row.accessKey}><strong>{row.invoiceNumber ?? "—"}</strong><small style={{ display: "block", maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis" }}>{row.accessKey}</small></td><td>{row.supplierName ?? "—"}</td><td>{row.supplierCnpj ?? "—"}</td><td>{date(row.issueDate)}</td><td>{row.amountCents === null ? "—" : brl.format(row.amountCents / 100)}</td><td><span className={`xml-status ${row.canceled ? "is-canceled" : row.hasFullXml ? "is-full" : row.ciencia ? "is-science" : "is-summary"}`}>{row.canceled ? "Cancelada" : row.hasFullXml ? "XML completo" : row.ciencia ? "Ciência registrada · aguardando XML" : row.hasSummary ? "Somente resumo" : "Evento"}</span></td><td><span className={`xml-bookkeeping ${appearance}`} title={state?.detail ?? "Aguardando a próxima conferência com a SF1"}>{row.canceled ? "Cancelada" : bookkeepingLabel(state)}</span>{state?.status === "review" && <small className="xml-bookkeeping-detail">{state.detail}</small>}</td><td><a href={`/api/xml-recebidos/download?id=${encodeURIComponent(row.id)}`} className="xml-download"><Download size={14} /> Baixar {row.hasFullXml ? "XML" : row.hasSummary ? "resumo" : "evento"}</a>{row.hasFullXml && <a href={`/api/xml-recebidos/danfe?id=${encodeURIComponent(row.id)}`} target="_blank" rel="noopener noreferrer" className="xml-download" style={{ display: "flex", marginTop: 5 }}>Ver DANFE</a>}{data.owner && canGiveCiencia(row) && <button type="button" onClick={() => void giveCiencia([row.id])} disabled={manifestBusy} className="xml-ciencia">Dar Ciência</button>}{row.ciencia && <small style={{ display: "block", marginTop: 5 }}>Protocolo {cienciaProtocol(row.ciencia) ?? "registrado"}</small>}{row.eventCount > 0 && <a href={`/api/xml-recebidos/download?id=${encodeURIComponent(row.id)}&kind=event`} className="xml-download" style={{ display: "flex", marginTop: 5 }}>Evento ({row.eventCount})</a>}</td></tr>;
        })}
        {!data?.records.length && <tr><td colSpan={10} style={{ textAlign: "center", padding: 32 }}>{busy ? "Carregando..." : "Nenhum documento nessa pesquisa."}</td></tr>}
      </tbody></table></div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 16 }}><button type="button" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page}</span><button type="button" disabled={!data?.hasMore || busy} onClick={() => setPage(page + 1)}>Próxima</button></div>
    </section>
    <section className="xml-card" style={{ marginTop: 18 }}><h2 style={{ fontSize: 18, fontWeight: 700 }}>Consulta por filial</h2><p>O NSU é controlado separadamente pelo CNPJ de cada filial. O código 656 indica que a SEFAZ recusou a sequência ou o intervalo de consulta.</p><div style={{ overflowX: "auto", marginTop: 12 }}><table className="xml-table"><thead><tr><th>Filial</th><th>CNPJ</th><th>Última consulta</th><th>Último NSU</th><th>Próxima consulta permitida</th><th>SEFAZ</th><th>Diagnóstico</th></tr></thead><tbody>{data?.branches.map((branch) => { const cursor = data.cursors.find((item) => item.cnpj === branch.cnpj); const sefazNsu = cursor?.lastError?.match(/^NSU_SEFAZ:(\d{15})$/)?.[1]; return <tr key={branch.code}><td>{branch.code} · {branch.displayName}</td><td>{branch.cnpj}</td><td>{cursor?.lastCheckedAt ? new Date(cursor.lastCheckedAt).toLocaleString("pt-BR") : "Ainda não consultada"}</td><td>{cursor?.lastNsu ?? "—"}</td><td>{cursor?.nextCheckAt ? new Date(cursor.nextCheckAt).toLocaleString("pt-BR") : "—"}</td><td>{cursor?.lastStatus ?? "—"}</td><td>{sefazNsu ? <>SEFAZ informou NSU {sefazNsu}.{data.owner && sefazNsu > (cursor?.lastNsu ?? "") && <><p>Retomar pode deixar XMLs anteriores fora desta base.</p><button type="button" style={{ marginTop: 6, padding: "8px 10px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontWeight: 700, cursor: "pointer" }} disabled={syncBusy} onClick={() => void resumeFromSefaz(branch.code, sefazNsu, cursor!.lastNsu)}>Retomar do NSU da SEFAZ</button></>}</> : cursor?.lastStatus === "656" ? "Aguarde o intervalo; veja o histórico abaixo." : "—"}</td></tr>; })}</tbody></table></div></section>
    <section className="xml-card" style={{ marginTop: 18 }}><h2 style={{ fontSize: 18, fontWeight: 700 }}>Histórico de sincronização</h2>{data?.runs.length ? <div style={{ overflowX: "auto", marginTop: 12 }}><table className="xml-table"><thead><tr><th>Data</th><th>Filial</th><th>Código SEFAZ</th><th>Documentos</th><th>Mensagem</th></tr></thead><tbody>{data.runs.map((run, index) => <tr key={`${run.checkedAt}:${index}`}><td>{new Date(run.checkedAt).toLocaleString("pt-BR")}</td><td>{run.branch}</td><td>{run.statusCode}</td><td>{run.documentCount}</td><td>{run.message ?? "—"}</td></tr>)}</tbody></table></div> : <p style={{ marginTop: 12 }}>Ainda não houve consulta real à SEFAZ.</p>}</section>
    <style jsx>{`.xml-hero{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;margin-top:20px;padding:22px 0}.xml-hero h1{font-size:clamp(28px,3vw,38px);line-height:1.15;font-weight:800}.xml-hero p:last-child{font-size:16px;color:var(--muted-foreground);margin-top:8px;max-width:740px}.xml-eyebrow{color:#2b8156;font-size:13px;font-weight:800;letter-spacing:1.5px}.xml-overview{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.xml-overview div{display:flex;flex-direction:column;gap:7px;background:var(--card);border:1px solid var(--border);border-left:4px solid #26764f;border-radius:12px;padding:16px;min-width:0}.xml-overview div:nth-child(3){border-left-color:#d99b28}.xml-overview div:nth-child(4){border-left-color:#bd4b4b}.xml-overview span{font-size:14px;font-weight:700}.xml-overview strong{font-size:clamp(24px,3vw,34px);line-height:1.1}.xml-overview small{font-size:13px;line-height:1.4;color:var(--muted-foreground)}.xml-routine{display:flex;gap:10px 26px;flex-wrap:wrap;margin-top:14px;padding:12px 16px;border:1px solid var(--border);border-radius:10px;color:var(--muted-foreground);font-size:14px}.xml-routine strong{color:var(--foreground)}.xml-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px}.xml-card p{line-height:1.5}.xml-sync{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-top:16px}.xml-sync label{display:flex;flex-direction:column;gap:5px;font-weight:650}.xml-sync select{padding:9px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground)}.xml-sync p{width:100%}.xml-button{display:inline-flex;align-items:center;gap:8px;background:#276b4b;color:#fff;border:0;border-radius:8px;padding:10px 15px;font-weight:700;cursor:pointer}.xml-button:disabled{opacity:.5;cursor:default}.xml-all-note{margin-top:10px;font-size:13px;color:var(--muted-foreground)}.xml-progress{display:flex;flex-direction:column;gap:7px;margin-top:14px;padding:13px;border:1px solid var(--border);border-radius:9px}.xml-progress label{font-weight:700}.xml-progress progress{width:100%;height:16px;accent-color:#276b4b}.xml-progress small{color:var(--muted-foreground)}.xml-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:16px}.xml-filters label{display:flex;flex-direction:column;gap:5px;font-size:14px;font-weight:600}.xml-filters input,.xml-filters select{width:100%;background:var(--background);color:var(--foreground);border:1px solid var(--border);border-radius:7px;padding:9px}.xml-table{width:100%;border-collapse:collapse;min-width:1000px;font-size:14px}.xml-table th,.xml-table td{text-align:left;border-bottom:1px solid var(--border);padding:11px;vertical-align:top}.xml-table th{font-weight:800;background:var(--background)}.xml-table tbody tr:hover{background:color-mix(in srgb,var(--foreground) 5%,transparent)}.xml-table small{overflow-wrap:anywhere;color:var(--muted-foreground)}.xml-status{display:inline-block;border-radius:999px;padding:5px 9px;font-size:13px;font-weight:700;white-space:nowrap}.xml-status.is-full{background:#15803d24;color:#147544}.xml-status.is-summary{background:#d99b2829;color:#8a5d04}.xml-status.is-science{background:#2563eb24;color:#2456a8}.xml-status.is-canceled{background:#b4231824;color:#a32217}.xml-download{display:inline-flex;align-items:center;gap:5px;color:#26764f;font-weight:700;white-space:nowrap}.xml-ciencia{display:block;margin-top:6px;padding:5px 8px;border:1px solid #276b4b;border-radius:6px;background:transparent;color:#276b4b;font-weight:700;cursor:pointer}.xml-ciencia:disabled{opacity:.5}@media(max-width:850px){.xml-overview{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:480px){.xml-overview{grid-template-columns:1fr}.xml-card{padding:16px}}`}</style>
    <style jsx>{`
      .xml-bookkeeping-legend{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
      .xml-bookkeeping-help{font-size:14px;color:var(--muted-foreground);margin-top:10px}
      .xml-bookkeeping{display:inline-flex;align-items:center;border-radius:999px;padding:5px 10px;font-size:13px;font-weight:750;white-space:nowrap}
      .xml-bookkeeping.is-booked{background:#d9f2e4;color:#075a32}
      .xml-bookkeeping.is-unbooked{background:#fde2e2;color:#8d1e1e}
      .xml-bookkeeping.is-review{background:#fff0c4;color:#704b00}
      .xml-bookkeeping.is-pending,.xml-bookkeeping.is-canceled{background:#e8ebef;color:#465466}
      .xml-bookkeeping-detail{display:block;max-width:240px;margin-top:5px;line-height:1.35}
      .xml-table tbody tr.xml-row.is-booked{background:color-mix(in srgb,#16a34a 10%,var(--card))}
      .xml-table tbody tr.xml-row.is-unbooked{background:color-mix(in srgb,#dc2626 11%,var(--card))}
      .xml-table tbody tr.xml-row.is-review{background:color-mix(in srgb,#d69e20 11%,var(--card))}
    `}</style>
  </main>;
}

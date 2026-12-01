"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileArchive, RefreshCw } from "lucide-react";

type Note = { id: string; branch: string; accessKey: string; supplierName: string | null; supplierCnpj: string | null;
  invoiceNumber: string | null; issueDate: string | null; amountCents: number | null; canceled: number; eventCount: number; bookkeeping: string | null };
type Bookkeeping = { status: "booked" | "unbooked" | "review"; detail: string; entryDate?: string | null; checkedAt?: string };
type Cursor = { branch: string; cnpj: string; lastNsu: string; lastCheckedAt: string | null; nextCheckAt: string | null; lastStatus: string | null; lastError: string | null };
type Run = { branch: string; checkedAt: string; status: string; documentCount: number; message: string | null };
type Payload = { records: Note[]; hasMore: boolean; summary: { total: number; canceled: number; booked: number; unbooked: number;
  review: number; pending: number; latestIssueDate: string | null }; periodStart: string;
  branches: { code: string; displayName: string; uf: string; cnpj: string }[]; cursors: Cursor[]; runs: Run[];
  owner: boolean; syncConfigured: boolean };
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const date = (value: string | null) => value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const initial = { branch: "", supplier: "", number: "", key: "", from: "", to: "", status: "", bookkeeping: "" };
const parseBookkeeping = (value: string | null): Bookkeeping | null => {
  try { const parsed = value ? JSON.parse(value) as Bookkeeping : null;
    return parsed && ["booked", "unbooked", "review"].includes(parsed.status) ? parsed : null;
  } catch { return null; }
};
const bookkeepingLabel = (value: Bookkeeping | null) => value?.status === "booked" ? "Escriturado"
  : value?.status === "unbooked" ? "Não escriturado" : value?.status === "review" ? "A conferir" : "Aguardando conferência";

export function NfseReceivedDashboard() {
  const [filters, setFilters] = useState(initial);
  const [applied, setApplied] = useState(initial);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [syncBranch, setSyncBranch] = useState("0101");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [bookkeepingBusy, setBookkeepingBusy] = useState(false);
  const [bookkeepingMessage, setBookkeepingMessage] = useState("");
  const pageIds = data?.records.map((row) => row.id) ?? [];
  function filterByBookkeeping(status: string) {
    const next = { ...filters, bookkeeping: applied.bookkeeping === status ? "" : status };
    setFilters(next); setApplied(next); setPage(1);
  }

  const load = useCallback(async (preserveSelection = false) => {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ ...applied, page: String(page) });
      const response = await fetch(`/api/xml-recebidos/nfse?${params}`, { cache: "no-store" });
      const result = await response.json() as Payload & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível consultar as NFS-e.");
      setData(result); if (!preserveSelection) setSelected([]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha na consulta."); }
    finally { setBusy(false); }
  }, [applied, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(true); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function syncNow() {
    setSyncBusy(true); setSyncMessage("");
    try {
      const response = await fetch("/api/xml-recebidos/nfse/sync", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branch: syncBranch }) });
      const result = await response.json() as { error?: string; results?: { status: string; documents?: number; events?: number; lastNsu?: string; message?: string }[] };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível consultar o ADN.");
      const item = result.results?.[0];
      setSyncMessage(item?.status === "DOCUMENTOS_LOCALIZADOS" ? item.documents || item.events
        ? `${item.documents ?? 0} NFS-e e ${item.events ?? 0} evento(s) do período recebidos.`
        : `NSU atualizado até ${item.lastNsu ?? "—"}. Nenhuma NFS-e dos últimos dois meses neste lote.`
        : item?.status === "NENHUM_DOCUMENTO_LOCALIZADO" ? "Consulta concluída: nenhum documento novo no ADN."
        : item?.status === "cooldown" || item?.status === "skipped" ? `Consulta em espera. ${item.message ?? ""}`
        : item?.message ?? "Consulta concluída.");
      await load();
    } catch (reason) { setSyncMessage(reason instanceof Error ? reason.message : "Falha na consulta."); }
    finally { setSyncBusy(false); }
  }

  async function compareNow() {
    setBookkeepingBusy(true); setBookkeepingMessage("");
    try {
      const response = await fetch("/api/xml-recebidos/nfse/escrituracao", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branch: syncBranch }) });
      const result = await response.json() as { error?: string; months?: { compared: number; booked: number; unbooked: number; review: number }[];
        errors?: { month: string; message: string }[] };
      if (!response.ok) throw new Error(result.error ?? result.errors?.[0]?.message ?? "Não foi possível conferir a SF1.");
      const totals = (result.months ?? []).reduce((sum, month) => ({ compared: sum.compared + month.compared,
        booked: sum.booked + month.booked, unbooked: sum.unbooked + month.unbooked, review: sum.review + month.review }),
        { compared: 0, booked: 0, unbooked: 0, review: 0 });
      setBookkeepingMessage(`Filial ${syncBranch}: ${totals.compared} NFS-e conferida(s), ${totals.booked} escriturada(s), ${totals.unbooked} não escriturada(s), ${totals.review} para revisão.${result.errors?.length ? ` ${result.errors.length} mês(es) não puderam ser conferidos.` : ""}`);
      await load();
    } catch (reason) { setBookkeepingMessage(reason instanceof Error ? reason.message : "Falha na conferência."); }
    finally { setBookkeepingBusy(false); }
  }

  async function downloadZip() {
    if (!selected.length || selected.length > 20) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/xml-recebidos/nfse/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: selected }) });
      if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error ?? "Não foi possível baixar o ZIP."); }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "nfse-recebidas.zip"; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha no download."); }
    finally { setBusy(false); }
  }

  const latest = data?.cursors.map((item) => item.lastCheckedAt).filter((value): value is string => Boolean(value)).sort().at(-1);
  return <main className="nfse-page">
    <nav className="page-back-nav" aria-label="Navegação"><a href="/" className="admin-link">Voltar ao início</a></nav>
    <header className="nfse-hero"><div><p className="nfse-eyebrow">PAINEL FISCAL · SERVIÇOS TOMADOS</p><h1>NFS-e recebidas</h1>
      <p>Consulte notas de serviço emitidas por prestadores para os CNPJs das filiais.</p></div>
      <button type="button" className="nfse-button" disabled={busy} onClick={() => void load()}><RefreshCw size={16} /> Atualizar tela</button></header>
    <div className="nfse-overview"><div><span>Documentos na base</span><strong>{integer.format(data?.summary?.total ?? 0)}</strong></div>
      <div><span>Ativas</span><strong>{integer.format((data?.summary?.total ?? 0) - (data?.summary?.canceled ?? 0))}</strong></div>
      <div><span>Canceladas</span><strong>{integer.format(data?.summary?.canceled ?? 0)}</strong></div>
      <div><span>Última consulta</span><strong className="nfse-date">{latest ? new Date(latest).toLocaleString("pt-BR") : "Ainda não realizada"}</strong></div>
      <div><span>Escrituradas</span><strong>{integer.format(data?.summary?.booked ?? 0)}</strong></div>
      <div><span>Não escrituradas</span><strong>{integer.format(data?.summary?.unbooked ?? 0)}</strong></div></div>
    <section className="nfse-card"><h2>Distribuição nacional</h2>
      <p>Mostramos notas emitidas desde {date(data?.periodStart ?? null)} e as novas daqui para frente. O ADN exige percorrer os NSUs anteriores para alcançar esse período; notas antigas não entram na lista. Cada filial tem seu próprio NSU. Emissão mais recente recebida: {date(data?.summary?.latestIssueDate ?? null)}. Uma NFS-e emitida hoje aparece depois que o ADN a disponibilizar para o CNPJ da filial.</p>
      {data?.owner && <div className="nfse-sync"><label>Filial<select value={syncBranch} onChange={(event) => setSyncBranch(event.target.value)}>
        {data.branches.map((branch) => <option key={branch.code} value={branch.code}>{branch.code} · {branch.displayName}</option>)}</select></label>
        <button type="button" className="nfse-button" disabled={!data.syncConfigured || syncBusy || Boolean(data.cursors.find((item) => item.branch === syncBranch)?.nextCheckAt && new Date(data.cursors.find((item) => item.branch === syncBranch)!.nextCheckAt!).getTime() > Date.now())}
          onClick={() => void syncNow()}>{syncBusy ? "Consultando o ADN…" : "Consultar agora"}</button>
        <button type="button" className="nfse-button" disabled={bookkeepingBusy} onClick={() => void compareNow()}>{bookkeepingBusy ? "Conferindo SF1…" : "Conferir escrituração agora"}</button>
        {!data.syncConfigured && <small>O conector ainda precisa ser publicado para NFS-e.</small>}
        {syncMessage && <p role="status">{syncMessage}</p>}{bookkeepingMessage && <p role="status">{bookkeepingMessage}</p>}</div>}</section>
    <section className="nfse-card nfse-list"><form onSubmit={(event) => { event.preventDefault(); setPage(1); setApplied({ ...filters }); }}>
      <h2>Pesquisar documentos</h2><div className="nfse-filters">
        <label>Filial<select value={filters.branch} onChange={(event) => setFilters({ ...filters, branch: event.target.value })}><option value="">Todas</option>{data?.branches.map((item) => <option key={item.code} value={item.code}>{item.code} · {item.displayName}/{item.uf}</option>)}</select></label>
        <label>Prestador / CNPJ<input value={filters.supplier} onChange={(event) => setFilters({ ...filters, supplier: event.target.value })} /></label>
        <label>Número NFS-e<input inputMode="numeric" value={filters.number} onChange={(event) => setFilters({ ...filters, number: event.target.value })} /></label>
        <label>Chave de acesso<input inputMode="numeric" value={filters.key} onChange={(event) => setFilters({ ...filters, key: event.target.value })} /></label>
        <label>Emissão desde<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
        <label>Emissão até<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
        <label>Situação<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todas</option><option value="active">Ativas</option><option value="canceled">Canceladas</option></select></label>
        <label>Escrituração<select value={filters.bookkeeping} onChange={(event) => setFilters({ ...filters, bookkeeping: event.target.value })}><option value="">Todas</option><option value="booked">Escriturado</option><option value="unbooked">Não escriturado</option><option value="review">A conferir</option><option value="pending">Aguardando conferência</option></select></label>
        <button className="nfse-button" type="submit" disabled={busy}>Pesquisar</button>
      </div></form>
      {error && <p className="nfse-error" role="alert">{error}</p>}
      <div className="nfse-results"><div className="nfse-results-head"><h2>Documentos encontrados</h2><button type="button" className="nfse-button" onClick={() => void downloadZip()} disabled={!selected.length || selected.length > 20 || busy}><FileArchive size={16} /> Baixar ZIP ({selected.length}/20)</button></div>
        <div className="nfse-bookkeeping-legend" role="group" aria-label="Filtrar por escrituração"><button type="button" className="nfse-bookkeeping is-booked" aria-pressed={applied.bookkeeping === "booked"} onClick={() => filterByBookkeeping("booked")}>Escriturado</button><button type="button" className="nfse-bookkeeping is-unbooked" aria-pressed={applied.bookkeeping === "unbooked"} onClick={() => filterByBookkeeping("unbooked")}>Não escriturado</button><button type="button" className="nfse-bookkeeping is-review" aria-pressed={applied.bookkeeping === "review"} onClick={() => filterByBookkeeping("review")}>A conferir</button><button type="button" className="nfse-bookkeeping is-pending" aria-pressed={applied.bookkeeping === "pending"} onClick={() => filterByBookkeeping("pending")}>Aguardando conferência</button></div>
        <p className="nfse-bookkeeping-help">A conferência usa filial, número, CNPJ do prestador e emissão. O valor da SF1 pode coincidir com o bruto ou o líquido da NFS-e após retenções; só há divergência de valor quando não coincide com nenhum deles. “A conferir” também inclui pré-notas. Uma falha na consulta ao Protheus não marca a NFS-e como não escriturada.</p>
        <div className="nfse-table-wrap"><table className="nfse-table"><thead><tr><th><input type="checkbox" aria-label="Selecionar todas as notas desta página" checked={pageIds.length > 0 && pageIds.every((id) => selected.includes(id))} onChange={(event) => setSelected(event.target.checked ? pageIds : [])} /></th><th>Filial</th><th>NFS-e</th><th>Prestador</th><th>CNPJ</th><th>Emissão</th><th>Valor</th><th>Situação</th><th>Escrituração</th><th>Arquivo</th></tr></thead><tbody>
          {data?.records.map((row) => { const state = parseBookkeeping(row.bookkeeping); const appearance = row.canceled ? "is-canceled" : state ? `is-${state.status}` : "is-pending"; return <tr key={row.id} className={`nfse-row ${appearance}`}><td><input type="checkbox" aria-label={`Selecionar NFS-e ${row.invoiceNumber ?? row.accessKey}`} checked={selected.includes(row.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} /></td>
            <td>{row.branch === "0101" ? "0101 · Matriz" : row.branch}</td><td><strong>{row.invoiceNumber ?? "—"}</strong><small title={row.accessKey}>{row.accessKey}</small></td>
            <td>{row.supplierName ?? "—"}</td><td>{row.supplierCnpj ?? "—"}</td><td>{date(row.issueDate)}</td><td>{row.amountCents === null ? "—" : money.format(row.amountCents / 100)}</td>
            <td><span className={`nfse-badge ${row.canceled ? "is-canceled" : "is-active"}`}>{row.canceled ? "Cancelada" : "Ativa"}</span>{row.eventCount > 0 && <small>{row.eventCount} evento(s)</small>}</td>
            <td><span className={`nfse-bookkeeping ${appearance}`} title={state?.detail ?? "Aguardando conferência com a SF1"}>{row.canceled ? "Cancelada" : bookkeepingLabel(state)}</span>{state?.status === "review" && <small>{state.detail}</small>}{state?.status === "booked" && state.entryDate && <small>Entrada: {date(state.entryDate)}</small>}</td>
            <td><a href={`/api/xml-recebidos/nfse/download?id=${encodeURIComponent(row.id)}`} className="nfse-link"><Download size={14} /> Baixar XML</a><a href={`/api/xml-recebidos/nfse/danfse?id=${encodeURIComponent(row.id)}`} target="_blank" rel="noopener noreferrer" className="nfse-link">Ver DANFSe</a></td></tr>; })}
          {!data?.records.length && <tr><td colSpan={10} className="nfse-empty">{busy ? "Carregando…" : "Nenhuma NFS-e encontrada nesta pesquisa."}</td></tr>}</tbody></table></div>
        <div className="nfse-pages"><button type="button" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page}</span><button type="button" disabled={!data?.hasMore || busy} onClick={() => setPage(page + 1)}>Próxima</button></div>
      </div></section>
    <section className="nfse-card"><h2>Consulta por filial</h2><div className="nfse-table-wrap"><table className="nfse-table"><thead><tr><th>Filial</th><th>CNPJ</th><th>Última consulta</th><th>Último NSU</th><th>Próxima consulta</th><th>ADN</th></tr></thead><tbody>{data?.branches.map((branch) => { const cursor = data.cursors.find((item) => item.cnpj === branch.cnpj); return <tr key={branch.code}><td>{branch.code} · {branch.displayName}</td><td>{branch.cnpj}</td><td>{cursor?.lastCheckedAt ? new Date(cursor.lastCheckedAt).toLocaleString("pt-BR") : "Ainda não consultada"}</td><td>{cursor?.lastNsu ?? "—"}</td><td>{cursor?.nextCheckAt ? new Date(cursor.nextCheckAt).toLocaleString("pt-BR") : "—"}</td><td>{cursor?.lastError ?? cursor?.lastStatus ?? "—"}</td></tr>; })}</tbody></table></div></section>
    <section className="nfse-card"><h2>Histórico de consultas</h2><div className="nfse-table-wrap"><table className="nfse-table"><thead><tr><th>Data</th><th>Filial</th><th>Resultado</th><th>Documentos</th><th>Observação</th></tr></thead><tbody>{data?.runs.map((run, index) => <tr key={`${run.checkedAt}-${index}`}><td>{new Date(run.checkedAt).toLocaleString("pt-BR")}</td><td>{run.branch}</td><td>{run.status}</td><td>{run.documentCount}</td><td>{run.message ?? "—"}</td></tr>)}{!data?.runs.length && <tr><td colSpan={5}>Ainda não houve consulta real ao ADN.</td></tr>}</tbody></table></div></section>
    <style jsx>{`.nfse-page{max-width:1440px;margin:0 auto;padding:28px 22px 60px;color:var(--foreground)}.nfse-hero{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;margin:20px 0}.nfse-hero h1{font-size:clamp(28px,3vw,38px);line-height:1.15;font-weight:800}.nfse-hero p:last-child{font-size:16px;color:var(--muted-foreground);margin-top:8px}.nfse-eyebrow{color:#2b8156;font-size:13px;font-weight:800;letter-spacing:1.5px}.nfse-button{display:inline-flex;align-items:center;gap:8px;background:#276b4b;color:#fff;border:0;border-radius:8px;padding:10px 15px;font-weight:700;cursor:pointer}.nfse-button:disabled{opacity:.5;cursor:default}.nfse-overview{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.nfse-overview div{display:flex;flex-direction:column;gap:7px;background:var(--card);border:1px solid var(--border);border-left:4px solid #26764f;border-radius:12px;padding:16px;min-width:0}.nfse-overview span{font-size:14px;font-weight:700}.nfse-overview strong{font-size:clamp(23px,3vw,34px);line-height:1.1}.nfse-overview .nfse-date{font-size:18px}.nfse-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px;margin-top:18px}.nfse-card h2{font-size:18px;font-weight:750;margin-bottom:12px}.nfse-card p{line-height:1.5}.nfse-sync{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-top:16px}.nfse-sync label,.nfse-filters label{display:flex;flex-direction:column;gap:5px;font-size:14px;font-weight:650}.nfse-sync select,.nfse-filters select,.nfse-filters input{padding:9px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground)}.nfse-sync p{width:100%}.nfse-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.nfse-filters button{align-self:end;justify-self:start;min-height:40px}.nfse-error{background:#fee2e2;color:#7f1d1d;padding:12px;border-radius:8px;margin-top:16px}.nfse-results{border-top:1px solid var(--border);margin-top:18px;padding-top:16px}.nfse-results-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.nfse-table-wrap{overflow-x:auto;margin-top:14px}.nfse-table{width:100%;min-width:940px;border-collapse:collapse;font-size:14px}.nfse-table th,.nfse-table td{text-align:left;border-bottom:1px solid var(--border);padding:11px;vertical-align:top}.nfse-table th{background:var(--background);font-weight:800}.nfse-table tr.nfse-canceled{background:color-mix(in srgb,#dc2626 10%,var(--card))}.nfse-table small{display:block;color:var(--muted-foreground);overflow-wrap:anywhere;max-width:220px;margin-top:4px}.nfse-badge{display:inline-block;border-radius:999px;padding:5px 9px;font-size:13px;font-weight:700}.nfse-badge.is-active{background:#d9f2e4;color:#075a32}.nfse-badge.is-canceled{background:#fde2e2;color:#8d1e1e}.nfse-link{display:flex;align-items:center;gap:5px;color:#26764f;font-weight:700;white-space:nowrap;margin-bottom:5px}.nfse-empty{text-align:center;padding:30px}.nfse-pages{display:flex;justify-content:flex-end;gap:12px;margin-top:16px}.nfse-pages button{cursor:pointer}@media(max-width:850px){.nfse-overview{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:480px){.nfse-overview{grid-template-columns:1fr}.nfse-card{padding:16px}}`}</style>
    <style jsx>{`
      .nfse-bookkeeping-legend{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
      .nfse-bookkeeping-legend button{border:1px solid transparent;cursor:pointer;font-family:inherit}
      .nfse-bookkeeping-legend button[aria-pressed="true"]{box-shadow:inset 0 0 0 2px currentColor}
      .nfse-bookkeeping-legend button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      .nfse-bookkeeping-help{font-size:13px;color:var(--muted-foreground);margin-top:9px}
      .nfse-bookkeeping{display:inline-flex;align-items:center;border-radius:999px;padding:5px 10px;font-size:13px;font-weight:750;white-space:nowrap}
      .nfse-bookkeeping.is-booked{background:#d9f2e4;color:#075a32}
      .nfse-bookkeeping.is-unbooked{background:#fde2e2;color:#8d1e1e}
      .nfse-bookkeeping.is-review{background:#fff0c4;color:#704b00}
      .nfse-bookkeeping.is-pending,.nfse-bookkeeping.is-canceled{background:#e8ebef;color:#465466}
      .nfse-row.is-booked{background:color-mix(in srgb,#16a34a 9%,var(--card))}
      .nfse-row.is-unbooked{background:color-mix(in srgb,#dc2626 10%,var(--card))}
      .nfse-row.is-review{background:color-mix(in srgb,#eab308 10%,var(--card))}
      .nfse-row.is-canceled{background:color-mix(in srgb,#737373 8%,var(--card))}
    `}</style>
  </main>;
}

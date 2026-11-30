"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileArchive, RefreshCw } from "lucide-react";
import { XmlSf1Comparison } from "./xml-sf1-comparison";

type Invoice = { id: string; branch: string; accessKey: string; supplierName: string | null; supplierCnpj: string | null; invoiceNumber: string | null; issueDate: string | null; amountCents: number | null; hasSummary: number; hasFullXml: number; canceled: number; eventCount: number; firstSeenAt: string; ciencia: string | null };
type Cursor = { branch: string; cnpj: string; lastNsu: string; maxNsu: string; lastCheckedAt: string | null; nextCheckAt: string | null; lastStatus: string | null; lastError: string | null };
type Run = { branch: string; checkedAt: string; statusCode: string; documentCount: number; message: string | null };
type Payload = { records: Invoice[]; hasMore: boolean; branches: { code: string; city: string; displayName: string; uf: string; cnpj: string }[]; cursors: Cursor[]; runs: Run[]; syncConfigured: boolean; manualSyncConfigured: boolean; owner: boolean; access: { fiscal: boolean; transfers: boolean; toolbox: boolean; crm: boolean; orderInvoice: boolean } };
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const date = (value: string | null) => value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const canGiveCiencia = (row: Invoice) => Boolean(row.hasSummary && !row.hasFullXml && !row.canceled && !row.ciencia);

export function XmlReceivedDashboard() {
  const [filters, setFilters] = useState({ branch: "", supplier: "", number: "", key: "", from: "", to: "", status: "" });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"documents" | "comparison">("documents");
  const [syncBranch, setSyncBranch] = useState("0101");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [manifestBusy, setManifestBusy] = useState(false);
  const [manifestMessage, setManifestMessage] = useState("");
  const pageIds = data?.records.map((row) => row.id) ?? [];
  const selectedForCiencia = data?.records.filter((row) => selected.includes(row.id) && canGiveCiencia(row)).map((row) => row.id) ?? [];
  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ ...applied, page: String(page) });
      const response = await fetch(`/api/xml-recebidos?${params}`, { cache: "no-store" });
      const payload = await response.json() as Payload & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível consultar os documentos.");
      setData(payload); setSelected([]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha na consulta."); }
    finally { setBusy(false); }
  }, [applied, page]);
  useEffect(() => { void load(); }, [load]);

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

  async function giveCiencia(ids: string[]) {
    if (!ids.length) return;
    if (!window.confirm(`Registrar Ciência da Operação na SEFAZ para ${ids.length} NF-e? Essa ação fica registrada em cada nota e exige manifestação conclusiva posterior. O XML completo pode levar algum tempo para ser distribuído.`)) return;
    setManifestBusy(true); setManifestMessage("");
    let accepted = 0;
    const rejected: { id: string; status: string; message: string }[] = [];
    try {
      for (let start = 0; start < ids.length; start += 20) {
        const batch = ids.slice(start, start + 20);
        const response = await fetch("/api/xml-recebidos/manifest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: batch }), cache: "no-store" });
        const payload = await response.json() as { error?: string; results?: { id: string; status: string; protocol: string | null; message: string }[] };
        if (!response.ok || payload.results?.length !== batch.length) throw new Error(payload.error ?? "A SEFAZ não confirmou todas as notas do lote. Confira o resultado antes de repetir.");
        accepted += payload.results.filter((item) => item.status === "135" && item.protocol).length;
        rejected.push(...payload.results.filter((item) => item.status !== "135" || !item.protocol));
      }
      setManifestMessage(`${accepted} Ciência(s) registrada(s) na SEFAZ.${rejected.length ? ` ${rejected.length} não registrada(s): ${rejected.map((item) => `${item.id.split(":")[0]} / ${item.id.slice(-9)} — ${item.status} ${item.message}`).join("; ")}` : " A próxima distribuição poderá trazer o XML completo."}`);
    } catch (reason) { setManifestMessage(`${accepted} Ciência(s) confirmada(s) antes da interrupção. ${reason instanceof Error ? reason.message : "Falha ao registrar Ciência."}`); }
    finally { await load(); setManifestBusy(false); }
  }

  return <main style={{ maxWidth: 1440, margin: "0 auto", padding: "28px 22px 60px", color: "var(--foreground)" }}>
    <nav className="page-back-nav" aria-label="Navegação"><a href="/" className="admin-link">Voltar ao início</a></nav>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginTop: 20 }}>
      <div><p style={{ color: "#2b8156", fontSize: 12, fontWeight: 800, letterSpacing: 2 }}>PAINEL FISCAL</p><h1 style={{ fontSize: 30, fontWeight: 800 }}>XML Recebidos</h1><p>NF-e emitidas por fornecedores contra as filiais da Líder.</p></div>
      <button type="button" onClick={() => void load()} disabled={busy} className="xml-button"><RefreshCw size={16} /> Atualizar tela</button>
    </div>
    <nav className="xml-tabs" aria-label="Áreas do buscador XML"><button type="button" className={tab === "documents" ? "active" : ""} aria-current={tab === "documents" ? "page" : undefined} onClick={() => setTab("documents")}>XML Recebidos</button><button type="button" className={tab === "comparison" ? "active" : ""} aria-current={tab === "comparison" ? "page" : undefined} onClick={() => setTab("comparison")}>Comparar com Protheus (SF1)</button></nav>
    {tab === "comparison" ? <XmlSf1Comparison branches={data?.branches ?? []} /> : <>
    <section className="xml-card" style={{ marginTop: 24 }}>
      <strong>{data?.syncConfigured ? "Conector configurado" : "Consulta à SEFAZ ainda não ativada"}</strong>
      <p>{data?.syncConfigured ? "O histórico abaixo mostra as consultas reais recebidas do conector. A tela pode ser atualizada sem iniciar uma nova consulta à SEFAZ." : "O painel está preparado para armazenar e pesquisar documentos reais. A sincronização exige um conector de nuvem com certificado A1; nenhuma consulta foi simulada."}</p>
      <p>Sem manifestação do destinatário, a SEFAZ pode disponibilizar apenas o resumo da NF-e. A Ciência é manual e exige manifestação conclusiva posterior. Após o registro, o XML completo poderá chegar em uma consulta seguinte.</p>
      {data?.owner && <div className="xml-sync"><label>Filial<select value={syncBranch} onChange={(event) => setSyncBranch(event.target.value)}>{data.branches.map((branch) => <option key={branch.code} value={branch.code}>{branch.code} · {branch.displayName}</option>)}</select></label><button type="button" className="xml-button" onClick={() => void syncNow()} disabled={!data.manualSyncConfigured || syncBusy || Boolean(data.cursors.find((item) => item.branch === syncBranch)?.nextCheckAt && new Date(data.cursors.find((item) => item.branch === syncBranch)!.nextCheckAt!).getTime() > Date.now())}>{syncBusy ? "Consultando SEFAZ..." : "Consultar SEFAZ agora"}</button>{!data.manualSyncConfigured && <small>Consulta manual aguardando publicação do conector.</small>}{syncMessage && <p role="status">{syncMessage}</p>}</div>}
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
        <label>Situação<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todas</option><option value="full">XML completo</option><option value="summary">Somente resumo</option><option value="canceled">Cancelada</option></select></label>
      </div>
      <button className="xml-button" type="submit" disabled={busy}>Pesquisar</button>
    </form>
    {error && <p role="alert" style={{ background: "#fee2e2", color: "#7f1d1d", padding: 12, borderRadius: 8, marginTop: 16 }}>{error}</p>}
    <section className="xml-card" style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><h2 style={{ fontSize: 18, fontWeight: 700 }}>Documentos encontrados</h2><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{data?.owner && <button type="button" onClick={() => void giveCiencia(selectedForCiencia)} disabled={!selectedForCiencia.length || manifestBusy} className="xml-button">{manifestBusy ? "Enviando..." : `Dar Ciência a ${selectedForCiencia.length} selecionada(s)`}</button>}<button type="button" onClick={() => void downloadZip()} disabled={!selected.length || selected.length > 20 || busy} className="xml-button"><FileArchive size={16} /> Baixar ZIP ({selected.length}/20)</button></div></div>
      {manifestMessage && <p role="status" style={{ marginTop: 12 }}>{manifestMessage}</p>}
      {selected.length > 0 && <p style={{ marginTop: 10 }}>{selected.length} nota(s) selecionada(s) nesta página{data?.owner ? ` · ${selectedForCiencia.length} apta(s) para Ciência` : ""}. O ZIP aceita até 20 notas por vez; a Ciência é enviada em lotes de até 20.</p>}
      <div style={{ overflowX: "auto", marginTop: 14 }}><table className="xml-table"><thead><tr><th><input type="checkbox" aria-label="Selecionar todas as notas desta página" checked={pageIds.length > 0 && pageIds.every((id) => selected.includes(id))} disabled={manifestBusy} onChange={(event) => setSelected(event.target.checked ? pageIds : [])} /></th><th>Filial</th><th>NF-e</th><th>Fornecedor</th><th>CNPJ</th><th>Emissão</th><th>Valor</th><th>Situação</th><th>Arquivo</th></tr></thead><tbody>
        {data?.records.map((row) => <tr key={row.id}><td><input type="checkbox" aria-label={`Selecionar NF-e ${row.invoiceNumber ?? row.accessKey}`} checked={selected.includes(row.id)} disabled={manifestBusy} onChange={(event) => setSelected((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} /></td><td>{row.branch === "0101" ? "0101 · Matriz" : row.branch}</td><td title={row.accessKey}>{row.invoiceNumber ?? "—"}<small style={{ display: "block", maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis" }}>{row.accessKey}</small></td><td>{row.supplierName ?? "—"}</td><td>{row.supplierCnpj ?? "—"}</td><td>{date(row.issueDate)}</td><td>{row.amountCents === null ? "—" : brl.format(row.amountCents / 100)}</td><td>{row.canceled ? "Cancelada" : row.hasFullXml ? "XML completo" : row.ciencia ? "Ciência registrada · aguardando XML" : row.hasSummary ? "Somente resumo" : "Evento"}</td><td><a href={`/api/xml-recebidos/download?id=${encodeURIComponent(row.id)}`} className="xml-download"><Download size={14} /> Baixar {row.hasFullXml ? "XML" : row.hasSummary ? "resumo" : "evento"}</a>{row.hasFullXml && <a href={`/api/xml-recebidos/danfe?id=${encodeURIComponent(row.id)}`} target="_blank" rel="noopener noreferrer" className="xml-download" style={{ display: "flex", marginTop: 5 }}>Ver DANFE</a>}{data.owner && canGiveCiencia(row) && <button type="button" onClick={() => void giveCiencia([row.id])} disabled={manifestBusy} className="xml-ciencia">Dar Ciência</button>}{row.ciencia && <small style={{ display: "block", marginTop: 5 }}>Protocolo {JSON.parse(row.ciencia).protocol}</small>}{row.eventCount > 0 && <a href={`/api/xml-recebidos/download?id=${encodeURIComponent(row.id)}&kind=event`} className="xml-download" style={{ display: "flex", marginTop: 5 }}>Evento ({row.eventCount})</a>}</td></tr>)}
        {!data?.records.length && <tr><td colSpan={9} style={{ textAlign: "center", padding: 32 }}>{busy ? "Carregando..." : "Nenhum documento real recebido até agora."}</td></tr>}
      </tbody></table></div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 16 }}><button type="button" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page}</span><button type="button" disabled={!data?.hasMore || busy} onClick={() => setPage(page + 1)}>Próxima</button></div>
    </section>
    <section className="xml-card" style={{ marginTop: 18 }}><h2 style={{ fontSize: 18, fontWeight: 700 }}>Consulta por filial</h2><p>O NSU é controlado separadamente pelo CNPJ de cada filial. O código 656 indica que a SEFAZ recusou a sequência ou o intervalo de consulta.</p><div style={{ overflowX: "auto", marginTop: 12 }}><table className="xml-table"><thead><tr><th>Filial</th><th>CNPJ</th><th>Última consulta</th><th>Último NSU</th><th>Próxima consulta permitida</th><th>SEFAZ</th><th>Diagnóstico</th></tr></thead><tbody>{data?.branches.map((branch) => { const cursor = data.cursors.find((item) => item.cnpj === branch.cnpj); const sefazNsu = cursor?.lastError?.match(/^NSU_SEFAZ:(\d{15})$/)?.[1]; return <tr key={branch.code}><td>{branch.code} · {branch.displayName}</td><td>{branch.cnpj}</td><td>{cursor?.lastCheckedAt ? new Date(cursor.lastCheckedAt).toLocaleString("pt-BR") : "Ainda não consultada"}</td><td>{cursor?.lastNsu ?? "—"}</td><td>{cursor?.nextCheckAt ? new Date(cursor.nextCheckAt).toLocaleString("pt-BR") : "—"}</td><td>{cursor?.lastStatus ?? "—"}</td><td>{sefazNsu ? <>SEFAZ informou NSU {sefazNsu}.{data.owner && sefazNsu > (cursor?.lastNsu ?? "") && <><p>Retomar pode deixar XMLs anteriores fora desta base.</p><button type="button" style={{ marginTop: 6, padding: "8px 10px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontWeight: 700, cursor: "pointer" }} disabled={syncBusy} onClick={() => void resumeFromSefaz(branch.code, sefazNsu, cursor!.lastNsu)}>Retomar do NSU da SEFAZ</button></>}</> : cursor?.lastStatus === "656" ? "Aguarde o intervalo; veja o histórico abaixo." : "—"}</td></tr>; })}</tbody></table></div></section>
    <section className="xml-card" style={{ marginTop: 18 }}><h2 style={{ fontSize: 18, fontWeight: 700 }}>Histórico de sincronização</h2>{data?.runs.length ? <div style={{ overflowX: "auto", marginTop: 12 }}><table className="xml-table"><thead><tr><th>Data</th><th>Filial</th><th>Código SEFAZ</th><th>Documentos</th><th>Mensagem</th></tr></thead><tbody>{data.runs.map((run, index) => <tr key={`${run.checkedAt}:${index}`}><td>{new Date(run.checkedAt).toLocaleString("pt-BR")}</td><td>{run.branch}</td><td>{run.statusCode}</td><td>{run.documentCount}</td><td>{run.message ?? "—"}</td></tr>)}</tbody></table></div> : <p style={{ marginTop: 12 }}>Ainda não houve consulta real à SEFAZ.</p>}</section>
    </>}
    <style jsx>{`.xml-main-menu{display:flex;gap:12px;flex-wrap:wrap}.xml-main-menu a{color:var(--primary);font-size:14px;font-weight:650}.xml-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px}.xml-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-top:22px}.xml-tabs button{border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--foreground);padding:11px 15px;font-weight:700;cursor:pointer}.xml-tabs button.active{background:#276b4b;color:#fff;border-color:#276b4b}.xml-sync{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-top:16px}.xml-sync label{display:flex;flex-direction:column;gap:5px;font-weight:650}.xml-sync select{padding:9px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground)}.xml-sync p{width:100%}.xml-button{display:inline-flex;align-items:center;gap:8px;background:#276b4b;color:#fff;border:0;border-radius:8px;padding:10px 15px;font-weight:700;cursor:pointer}.xml-button:disabled{opacity:.5;cursor:default}.xml-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:16px}.xml-filters label{display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:600}.xml-filters input,.xml-filters select{width:100%;background:var(--background);color:var(--foreground);border:1px solid var(--border);border-radius:7px;padding:9px}.xml-table{width:100%;border-collapse:collapse;min-width:850px;font-size:13px}.xml-table th,.xml-table td{text-align:left;border-bottom:1px solid var(--border);padding:10px;vertical-align:top}.xml-table th{font-weight:800}.xml-download{display:inline-flex;align-items:center;gap:5px;color:#26764f;font-weight:700;white-space:nowrap}.xml-ciencia{display:block;margin-top:6px;padding:5px 8px;border:1px solid #276b4b;border-radius:6px;background:transparent;color:#276b4b;font-weight:700;cursor:pointer}.xml-ciencia:disabled{opacity:.5}`}</style>
  </main>;
}

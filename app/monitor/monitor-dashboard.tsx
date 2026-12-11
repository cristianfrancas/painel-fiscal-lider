"use client";

import { useEffect, useMemo, useState } from "react";
import { BRANCH_NAMES } from "@/lib/portal-access";

type BranchSnapshot = {
  code: string; name?: string; uf?: string; status: "ok" | "error" | "not_checked";
  checkedAt: string | null; error?: string; errorAt?: string | null; total: number; green: number; blue: number;
};
type MonitorNote = {
  id: string; branch: string; invoice: string; series: string; issueDate: string;
  customerName: string; totalValue: number; accessKey: string; nfeStatusCode: "T";
  tssAuthorized: boolean | null; tssError?: string | null;
};
type MonitorResponse = { date: string; branches: BranchSnapshot[]; records: MonitorNote[]; error?: string };
type Result = { key: string; data: MonitorResponse };
type Situation = "all" | "authorized" | "transmitted" | "unknown";

function brazilToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
function dateLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}
function timeLabel(value: string | null | undefined): string {
  if (!value || Number.isNaN(Date.parse(value))) return "Ainda não consultada";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
function money(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}
function branchLabel(code: string): string { return `${code} · ${BRANCH_NAMES[code] ?? code}`; }
function situation(note: MonitorNote): { title: string; explanation: string; className: string } {
  if (note.tssAuthorized === true) return { title: "Autorizada no TSS", explanation: "Ainda azul no Protheus. Conferir o monitoramento.", className: "authorized" };
  if (note.tssAuthorized === false) return { title: "Transmitida", explanation: "Autorização ainda não confirmada pelo TSS.", className: "transmitted" };
  return { title: "Conferir TSS", explanation: "Não foi possível confirmar a autorização nesta consulta.", className: "unknown" };
}

export function MonitorDashboard({ allowedBranches }: { allowedBranches: string[] | null }) {
  const [date, setDate] = useState(brazilToday);
  const [branch, setBranch] = useState("");
  const [filter, setFilter] = useState<Situation>("all");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const branchOptions = useMemo(() => Object.keys(BRANCH_NAMES).filter((code) => allowedBranches === null || allowedBranches.includes(code)), [allowedBranches]);
  const queryKey = `${date}|${branch}`;
  const data = result?.key === queryKey ? result.data : null;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ date });
    if (branch) params.set("branch", branch);
    queueMicrotask(() => { if (!controller.signal.aborted) { setLoading(true); setError(""); } });
    void fetch(`/api/monitor?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as MonitorResponse;
        if (!response.ok) throw new Error(payload.error || "Não foi possível consultar o Monitor.");
        return payload;
      })
      .then((payload) => { if (!controller.signal.aborted) setResult({ key: queryKey, data: payload }); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha na consulta."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [date, branch, refresh, queryKey]);

  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") setRefresh((count) => count + 1); }, 5 * 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const visible = useMemo(() => (data?.records ?? []).filter((note) => filter === "all" ||
    (filter === "authorized" && note.tssAuthorized === true) ||
    (filter === "transmitted" && note.tssAuthorized === false) ||
    (filter === "unknown" && note.tssAuthorized === null)).sort((left, right) => left.branch.localeCompare(right.branch) ||
      left.invoice.localeCompare(right.invoice, "pt-BR", { numeric: true })), [data, filter]);
  const blue = data?.branches.reduce((sum, item) => sum + (item.status === "ok" ? item.blue : 0), 0) ?? 0;
  const green = data?.branches.reduce((sum, item) => sum + (item.status === "ok" ? item.green : 0), 0) ?? 0;
  const other = data?.branches.reduce((sum, item) => sum + (item.status === "ok" ? Math.max(0, item.total - item.green - item.blue) : 0), 0) ?? 0;
  const confirmed = data?.records.filter((item) => item.tssAuthorized === true && data.branches.some((branchItem) => branchItem.code === item.branch && branchItem.status === "ok")).length ?? 0;
  const failed = data?.branches.filter((item) => item.status !== "ok") ?? [];

  return <div className="monitor-page site-container">
    <section className="surface-card monitor-intro"><div><p className="section-eyebrow">PROTHEUS · NF-E EMITIDAS</p><h1>Monitor</h1><p>Alertas das NF-e que continuam azuis no Protheus após a transmissão. A conferência automática é feita por filial a cada hora.</p></div><div className="monitor-legend"><span><i className="monitor-dot green" /> Verde: autorizada no Protheus</span><span><i className="monitor-dot blue" /> Azul: transmitida, precisa de conferência</span></div></section>

    <section className="surface-card monitor-filters" aria-label="Filtros do Monitor">
      <label>Data de emissão<input type="date" value={date} max={brazilToday()} onChange={(event) => setDate(event.target.value)} /></label>
      <label>Filial<select value={branch} onChange={(event) => setBranch(event.target.value)}><option value="">Todas as filiais permitidas</option>{branchOptions.map((code) => <option value={code} key={code}>{branchLabel(code)}</option>)}</select></label>
      <label>Situação<select value={filter} onChange={(event) => setFilter(event.target.value as Situation)}><option value="all">Todas as azuis</option><option value="authorized">Autorizada no TSS</option><option value="transmitted">Autorização não confirmada</option><option value="unknown">Conferência do TSS indisponível</option></select></label>
      <button className="primary-button" type="button" disabled={loading} onClick={() => setRefresh((count) => count + 1)}>{loading ? "Carregando…" : "Atualizar tela"}</button>
    </section>

    {error && <p className="monitor-error" role="alert">{error}</p>}
    <section className="monitor-stats" aria-label="Resumo do dia"><div className="surface-card"><span>NF-e azuis</span><strong>{data ? blue : "—"}</strong><small>Transmitidas, aguardando conferência</small></div><div className="surface-card"><span>Autorizadas no TSS e azuis</span><strong>{data ? confirmed : "—"}</strong><small>Prioridade para verificar o Monitor no Protheus</small></div><div className="surface-card"><span>NF-e verdes</span><strong>{data ? green : "—"}</strong><small>Autorizadas no Protheus</small></div><div className="surface-card"><span>Outras situações</span><strong>{data ? other : "—"}</strong><small>Outras legendas da SF2; não são notas verdes</small></div><div className="surface-card"><span>Filiais sem consulta válida</span><strong>{data ? failed.length : "—"}</strong><small>Não são contadas como sem pendências</small></div></section>

    {data && failed.length > 0 && <div className="monitor-warning" role="alert"><strong>Consulta incompleta:</strong> {failed.map((item) => branchLabel(item.code)).join(", ")}. Confira o horário e o motivo por filial abaixo.</div>}
    <section className="surface-card monitor-branches"><div className="monitor-section-head"><div><h2>Conferência por filial</h2><p>Última varredura e quantidade de notas por legenda na data selecionada.</p></div></div><div className="monitor-branch-grid">{[...(data?.branches ?? [])].sort((left, right) => left.code.localeCompare(right.code)).map((item) => <div className="monitor-branch" key={item.code}><div><strong>{branchLabel(item.code)}</strong><span className={`monitor-branch-status ${item.status}`}>{item.status === "ok" ? "Consultada" : item.status === "error" ? "Falha na consulta" : "Ainda não consultada"}</span></div><small>{timeLabel(item.checkedAt)}</small>{item.status === "ok" ? <p><b>{item.blue}</b> azul(is) · <b>{item.green}</b> verde(s) · <b>{Math.max(0, item.total - item.blue - item.green)}</b> outra(s)</p> : <p className="monitor-branch-error">{item.error || "Sem resultado confirmado para esta data."}</p>}</div>)}{!data && <p className="monitor-empty">{loading ? "Carregando conferências…" : "Nenhuma consulta disponível."}</p>}</div></section>

    <section className="surface-card monitor-notes"><div className="monitor-section-head"><div><h2>NF-e para conferir</h2><p>{data ? `${visible.length} nota(s) nos filtros atuais` : "Aguardando consulta"} · Atualizações automáticas não transmitem nem alteram as notas.</p></div></div><div className="monitor-table-scroll"><table><thead><tr><th>Filial · NF / série</th><th>Emissão</th><th>Cliente</th><th>Valor</th><th>Alerta</th><th>Chave de acesso</th></tr></thead><tbody>{visible.map((note) => { const alert = situation(note); const snapshot = data?.branches.find((item) => item.code === note.branch); return <tr key={note.id}><td><strong>{branchLabel(note.branch)}</strong><small>NF {note.invoice} · série {note.series || "—"}</small></td><td>{dateLabel(note.issueDate)}</td><td>{note.customerName || "—"}</td><td>{money(note.totalValue)}</td><td><span className={`monitor-alert ${alert.className}`}>{alert.title}</span><small>{alert.explanation}</small>{snapshot?.status !== "ok" && <small className="monitor-tss-error">Dados da última consulta válida: {timeLabel(snapshot?.checkedAt)}. A filial está sem atualização.</small>}{note.tssError && <small className="monitor-tss-error">{note.tssError}</small>}</td><td><code>{note.accessKey || "Sem chave na SF2"}</code></td></tr>; })}{data && !loading && visible.length === 0 && <tr><td colSpan={6} className="monitor-empty">{failed.length ? "Nenhuma nota azul encontrada nas filiais consultadas. Há filiais sem resultado válido." : "Nenhuma NF-e azul encontrada para os filtros selecionados."}</td></tr>}</tbody></table></div>{loading && <p className="monitor-loading" role="status">Consultando dados salvos do Monitor…</p>}</section>

    <p className="monitor-footnote">A legenda azul indica transmissão, não confirma por si só uma falha de monitoramento. O alerta “Autorizada no TSS” identifica notas que exigem conferência do retorno no Protheus.</p>

    <style jsx>{`
      .monitor-page{display:grid;gap:16px;padding-top:28px;padding-bottom:56px;color:var(--foreground)}
      .monitor-intro{display:flex;justify-content:space-between;align-items:start;gap:24px}
      .monitor-intro h1{font-size:32px;font-weight:800;line-height:1.15;margin:7px 0}
      .monitor-intro p:not(.section-eyebrow){color:var(--muted-foreground);font-size:14px;line-height:1.5;max-width:760px}
      .monitor-legend{display:grid;gap:8px;min-width:245px;padding-top:7px;font-size:13px;color:var(--muted-foreground)}
      .monitor-legend span{display:flex;align-items:center;gap:8px}
      .monitor-dot{display:inline-block;width:12px;height:12px;flex:none;border-radius:100%}
      .monitor-dot.green{background:#278b55}.monitor-dot.blue{background:#418eca}
      .monitor-filters{display:flex;align-items:end;flex-wrap:wrap;gap:12px}
      .monitor-filters label{display:grid;gap:6px;min-width:170px;flex:1;font-size:13px;font-weight:700}
      .monitor-filters input,.monitor-filters select{min-height:42px;width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--foreground)}
      .monitor-filters button{min-height:42px}
      .monitor-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:12px}
      .monitor-stats>div{display:grid;align-content:start;gap:3px;padding:15px 18px}
      .monitor-stats span{font-size:12px;font-weight:700;color:var(--muted-foreground)}
      .monitor-stats strong{font-size:29px;line-height:1.2}
      .monitor-stats small{font-size:12px;color:var(--muted-foreground)}
      .monitor-section-head{display:flex;justify-content:space-between;align-items:start;gap:16px;margin-bottom:14px}
      .monitor-section-head h2{font-size:19px;font-weight:800}
      .monitor-section-head p{font-size:13px;color:var(--muted-foreground);margin-top:2px}
      .monitor-branch-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
      .monitor-branch{display:grid;gap:3px;padding:11px 12px;border:1px solid var(--border);border-radius:9px;background:var(--background)}
      .monitor-branch>div{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
      .monitor-branch strong{font-size:14px}.monitor-branch small{color:var(--muted-foreground);font-size:12px}
      .monitor-branch p{font-size:12px;margin-top:3px}
      .monitor-branch-status{border-radius:100px;padding:3px 7px;font-size:11px;font-weight:750;background:#e5e9eb;color:#33444a}
      .monitor-branch-status.ok{background:#d8eddf;color:#155b38}
      .monitor-branch-status.error{background:#fbe0df;color:#952a2a}
      .monitor-branch-error{color:#a12c2c}
      .monitor-warning,.monitor-error{padding:11px 13px;border-radius:9px;background:#fff3dd;color:#75500c;border:1px solid #e9c98b;font-size:13px}
      .monitor-error{background:#ffe8e7;color:#912e2e;border-color:#eab5b5}
      .monitor-table-scroll{overflow-x:auto}
      .monitor-notes table{width:100%;min-width:940px;border-collapse:collapse;text-align:left}
      .monitor-notes th{padding:11px 10px;background:var(--background);font-size:12px;color:var(--muted-foreground)}
      .monitor-notes td{padding:12px 10px;border-top:1px solid var(--border);vertical-align:top;font-size:13px}
      .monitor-notes td:first-child{min-width:175px}.monitor-notes td:nth-child(3){min-width:170px;max-width:260px}
      .monitor-notes td:nth-child(5){min-width:230px}
      .monitor-notes td small{display:block;margin-top:4px;font-size:12px;color:var(--muted-foreground);line-height:1.35}
      .monitor-notes code{font-size:11px;overflow-wrap:anywhere}
      .monitor-alert{display:inline-block;border-radius:100px;padding:4px 8px;font-size:11px;font-weight:800}
      .monitor-alert.authorized{background:#fce2dc;color:#892e1c}
      .monitor-alert.transmitted{background:#dcecf8;color:#235b84}
      .monitor-alert.unknown{background:#fff1ce;color:#775411}
      .monitor-notes td small.monitor-tss-error{color:#913b1f}
      .monitor-empty{padding:20px;text-align:center;color:var(--muted-foreground);font-size:13px}
      .monitor-loading,.monitor-footnote{font-size:12px;color:var(--muted-foreground)}
      .monitor-footnote{margin:0 4px}
      @media(max-width:950px){.monitor-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.monitor-branch-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
      @media(max-width:650px){.monitor-intro{display:grid}.monitor-stats,.monitor-branch-grid{grid-template-columns:1fr}.monitor-filters label{min-width:100%}}
    `}</style>
  </div>;
}

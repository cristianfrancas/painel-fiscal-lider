"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, FileText, LockKeyhole, Upload } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { monthLabel } from "@/lib/dashboard";
import type { FiscalBalance, FiscalPeriod, SpedResult } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";
import { agendaDates, agendaGroupClosedAt, agendaRows, currentAgendaAttachment, todayInBrazil, type AgendaAttachment, type AgendaGroup, type AgendaPeriod, type AgendaStep } from "@/lib/fiscal-agenda";

type Props = {
  branches: Record<string, string>;
  fiscal: { summaries: FiscalSummary[]; periods: FiscalPeriod[]; balances: FiscalBalance[]; spedResults: SpedResult[]; storageAvailable: boolean };
  agenda: { closures: AgendaPeriod[]; steps: AgendaStep[]; attachments: AgendaAttachment[]; storageAvailable: boolean };
  keyCounts: Record<string, number> | null;
  isOwner: boolean;
  userEmail: string;
  signOutPath: string;
};

function dateLabel(day: string): string { return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`; }
function deadlineLabel(day: string, done: boolean, today: string): string {
  if (done) return "Concluído";
  if (today > day) return "Atrasado";
  if (today === day) return "Vence hoje";
  return "Pendente";
}

export function ToolboxDashboard({ branches, fiscal, agenda, keyCounts, isOwner, userEmail, signOutPath }: Props) {
  const router = useRouter();
  const [month, setMonth] = useState(fiscal.periods[0]?.month ?? "");
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const today = todayInBrazil();
  const rows = useMemo(() => month ? agendaRows(month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps, today) : [],
    [month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps, today]);
  const closingGroups: { group: AgendaGroup; label: string; readyOn: string; closedAt: string | null }[] = month ? [
    { group: "SC_SP", label: "SC e SP", readyOn: agendaDates(month, "SC").readyOn, closedAt: agendaGroupClosedAt(month, "SC_SP", agenda.closures) },
    { group: "PR_RS", label: "PR e RS", readyOn: agendaDates(month, "PR").readyOn, closedAt: agendaGroupClosedAt(month, "PR_RS", agenda.closures) },
  ] : [];
  const finished = rows.filter((row) => {
    const step = agenda.steps.find((item) => item.month === month && item.filial === row.filial);
    return row.apuracaoDone && row.spedMatches && (row.result !== null && row.result >= 0 || row.guideDone && row.financeDone && Boolean(currentAgendaAttachment(agenda.attachments, step, "guide")) && Boolean(currentAgendaAttachment(agenda.attachments, step, "finance")));
  }).length;

  async function change(action: string, filial?: string, group?: AgendaGroup) {
    if (action === "close_sft" && !window.confirm(`Confirma o fechamento de ${group === "SC_SP" ? "SC e SP" : "PR e RS"} para ${monthLabel(month)}? Os dados dessas filiais não serão alterados por novos envios da SFT deste mês.`)) return;
    setPending(`${action}|${filial ?? ""}`); setMessage(null);
    try {
      const response = await fetch("/api/toolbox/agenda", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action, month, filial, group }) });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível atualizar a tarefa.");
      setMessage({ ok: true, text: action === "close_sft" ? `Fechamento de ${group === "SC_SP" ? "SC e SP" : "PR e RS"} confirmado.` : action === "complete_apuracao" ? "Apuração concluída para a filial." : "Envio ao financeiro marcado como concluído." });
      router.refresh();
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Não foi possível atualizar a tarefa." }); }
    finally { setPending(""); }
  }

  async function uploadAttachment(filial: string, kind: "guide" | "finance", file: File | null) {
    if (!file) return;
    setPending(`upload|${filial}|${kind}`); setMessage(null);
    try {
      const form = new FormData();
      form.set("month", month); form.set("filial", filial); form.set("kind", kind); form.set("file", file);
      const response = await fetch("/api/toolbox/agenda/attachment", { method: "POST", body: form, credentials: "same-origin" });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível anexar o arquivo.");
      setMessage({ ok: true, text: kind === "guide" ? `Guia da filial ${filial} anexada.` : `Imagem do financeiro da filial ${filial} anexada. O PDF completo já pode ser baixado.` });
      router.refresh();
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Não foi possível anexar o arquivo." }); }
    finally { setPending(""); }
  }

  async function signOutViewer() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/viewer/logout", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error();
      window.location.assign("/entrar");
    } catch { setMessage({ ok: false, text: "Não foi possível sair. Tente novamente." }); setSigningOut(false); }
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">TOOLBOX</h1></div>
      <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a href="/" className="admin-link">Cancelamentos</a><a href="/fiscal" className="admin-link">Apuração Fiscal</a><a href="/toolbox" className="admin-link" aria-current="page">TOOLBOX</a>{isOwner && <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a>}{isOwner ? <a href={signOutPath} target="_top" className="admin-link">Sair</a> : <button type="button" className="admin-link" disabled={signingOut} onClick={() => void signOutViewer()}>{signingOut ? "Saindo…" : "Sair"}</button>}</div>
    </div></header>
    <main className="site-container pb-16 pt-7">
      <Tabs defaultValue="agenda" className="gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ROTINA FISCAL</p><h2 className="page-title">TOOLBOX</h2><p className="toolbox-muted mt-1">Acompanhe o fechamento mensal e os arquivos de cada filial.</p></div><TabsList variant="line" className="public-tabs"><TabsTrigger value="agenda">Agenda Fiscal</TabsTrigger>{isOwner && <TabsTrigger value="chaves">Chaves SPED</TabsTrigger>}</TabsList></div>
        <TabsContent value="agenda" className="space-y-5">
          {(!fiscal.storageAvailable || !agenda.storageAvailable) && <p className="storage-warning" role="alert">A agenda está indisponível. Tente novamente mais tarde.</p>}
          {!fiscal.periods.length && <section className="surface-card"><h3>Sem apuração mensal</h3><p className="toolbox-muted mt-2">{isOwner ? "Envie a SFT do mês em Administração para iniciar a Agenda Fiscal." : "Aguarde a SFT mensal do administrador."}</p></section>}
          {fiscal.periods.length > 0 && fiscal.storageAvailable && agenda.storageAvailable && <>
            <section className="surface-card"><div className="toolbox-period"><div><label className="filter-label" htmlFor="agenda-month">Mês de apuração</label><select id="agenda-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setMessage(null); }}>{fiscal.periods.map((period) => <option key={period.month} value={period.month}>{monthLabel(period.month)}</option>)}</select></div><div><strong>{finished} de {rows.length} filiais concluídas</strong><p className="toolbox-muted">ICMS: SC dia 10; demais filiais dia 12. Entrega do SPED: dia 20 do mês seguinte.</p></div></div></section>
            {message && <p className={message.ok ? "upload-success" : "upload-error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
            <div className="grid gap-4 lg:grid-cols-2">{closingGroups.map(({ group, label, readyOn, closedAt }) => <section key={group} className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">FECHAMENTO DA SFT · {label}</p><h3>{closedAt ? "Filiais fechadas" : `Disponível a partir de ${dateLabel(readyOn)}`}</h3><p className="toolbox-muted mt-2">{closedAt ? `Confirmado em ${new Date(closedAt).toLocaleString("pt-BR")}. Novos envios não alteram a apuração destas filiais.` : `Confirme manualmente a SFT completa de ${monthLabel(month)} para ${label}. O envio de uma SFT do mês seguinte abre a próxima apuração.`}</p></div>{isOwner && !closedAt && <button type="button" className="primary-button" disabled={Boolean(pending) || today < readyOn} onClick={() => void change("close_sft", undefined, group)}>Confirmar fechamento</button>}</div></section>)}</div>
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">POR FILIAL</p><h3>Apuração, SPED e guia</h3><p className="toolbox-muted mt-2">Janela de cancelamento definida para esta rotina: 7 dias em PR e RS; 1 dia em SC e SP, contados do fim do mês. Após confirmar a guia, anexe o arquivo da guia e a imagem do lançamento financeiro. O PDF da filial reunirá esses anexos e os valores de ICMS de entradas e saídas.</p></div></div>
              <div className="admin-table-scroll"><table className="toolbox-table"><thead><tr><th>Filial</th><th>Cancelamento</th><th>1 · Apuração</th><th>2 · SPED</th><th>3 · Documento de arrecadação</th><th>4 · LANÇAMENTO FINANCEIRO</th><th>Detalhamento da filial</th><th>ICMS</th><th>Entrega SPED</th></tr></thead><tbody>{rows.map((row) => {
                const credit = row.result !== null && row.result >= 0;
                const step = agenda.steps.find((item) => item.month === month && item.filial === row.filial);
                const guide = currentAgendaAttachment(agenda.attachments, step, "guide");
                const finance = currentAgendaAttachment(agenda.attachments, step, "finance");
                const processDone = row.apuracaoDone && row.spedMatches && (credit || row.guideDone && row.financeDone && Boolean(guide && finance));
                return <tr key={row.filial}><td><strong>{row.filial} · {row.name}</strong><small>{row.state} · {processDone ? "Processo concluído" : "Em andamento"}</small></td><td>Até {dateLabel(row.dates.cancelUntil)}<small>Libera em {dateLabel(row.dates.readyOn)}</small></td><td>{row.apuracaoDone ? <span className="toolbox-done"><Check size={15} /> Concluída</span> : row.ready && isOwner ? <button className="toolbox-action" disabled={Boolean(pending)} onClick={() => void change("complete_apuracao", row.filial)}>Marcar concluída</button> : <span className="toolbox-wait">{today < row.dates.readyOn ? `Libera em ${dateLabel(row.dates.readyOn)}` : !row.periodClosed ? "Aguarda fechamento" : row.result === null ? "Faltam dados ou saldo" : "Pendente"}</span>}</td><td>{row.spedMatches ? <span className="toolbox-done"><Check size={15} /> Confere</span> : row.spedUploaded ? <span className="toolbox-alert">Divergente</span> : <span className="toolbox-wait">Aguardando arquivo</span>}</td><td>{credit && row.apuracaoDone && row.spedMatches ? <span className="toolbox-done">Dispensado · saldo credor</span> : row.guideDone ? <div className="space-y-1"><span className="toolbox-done"><Check size={15} /> Confirmado</span>{guide && <small title={guide.filename}>Guia: {guide.filename}</small>}{isOwner && <label className="toolbox-action inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {guide ? "Substituir guia" : "Anexar guia"}<input className="sr-only" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label={`Anexar guia ${row.name}`} disabled={Boolean(pending)} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void uploadAttachment(row.filial, "guide", file); }} /></label>}{!guide && !isOwner && <small>Aguardando anexo da guia</small>}</div> : row.apuracaoDone && row.spedMatches ? <a className="toolbox-action" href="/fiscal">Gerar e confirmar guia</a> : <span className="toolbox-wait">Aguardando conferência</span>}</td><td>{credit && row.apuracaoDone && row.spedMatches ? <span className="toolbox-done">Dispensado</span> : row.guideDone ? <div className="space-y-1">{row.financeDone && <span className="toolbox-done"><Check size={15} /> Enviada</span>}{finance && <small title={finance.filename}>Lançamento: {finance.filename}</small>}{guide && isOwner && <label className="toolbox-action inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {finance ? "Substituir imagem" : "Anexar imagem"}<input className="sr-only" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" aria-label={`Anexar lançamento financeiro ${row.name}`} disabled={Boolean(pending)} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void uploadAttachment(row.filial, "finance", file); }} /></label>}{finance && !row.financeDone && isOwner && <button className="toolbox-action" disabled={Boolean(pending)} onClick={() => void change("complete_finance", row.filial)}>Marcar enviada</button>}{!finance && !isOwner && <span className="toolbox-wait">Aguardando imagem</span>}</div> : <span className="toolbox-wait">Aguardando guia</span>}</td><td>{guide && finance ? <a className="toolbox-action inline-flex items-center gap-1" href={`/api/toolbox/agenda/report?month=${encodeURIComponent(month)}&filial=${encodeURIComponent(row.filial)}`}><Download size={14} /> Baixar PDF</a> : <span className="toolbox-wait">Aguardando anexos</span>}</td><td><strong>{dateLabel(row.dates.icmsDue)}</strong><small className={row.result !== null && row.result < 0 && !row.financeDone && today > row.dates.icmsDue ? "toolbox-alert" : ""}>{credit ? "Sem valor a recolher" : deadlineLabel(row.dates.icmsDue, row.financeDone, today)}</small></td><td><strong>{dateLabel(row.dates.spedDue)}</strong><small className={!row.spedMatches && today > row.dates.spedDue ? "toolbox-alert" : ""}>{deadlineLabel(row.dates.spedDue, row.spedMatches, today)}</small></td></tr>;
              })}</tbody></table></div>
            </section>
          </>}
          <section className="toolbox-future-grid"><div className="surface-card"><p className="section-eyebrow">AGENDA FISCAL</p><h3>Parcelamentos</h3><p className="toolbox-muted mt-2">Função reservada para a próxima etapa.</p></div><div className="surface-card"><p className="section-eyebrow">AGENDA FISCAL</p><h3>Retidos Federais</h3><p className="toolbox-muted mt-2">Função reservada para a próxima etapa.</p></div></section>
        </TabsContent>
        {isOwner && <TabsContent value="chaves"><ChavesPanel branches={branches} keyCounts={keyCounts} onImported={() => router.refresh()} /></TabsContent>}
      </Tabs>
    </main>
  </div>;
}

function ChavesPanel({ branches, keyCounts, onImported }: { branches: Record<string, string>; keyCounts: Record<string, number> | null; onImported: () => void }) {
  const [csv, setCsv] = useState<File | null>(null);
  const [sped, setSped] = useState<File | null>(null);
  const [filial, setFilial] = useState("0101");
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [download, setDownload] = useState<{ url: string; filename: string } | null>(null);

  async function uploadCsv() {
    if (!csv) return;
    setBusy("csv"); setFeedback(null);
    try {
      const form = new FormData(); form.set("file", csv);
      const response = await fetch("/api/toolbox/chaves", { method: "POST", body: form, credentials: "same-origin" });
      const data = await response.json() as { ok?: boolean; imported?: number; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível importar as chaves.");
      setFeedback({ ok: true, text: `${data.imported} chaves disponíveis no banco. Um novo CSV atualiza as chaves existentes e adiciona novas notas.` });
      setCsv(null); onImported();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível importar as chaves." }); }
    finally { setBusy(""); }
  }

  async function correctSped() {
    if (!sped) return;
    setBusy("sped"); setFeedback(null);
    if (download) URL.revokeObjectURL(download.url);
    setDownload(null);
    try {
      const form = new FormData(); form.set("file", sped); form.set("filial", filial);
      const response = await fetch("/api/toolbox/chaves/corrigir", { method: "POST", body: form, credentials: "same-origin" });
      if (!response.ok) {
        const data = await response.json() as { error?: string };
        throw new Error(data.error ?? "Não foi possível analisar o SPED.");
      }
      const filled = Number(response.headers.get("x-sped-filled") ?? 0);
      const missing = Number(response.headers.get("x-sped-missing") ?? 0);
      const unmatched = Number(response.headers.get("x-sped-unmatched") ?? 0);
      const blob = await response.blob();
      if (filled) setDownload({ url: URL.createObjectURL(blob), filename: `SPED_CHAVES_${sped.name.replace(/\.txt$/i, "")}.txt` });
      setFeedback({ ok: filled > 0, text: `${filled} de ${missing} NF-e sem chave preenchidas. ${unmatched} sem correspondência no banco.${filled ? " O arquivo corrigido está pronto para baixar." : " Nenhum dado do arquivo foi alterado."}` });
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível analisar o SPED." }); }
    finally { setBusy(""); }
  }

  return <div className="space-y-5">
    <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">BANCO DE CHAVES</p><h3>Importar CSV geral</h3><p className="toolbox-muted mt-2">Colunas: Filial, NF, Série e Chave. O arquivo pode ter até 30 MB. Chaves já cadastradas são atualizadas pela combinação filial, série e número.</p></div><FileText size={25} className="text-[#4270ad]" /></div><div className="toolbox-form"><input type="file" aria-label="CSV geral de chaves" onChange={(event) => setCsv(event.target.files?.[0] ?? null)} disabled={Boolean(busy)} /><button type="button" className="primary-button" disabled={!csv || Boolean(busy)} onClick={() => void uploadCsv()}><Upload size={16} /> {busy === "csv" ? "Importando…" : "Importar CSV"}</button></div>{keyCounts && <p className="toolbox-muted mt-3">{Object.values(keyCounts).reduce((sum, count) => sum + count, 0).toLocaleString("pt-BR")} chaves cadastradas · {Object.entries(keyCounts).map(([code, count]) => `${branches[code] ?? code}: ${count}`).join(" · ")}</p>}</section>
    <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">CORRIGIR SPED</p><h3>Preencher chaves faltantes</h3><p className="toolbox-muted mt-2">O site verifica os registros C100 de NF-e, ignora situação 02 e preserva o restante do TXT. O SPED original não é substituído.</p></div></div><div className="toolbox-form"><div><label className="filter-label" htmlFor="sped-key-branch">Filial do SPED</label><select id="sped-key-branch" className="clear-input" value={filial} onChange={(event) => { setFilial(event.target.value); if (download) URL.revokeObjectURL(download.url); setDownload(null); }}>{Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></div><div><label className="filter-label" htmlFor="sped-key-file">Arquivo SPED</label><input id="sped-key-file" type="file" onChange={(event) => { setSped(event.target.files?.[0] ?? null); if (download) URL.revokeObjectURL(download.url); setDownload(null); }} disabled={Boolean(busy)} /></div><button type="button" className="primary-button" disabled={!sped || Boolean(busy)} onClick={() => void correctSped()}>{busy === "sped" ? "Analisando…" : "Analisar e preencher"}</button></div>{download && <a className="primary-button mt-4 inline-flex items-center gap-2" href={download.url} download={download.filename}><Download size={16} /> Baixar SPED corrigido</a>}</section>
    {feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
  </div>;
}

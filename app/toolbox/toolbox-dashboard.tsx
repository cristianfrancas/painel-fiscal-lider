"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, FileText, LockKeyhole, Upload } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { brl, monthLabel } from "@/lib/dashboard";
import type { FiscalBalance, FiscalPeriod, ModalityData, SpedResult } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";
import type { RetidosData } from "@/lib/retidos-store";
import type { ParcelamentosData } from "@/lib/parcelamentos-model";
import { agendaDates, agendaGroupClosedAt, agendaReadyForReceipt, agendaReceiptVerified, agendaRows, currentAgendaAttachment, todayInBrazil, type AgendaAttachment, type AgendaAttachmentKind, type AgendaGroup, type AgendaPeriod, type AgendaStep } from "@/lib/fiscal-agenda";
import { RetidosPanel } from "./retidos-panel";
import { ParcelamentosPanel } from "./parcelamentos-panel";
import { ModalityPanel } from "./modality-panel";

type Props = {
  branches: Record<string, string>;
  fiscal: { summaries: FiscalSummary[]; periods: FiscalPeriod[]; balances: FiscalBalance[]; spedResults: SpedResult[]; storageAvailable: boolean };
  agenda: { closures: AgendaPeriod[]; steps: AgendaStep[]; attachments: AgendaAttachment[]; storageAvailable: boolean };
  modality: ModalityData;
  keyCounts: Record<string, number> | null;
  retidos: RetidosData;
  parcelamentos: ParcelamentosData;
  isOwner: boolean;
  canAccessFiscal: boolean;
  canAccessCrm: boolean;
  canAccessTransfers: boolean;
  canAccessOrderInvoice: boolean;
  canAccessXml: boolean;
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

export function ToolboxDashboard({ branches, fiscal, agenda, modality, keyCounts, retidos, parcelamentos, isOwner, canAccessFiscal, canAccessCrm, canAccessTransfers, canAccessOrderInvoice, canAccessXml, userEmail, signOutPath }: Props) {
  const router = useRouter();
  const [month, setMonth] = useState(fiscal.periods[0]?.month ?? "");
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [manualFinance, setManualFinance] = useState<{ filial: string; file: File; amount: string } | null>(null);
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
    const sped = fiscal.spedResults.find((item) => item.month === month && item.filial === row.filial);
    return agendaReadyForReceipt(row, agenda.attachments, step) && agendaReceiptVerified(step, sped);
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

  async function uploadAttachment(filial: string, kind: AgendaAttachmentKind, file: File | null, manualAmount?: string) {
    if (!file) return;
    if (kind === "finance" && manualAmount === undefined) setManualFinance(null);
    setPending(`upload|${filial}|${kind}`); setMessage(null);
    try {
      const form = new FormData();
      form.set("month", month); form.set("filial", filial); form.set("kind", kind); form.set("file", file);
      if (kind === "finance") {
        if (manualAmount !== undefined) form.set("manualAmount", manualAmount);
        else {
          try {
            const { readFinanceImageAmount } = await import("@/lib/finance-image-ocr");
            form.set("recognizedAmount", String(await readFinanceImageAmount(file)));
          } catch (error) {
            if (error instanceof Error && error.message.includes("mais de um lançamento")) {
              setMessage({ ok: false, text: error.message });
              return;
            }
            setManualFinance({ filial, file, amount: "" });
            setMessage({ ok: true, text: `Não consegui ler o valor na imagem de ${filial}. Digite o Vlr. Título abaixo e confirme; a imagem será anexada após a conferência com a guia.` });
            return;
          }
        }
      }
      const response = await fetch("/api/toolbox/agenda/attachment", { method: "POST", body: form, credentials: "same-origin" });
      const data = await response.json() as { ok?: boolean; error?: string; validatedAmount?: number; amountSource?: "ocr" | "manual" | null };
      if (kind === "finance" && manualAmount === undefined && response.status === 409 && data.error?.startsWith("O valor lido do lançamento financeiro")) {
        setManualFinance({ filial, file, amount: "" });
        setMessage({ ok: false, text: `${data.error} Se a leitura automática estiver incorreta, informe o valor manualmente abaixo.` });
        return;
      }
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível anexar o arquivo.");
      const amount = typeof data.validatedAmount === "number" ? (data.validatedAmount / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "valor informado";
      if (kind === "finance") setManualFinance(null);
      setMessage({ ok: true, text: kind === "guide" ? `Guia da filial ${filial} validada: identificação, mês e valor de ${amount} conferem com a apuração.` : `Lançamento financeiro da filial ${filial} validado: valor ${data.amountSource === "manual" ? "informado manualmente" : "lido da imagem"} de ${amount} confere com o total da guia. O PDF completo já pode ser baixado.` });
      router.refresh();
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Não foi possível anexar o arquivo." }); }
    finally { setPending(""); }
  }

  async function validateReceipt(filial: string, file: File | null) {
    if (!file) return;
    setPending(`receipt|${filial}`); setMessage(null);
    try {
      const form = new FormData();
      form.set("month", month); form.set("filial", filial); form.set("file", file);
      const response = await fetch("/api/toolbox/agenda/receipt", { method: "POST", body: form, credentials: "same-origin" });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível validar o recibo.");
      setMessage({ ok: true, text: `Recibo conferido com a apuração. Movimento da filial ${filial} concluído. O PDF não foi armazenado.` });
      router.refresh();
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Não foi possível validar o recibo." }); }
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
      <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a href="/" className="admin-link">Painel</a>{canAccessFiscal && <a href="/fiscal" className="admin-link">Apuração Fiscal</a>}{canAccessTransfers && <a href="/transferencias" className="admin-link">Transferências</a>}<a href="/toolbox" className="admin-link" aria-current="page">TOOLBOX</a>{canAccessCrm && <a href="/crm" className="admin-link">CRM</a>}{canAccessOrderInvoice && <a href="/pedido-nf" className="admin-link">Pedido ↔ NF</a>}{canAccessXml && <a href="/xml-recebidos" className="admin-link">XML Recebidos</a>}{isOwner && <a href="/crm-comercial" className="admin-link">CRM Comercial</a>}{isOwner && <a href="/difal" className="admin-link">Simular DIFAL</a>}{isOwner && <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a>}{isOwner ? <a href={signOutPath} target="_top" className="admin-link">Sair</a> : <button type="button" className="admin-link" disabled={signingOut} onClick={() => void signOutViewer()}>{signingOut ? "Saindo…" : "Sair"}</button>}</div>
    </div></header>
    <main className="site-container pb-16 pt-7">
      <Tabs defaultValue="agenda" className="gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ROTINA FISCAL</p><h2 className="page-title">TOOLBOX</h2><p className="toolbox-muted mt-1">Acompanhe o fechamento mensal e os arquivos de cada filial.</p></div><TabsList variant="line" className="public-tabs"><TabsTrigger value="agenda">Agenda Fiscal</TabsTrigger><TabsTrigger value="modalidade">Erro de Modalidade</TabsTrigger><TabsTrigger value="parcelamentos">Parcelamentos</TabsTrigger><TabsTrigger value="retidos">Retidos Federais</TabsTrigger>{isOwner && <TabsTrigger value="chaves">Correção SPED</TabsTrigger>}</TabsList></div>
        <TabsContent value="agenda" className="space-y-5">
          {(!fiscal.storageAvailable || !agenda.storageAvailable) && <p className="storage-warning" role="alert">A agenda está indisponível. Tente novamente mais tarde.</p>}
          {!fiscal.periods.length && <section className="surface-card"><h3>Sem apuração mensal</h3><p className="toolbox-muted mt-2">{isOwner ? "Envie a SFT do mês em Administração para iniciar a Agenda Fiscal." : "Aguarde a SFT mensal do administrador."}</p></section>}
          {fiscal.periods.length > 0 && fiscal.storageAvailable && agenda.storageAvailable && <>
            <section className="surface-card"><div className="toolbox-period"><div><label className="filter-label" htmlFor="agenda-month">Mês de apuração</label><select id="agenda-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setMessage(null); setManualFinance(null); }}>{fiscal.periods.map((period) => <option key={period.month} value={period.month}>{monthLabel(period.month)}</option>)}</select></div><div><strong>{finished} de {rows.length} filiais concluídas</strong><p className="toolbox-muted">ICMS: SC dia 10; demais filiais dia 12. Entrega do SPED: dia 20 do mês seguinte.</p></div></div></section>
            {message && <p className={message.ok ? "upload-success" : "upload-error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
            <div className="grid gap-4 lg:grid-cols-2">{closingGroups.map(({ group, label, readyOn, closedAt }) => <section key={group} className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">FECHAMENTO DA SFT · {label}</p><h3>{closedAt ? "Filiais fechadas" : `Disponível a partir de ${dateLabel(readyOn)}`}</h3><p className="toolbox-muted mt-2">{closedAt ? `Confirmado em ${new Date(closedAt).toLocaleString("pt-BR")}. Novos envios não alteram a apuração destas filiais.` : `Confirme manualmente a SFT completa de ${monthLabel(month)} para ${label}. O envio de uma SFT do mês seguinte abre a próxima apuração.`}</p></div>{isOwner && !closedAt && <button type="button" className="primary-button" disabled={Boolean(pending) || today < readyOn} onClick={() => void change("close_sft", undefined, group)}>Confirmar fechamento</button>}</div></section>)}</div>
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">POR FILIAL</p><h3>Apuração, SPED e guia</h3><p className="toolbox-muted mt-2">Janela de cancelamento definida para esta rotina: 7 dias em PR e RS; 1 dia em SC e SP, contados do fim do mês. Após confirmar a guia, anexe o PDF original com texto selecionável: filial, mês e valor serão conferidos com a apuração. Depois anexe um print nítido com o cabeçalho Vlr. Título e uma única linha do lançamento; o valor será comparado ao total da guia. Se a leitura da imagem falhar, digite o valor com a imagem anexada para a mesma conferência. O PDF da filial reunirá esses anexos e os valores de ICMS de entradas e saídas. O recibo do SPED encerra o movimento quando CNPJ, período e valores conferem; o arquivo é descartado após a validação.</p></div></div>
              <div className="admin-table-scroll"><table className="toolbox-table"><thead><tr><th>Filial</th><th>ICMS a pagar</th><th>Cancelamento</th><th>1 · Apuração</th><th>2 · SPED</th><th>3 · Documento de arrecadação</th><th>4 · LANÇAMENTO FINANCEIRO</th><th>5 · Recibo SPED</th><th>Detalhamento da filial</th><th>ICMS</th><th>Entrega SPED</th></tr></thead><tbody>{rows.map((row) => {
                const credit = row.result !== null && row.result >= 0;
                const step = agenda.steps.find((item) => item.month === month && item.filial === row.filial);
                const guide = currentAgendaAttachment(agenda.attachments, step, "guide");
                const finance = currentAgendaAttachment(agenda.attachments, step, "finance");
                const sped = fiscal.spedResults.find((item) => item.month === month && item.filial === row.filial);
                const readyForReceipt = agendaReadyForReceipt(row, agenda.attachments, step);
                const receiptVerified = readyForReceipt && agendaReceiptVerified(step, sped);
                return <tr key={row.filial} className={receiptVerified ? "toolbox-movement-complete" : undefined}><td><strong>{row.filial} · {row.name}</strong><small>{row.state} · {receiptVerified ? "Movimento concluído" : "Em andamento"}</small></td><td><strong>{row.result === null ? "Pendente" : brl.format(Math.max(0, -row.result) / 100)}</strong>{row.result !== null && row.result >= 0 && <small>Sem ICMS a pagar</small>}</td><td>Até {dateLabel(row.dates.cancelUntil)}<small>Libera em {dateLabel(row.dates.readyOn)}</small></td><td>{row.apuracaoDone ? <span className="toolbox-done"><Check size={15} /> Concluída</span> : row.ready && isOwner ? <button className="toolbox-action" disabled={Boolean(pending)} onClick={() => void change("complete_apuracao", row.filial)}>Marcar concluída</button> : <span className="toolbox-wait">{today < row.dates.readyOn ? `Libera em ${dateLabel(row.dates.readyOn)}` : !row.periodClosed ? "Aguarda fechamento" : row.result === null ? "Faltam dados ou saldo" : "Pendente"}</span>}</td><td>{row.spedMatches ? <span className="toolbox-done"><Check size={15} /> Confere</span> : row.spedUploaded ? <span className="toolbox-alert">Divergente</span> : <span className="toolbox-wait">Aguardando arquivo</span>}</td><td>{credit && row.apuracaoDone && row.spedMatches ? <span className="toolbox-done">Dispensado · saldo credor</span> : row.guideDone ? <div className="space-y-1"><span className="toolbox-done"><Check size={15} /> Confirmado</span>{guide && <small title={guide.filename}>Guia: {guide.filename}</small>}{isOwner && <label className="toolbox-action inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {guide ? "Substituir guia" : "Anexar guia"}<input className="sr-only" type="file" accept=".pdf,application/pdf" aria-label={`Anexar guia ${row.name}`} disabled={Boolean(pending)} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void uploadAttachment(row.filial, "guide", file); }} /></label>}{!guide && !isOwner && <small>Aguardando anexo da guia</small>}</div> : row.apuracaoDone && row.spedMatches ? isOwner ? <a className="toolbox-action" href="/fiscal">Gerar e confirmar guia</a> : <span className="toolbox-wait">Aguardando guia</span> : <span className="toolbox-wait">Aguardando conferência</span>}</td><td>{credit && row.apuracaoDone && row.spedMatches ? <span className="toolbox-done">Dispensado</span> : row.guideDone ? <div className="space-y-1">{row.financeDone && <span className="toolbox-done"><Check size={15} /> Enviada</span>}{finance && <small title={finance.filename}>Lançamento: {finance.filename}{finance.amountSource === "manual" && finance.validatedAmount !== null ? ` · Valor informado: ${brl.format(finance.validatedAmount / 100)}` : ""}</small>}{guide && isOwner && <label className="toolbox-action inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {finance ? "Substituir imagem" : "Anexar imagem"}<input className="sr-only" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" aria-label={`Anexar lançamento financeiro ${row.name}`} disabled={Boolean(pending)} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void uploadAttachment(row.filial, "finance", file); }} /></label>}{manualFinance?.filial === row.filial && isOwner && <form className="mt-2 space-y-2 rounded-lg border border-amber-300/40 p-2" onSubmit={(event) => { event.preventDefault(); void uploadAttachment(row.filial, "finance", manualFinance.file, manualFinance.amount); }}><small>Não foi possível ler a imagem: {manualFinance.file.name}. Informe o Vlr. Título para comparar com a guia.</small><label className="filter-label" htmlFor={`finance-amount-${row.filial}`}>Valor do lançamento (R$)</label><input id={`finance-amount-${row.filial}`} className="clear-input w-36" type="text" inputMode="decimal" placeholder="1.234,56" value={manualFinance.amount} onChange={(event) => setManualFinance({ ...manualFinance, amount: event.target.value })} required /><div className="flex flex-wrap gap-2"><button className="toolbox-action" type="submit" disabled={Boolean(pending)}>Conferir e anexar</button><button className="toolbox-action" type="button" onClick={() => setManualFinance(null)}>Cancelar</button></div></form>}{finance && !row.financeDone && isOwner && <button className="toolbox-action" disabled={Boolean(pending)} onClick={() => void change("complete_finance", row.filial)}>Marcar enviada</button>}{!finance && !isOwner && <span className="toolbox-wait">Aguardando imagem</span>}</div> : <span className="toolbox-wait">Aguardando guia</span>}</td><td>{receiptVerified ? <span className="toolbox-done"><Check size={15} /> Movimento concluído</span> : <span className="toolbox-wait">{readyForReceipt ? "Aguardando validação" : "Aguardando etapas anteriores"}</span>}{readyForReceipt && isOwner && <label className="toolbox-action mt-2 inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {receiptVerified ? "Validar outro recibo" : "Anexar recibo PDF"}<input className="sr-only" type="file" accept=".pdf,application/pdf" aria-label={`Validar recibo SPED ${row.name}`} disabled={Boolean(pending)} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void validateReceipt(row.filial, file); }} /></label>}</td><td>{guide && finance ? <a className="toolbox-action inline-flex items-center gap-1" href={`/api/toolbox/agenda/report?month=${encodeURIComponent(month)}&filial=${encodeURIComponent(row.filial)}`}><Download size={14} /> Baixar PDF</a> : <span className="toolbox-wait">Aguardando anexos</span>}</td><td><strong>{dateLabel(row.dates.icmsDue)}</strong><small className={row.result !== null && row.result < 0 && !row.financeDone && today > row.dates.icmsDue ? "toolbox-alert" : ""}>{credit ? "Sem valor a recolher" : deadlineLabel(row.dates.icmsDue, row.financeDone, today)}</small></td><td><strong>{dateLabel(row.dates.spedDue)}</strong><small className={!receiptVerified && today > row.dates.spedDue ? "toolbox-alert" : ""}>{deadlineLabel(row.dates.spedDue, receiptVerified, today)}</small></td></tr>;
              })}</tbody></table></div>
            </section>
          </>}
        </TabsContent>
        <TabsContent value="modalidade"><ModalityPanel data={modality} fiscalMonths={fiscal.periods.map((period) => period.month)} branches={branches} isOwner={isOwner} /></TabsContent>
        <TabsContent value="parcelamentos"><ParcelamentosPanel data={parcelamentos} isOwner={isOwner} /></TabsContent>
        <TabsContent value="retidos"><RetidosPanel data={retidos} isOwner={isOwner} /></TabsContent>
        {isOwner && <TabsContent value="chaves"><ChavesPanel branches={branches} fiscal={fiscal} agenda={agenda} keyCounts={keyCounts} onImported={() => router.refresh()} /></TabsContent>}
      </Tabs>
    </main>
  </div>;
}

function ChavesPanel({ branches, fiscal, agenda, keyCounts, onImported }: { branches: Record<string, string>; fiscal: Props["fiscal"]; agenda: Props["agenda"]; keyCounts: Record<string, number> | null; onImported: () => void }) {
  const [csv, setCsv] = useState<File | null>(null);
  const [month, setMonth] = useState(fiscal.periods[0]?.month ?? "");
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [download, setDownload] = useState<{ url: string; filename: string; filial: string; month: string; warning: string } | null>(null);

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

  async function syncSf2(filial: string) {
    if (!month) return;
    setBusy(`sf2-${filial}`); setFeedback(null);
    let imported = 0; let skipped = 0; let conflicts = 0;
    try {
      let totalPages = 1;
      for (let page = 1; page <= totalPages; page += 1) {
        const response = await fetch("/api/toolbox/chaves/sf2", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ branch: filial, month, page }), credentials: "same-origin" });
        const result = await response.json() as { ok?: boolean; imported?: number; skipped?: number; conflicts?: number; totalPages?: number; error?: string };
        if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível consultar a SF2.");
        if (!Number.isSafeInteger(result.totalPages) || result.totalPages! < 0 || result.totalPages! > 20000) throw new Error("Paginação da SF2 inválida.");
        totalPages = Math.max(1, result.totalPages!);
        imported += result.imported ?? 0; skipped += result.skipped ?? 0; conflicts += result.conflicts ?? 0;
      }
      setFeedback({ ok: conflicts === 0, text: `SF2 de ${branches[filial] ?? filial}, ${monthLabel(month)}: ${imported} chaves conferidas, ${skipped} notas sem chave válida ou canceladas${conflicts ? `, ${conflicts} conflitos com chaves já cadastradas — mantidas para revisão` : ""}. A apuração e o TXT original não foram alterados.` });
      onImported();
    } catch (error) { setFeedback({ ok: false, text: `${imported} chaves conferidas antes da interrupção. ${error instanceof Error ? error.message : "Falha na consulta SF2."}` }); }
    finally { setBusy(""); }
  }

  async function correctSped(filial: string) {
    setBusy(filial); setFeedback(null);
    if (download) URL.revokeObjectURL(download.url);
    setDownload(null);
    try {
      const response = await fetch("/api/toolbox/chaves/corrigir", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ month, filial }), credentials: "same-origin" });
      if (!response.ok) {
        const data = await response.json() as { error?: string };
        throw new Error(data.error ?? "Não foi possível analisar o SPED.");
      }
      const filled = Number(response.headers.get("x-sped-filled") ?? 0);
      const missing = Number(response.headers.get("x-sped-missing") ?? 0);
      const unmatched = Number(response.headers.get("x-sped-unmatched") ?? 0);
      const canceledRemoved = Number(response.headers.get("x-sped-canceled-removed") ?? 0);
      const e116Due = response.headers.get("x-sped-e116-due") ?? "";
      const blob = await response.blob();
      const sped = fiscal.spedResults.find((item) => item.month === month && item.filial === filial);
      const filename = `SPED_CORRIGIDO_${(sped?.filename ?? `${month}_${filial}`).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.txt$/i, "")}.txt`;
      setDownload({ url: URL.createObjectURL(blob), filename, filial, month, warning: unmatched ? `${unmatched} chave(s) pendente(s).` : "" });
      setFeedback({ ok: unmatched === 0, text: `${canceledRemoved} NF-e sem chave na situação 02 removidas da cópia corrigida. ${filled} de ${missing} outras NF-e sem chave preenchidas; ${unmatched} sem correspondência${unmatched ? " — o TXT ainda tem chaves pendentes" : ""}. Nome da empresa corrigido${e116Due ? " e E116 incluído" : ""}. Confira a exclusão com o responsável fiscal e valide o TXT no PVA antes de transmitir.` });
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível analisar o SPED." }); }
    finally { setBusy(""); }
  }

  return <div className="space-y-5">
    <section className="surface-card">
      <div className="surface-heading"><div><p className="section-eyebrow">BANCO DE CHAVES</p><h3>Chaves da SF2</h3><p className="toolbox-muted mt-2">Consulte a SF2 do Protheus por mês e filial com o acesso já guardado em Administração. O CSV continua disponível para notas antigas. Chaves conflitantes com o banco atual ficam preservadas para revisão.</p></div><FileText size={25} className="text-[#4270ad]" /></div>
      <div className="toolbox-form"><input type="file" accept=".csv,text/csv" aria-label="Relatório SF2 de chaves" onChange={(event) => setCsv(event.target.files?.[0] ?? null)} disabled={Boolean(busy)} /><button type="button" className="primary-button" disabled={!csv || Boolean(busy)} onClick={() => void uploadCsv()}><Upload size={16} /> {busy === "csv" ? "Importando…" : "Importar CSV"}</button></div>
      {keyCounts && <p className="toolbox-muted mt-3">{Object.values(keyCounts).reduce((sum, count) => sum + count, 0).toLocaleString("pt-BR")} chaves cadastradas · {Object.entries(keyCounts).map(([code, count]) => `${branches[code] ?? code}: ${count}`).join(" · ")}</p>}
    </section>
    <section className="surface-card">
      <div className="surface-heading"><div><p className="section-eyebrow">POR FILIAL</p><h3>Corrigir SPED importado</h3><p className="toolbox-muted mt-2">Usa o TXT já enviado na Apuração Fiscal. Na cópia para download, remove NF-e C100 sem chave na situação 02 e seus registros dependentes, recalcula os totalizadores, preenche as demais chaves e ajusta o nome no registro 0000. No E116, usa o código informado para cada estado e confere o valor com a guia PDF da Agenda. O TXT original permanece intacto. A exclusão deve ser conferida pelo responsável fiscal antes da transmissão.</p></div></div>
      <div className="toolbox-form"><div><label className="filter-label" htmlFor="correcao-month">Mês de apuração</label><select id="correcao-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setFeedback(null); if (download) URL.revokeObjectURL(download.url); setDownload(null); }}>{fiscal.periods.map((period) => <option key={period.month} value={period.month}>{monthLabel(period.month)}</option>)}</select></div></div>
      {!month ? <p className="toolbox-muted mt-3">Envie primeiro a SFT do mês na Administração.</p> : <div className="admin-table-scroll mt-4"><table className="toolbox-table"><thead><tr><th>Filial</th><th>SPED da Apuração</th><th>Guia da Agenda</th><th>Chaves cadastradas</th><th>SF2 do Protheus</th><th>Correção</th></tr></thead><tbody>{Object.entries(branches).map(([filial, name]) => {
        const sped = fiscal.spedResults.find((item) => item.month === month && item.filial === filial);
        const step = agenda.steps.find((item) => item.month === month && item.filial === filial);
        const guide = currentAgendaAttachment(agenda.attachments, step, "guide");
        const hasGuide = sped?.payable === 0 || guide?.mimeType === "application/pdf";
        const canCorrect = Boolean(sped?.objectKey && hasGuide);
        return <tr key={filial}><td><strong>{filial} · {name}</strong></td><td>{sped ? <><span>{sped.filename}</span><small>{sped.objectKey ? "TXT disponível" : "Reenvie uma vez na Apuração"}</small></> : "Não enviado"}</td><td>{sped?.payable === 0 ? "Sem guia · saldo credor" : guide ? <><span>{guide.filename}</span><small>{guide.mimeType === "application/pdf" ? "PDF disponível" : "Para E116 automático, anexe PDF"}</small></> : "Aguardando guia confirmada"}</td><td>{(keyCounts?.[filial] ?? 0).toLocaleString("pt-BR")}</td><td><button type="button" className="toolbox-action" disabled={Boolean(busy)} onClick={() => void syncSf2(filial)}>{busy === `sf2-${filial}` ? "Consultando…" : "Buscar chaves"}</button></td><td><button type="button" className="primary-button" disabled={!canCorrect || Boolean(busy)} onClick={() => void correctSped(filial)}>{busy === filial ? "Corrigindo…" : "Corrigir"}</button>{download?.filial === filial && download.month === month && <><a className="toolbox-action mt-2 inline-flex items-center gap-1" href={download.url} download={download.filename}><Download size={15} /> Baixar TXT corrigido</a>{download.warning && <small className="toolbox-alert">{download.warning}</small>}</>}</td></tr>;
      })}</tbody></table></div>}
    </section>
    {feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
  </div>;
}

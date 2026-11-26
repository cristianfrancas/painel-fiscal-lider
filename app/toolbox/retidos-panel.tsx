"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, Upload } from "lucide-react";
import { monthLabel } from "@/lib/dashboard";
import { retidosDueDate, type RetidoEntry, type RetidoTributo } from "@/lib/retidos-sd1";
import type { RetidosData } from "@/lib/retidos-store";

const money = (amount: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(amount / 100);
const dateLabel = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
const taxOrder: Record<RetidoTributo, number> = { ISS: 0, CSRF: 1, IRRF: 2, INSS: 3 };

type InvoiceRow = {
  key: string;
  filial: string;
  documento: string;
  serie: string;
  fornecedor: string;
  loja: string;
  dataEmissao: string;
  dataDigitacao: string;
  irrf: number;
  csrf: number;
  iss: number;
  inss: number;
};

function invoiceRows(entries: RetidoEntry[]): InvoiceRow[] {
  const found = new Map<string, InvoiceRow>();
  for (const entry of entries) {
    const row = found.get(entry.invoiceKey) ?? {
      key: entry.invoiceKey, filial: entry.filial, documento: entry.documento, serie: entry.serie,
      fornecedor: entry.fornecedor, loja: entry.loja, dataEmissao: entry.dataEmissao,
      dataDigitacao: entry.dataDigitacao, irrf: 0, csrf: 0, iss: 0, inss: 0,
    };
    if (entry.tributo === "IRRF") row.irrf += entry.amount;
    else if (entry.tributo === "CSRF") row.csrf += entry.amount;
    else if (entry.tributo === "ISS") row.iss += entry.amount;
    else row.inss += entry.amount;
    found.set(entry.invoiceKey, row);
  }
  return [...found.values()].sort((a, b) => a.filial.localeCompare(b.filial) || a.documento.localeCompare(b.documento));
}

export function RetidosPanel({ data, isOwner }: { data: RetidosData; isOwner: boolean }) {
  const router = useRouter();
  const [month, setMonth] = useState(data.periods[0]?.month ?? "");
  const [view, setView] = useState<"apuracao" | "resumo">("apuracao");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [justFinalized, setJustFinalized] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const [cities, setCities] = useState<Record<string, string>>({});
  const [guideFile, setGuideFile] = useState<File | null>(null);
  const period = data.periods.find((item) => item.month === month);
  const guide = data.guides.find((item) => item.month === month);
  const entries = useMemo(() => data.entries.filter((item) => item.month === month), [data.entries, month]);
  const invoices = useMemo(() => invoiceRows(entries), [entries]);
  const finalized = Boolean(period?.finalizedAt || justFinalized === month);
  const totals = useMemo(() => ({
    ISS: entries.filter((item) => item.tributo === "ISS").reduce((sum, item) => sum + item.amount, 0),
    CSRF: entries.filter((item) => item.tributo === "CSRF").reduce((sum, item) => sum + item.amount, 0),
    IRRF: entries.filter((item) => item.tributo === "IRRF").reduce((sum, item) => sum + item.amount, 0),
    INSS: entries.filter((item) => item.tributo === "INSS").reduce((sum, item) => sum + item.amount, 0),
  }), [entries]);
  const activeIssTotal = entries.filter((item) => item.tributo === "ISS" && !item.issIgnoredAt).reduce((sum, item) => sum + item.amount, 0);
  const guidesVerified = Boolean(guide && guide.csrfAmount === totals.CSRF && guide.irrfAmount === totals.IRRF);
  const issComplete = entries.filter((entry) => entry.tributo === "ISS").every((entry) => entry.issIgnoredAt || (entry.issCompletedAt && data.issGuides.some((item) => item.invoiceKey === entry.invoiceKey)));
  const reportReady = (totals.CSRF + totals.IRRF === 0 || guidesVerified) && (totals.INSS === 0 || Boolean(period?.inssDctfAt)) && issComplete;

  async function importSd1() {
    if (!file || !isOwner) return;
    setBusy("import"); setFeedback(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/toolbox/retidos", { method: "POST", body: form, credentials: "same-origin" });
      const result = await response.json() as { ok?: boolean; error?: string; month?: string; invoiceCount?: number };
      if (!response.ok || !result.ok || !result.month) throw new Error(result.error ?? "Não foi possível importar o SD1.");
      setMonth(result.month); setView("apuracao"); setFile(null);
      setFeedback({ ok: true, text: `SD1 de ${monthLabel(result.month)} importado. ${result.invoiceCount ?? 0} notas com retenção.` });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível importar o SD1." }); }
    finally { setBusy(""); }
  }

  async function finalize() {
    if (!month || !isOwner || !window.confirm(`Finalizar a apuração de ${monthLabel(month)} com ${invoices.length} notas? Depois disso, o SD1 deste mês não poderá ser substituído.`)) return;
    setBusy("finalize"); setFeedback(null);
    try {
      const response = await fetch("/api/toolbox/retidos", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "finalize", month }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível finalizar a apuração.");
      setJustFinalized(month); setView("resumo");
      setFeedback({ ok: true, text: "Apuração finalizada. Preencha o nome da empresa de cada nota no resumo." });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível finalizar a apuração." }); }
    finally { setBusy(""); }
  }

  async function saveCompany(entry: RetidoEntry) {
    if (!isOwner) return;
    const companyName = (names[entry.invoiceKey] ?? entry.companyName).trim().replace(/\s+/g, " ");
    if (companyName === entry.companyName) return;
    setBusy(entry.invoiceKey); setFeedback(null);
    try {
      const response = await fetch("/api/toolbox/retidos", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "company", month, invoiceKey: entry.invoiceKey, companyName }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível salvar a empresa.");
      setNames((current) => ({ ...current, [entry.invoiceKey]: companyName }));
      setFeedback({ ok: true, text: `Empresa da NF ${entry.documento} salva.` });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível salvar a empresa." }); }
    finally { setBusy(""); }
  }

  async function uploadGuide() {
    if (!guideFile || !isOwner || !month) return;
    setBusy("guide"); setFeedback(null);
    try {
      const form = new FormData();
      form.set("month", month); form.set("file", guideFile);
      const response = await fetch("/api/toolbox/retidos/guide", { method: "POST", body: form, credentials: "same-origin" });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível validar as guias.");
      setGuideFile(null);
      setFeedback({ ok: true, text: "IRRF e CSRF conferidos com a apuração. As linhas correspondentes foram concluídas." });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível validar as guias." }); }
    finally { setBusy(""); }
  }

  async function uploadIssGuide(entry: RetidoEntry, file: File | null) {
    if (!file || !isOwner || !month) return;
    setBusy(`iss-guide|${entry.invoiceKey}`); setFeedback(null);
    try {
      const form = new FormData();
      form.set("month", month); form.set("invoiceKey", entry.invoiceKey); form.set("file", file);
      const response = await fetch("/api/toolbox/retidos/iss-guide", { method: "POST", body: form, credentials: "same-origin" });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível anexar a guia de ISS.");
      setFeedback({ ok: true, text: `Guia de ISS da NF ${entry.documento} anexada. Informe a cidade e marque concluído.` });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível anexar a guia de ISS." }); }
    finally { setBusy(""); }
  }

  async function completeTax(action: "inss_dctf" | "iss_complete", entry?: RetidoEntry) {
    if (!isOwner || !month) return;
    const city = entry ? (cities[entry.invoiceKey] ?? entry.issCity ?? "").trim() : "";
    if (entry && !city) { setFeedback({ ok: false, text: "Informe a cidade do ISS antes de concluir." }); return; }
    if (action === "inss_dctf" && !window.confirm(`Confirmar que a DCTF de ${monthLabel(month)} foi entregue?`)) return;
    setBusy(entry ? `iss|${entry.invoiceKey}` : "inss"); setFeedback(null);
    try {
      const response = await fetch("/api/toolbox/retidos", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, month, invoiceKey: entry?.invoiceKey, city }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível concluir a etapa.");
      setFeedback({ ok: true, text: entry ? `ISS da NF ${entry.documento} concluído para ${city}.` : "DCTF entregue. INSS concluído para o mês." });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível concluir a etapa." }); }
    finally { setBusy(""); }
  }

  async function setIssIgnored(entry: RetidoEntry, ignored: boolean) {
    if (!isOwner || !month) return;
    if (ignored && !window.confirm(`Ignorar o ISS da NF ${entry.documento}? Ele ficará fora dos totais do resumo e do PDF, mas continuará registrado na apuração.`)) return;
    setBusy(`iss-ignore|${entry.invoiceKey}`); setFeedback(null);
    try {
      const response = await fetch("/api/toolbox/retidos", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: ignored ? "iss_ignore" : "iss_restore", month, invoiceKey: entry.invoiceKey }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível alterar o ISS.");
      setFeedback({ ok: true, text: ignored ? `ISS da NF ${entry.documento} ignorado e excluído do PDF.` : `ISS da NF ${entry.documento} restaurado. Confira a guia e marque concluído, se aplicável.` });
      router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível alterar o ISS." }); }
    finally { setBusy(""); }
  }

  return <div className="space-y-5">
    {!data.storageAvailable && <p className="storage-warning" role="alert">Retidos Federais está indisponível. Tente novamente mais tarde.</p>}
    {data.storageAvailable && <>
      <section className="surface-card">
        <div className="surface-heading"><div><p className="section-eyebrow">RETIDOS FEDERAIS</p><h3>{view === "resumo" && finalized ? "Resumo da apuração" : "Apuração pelo SD1"}</h3><p className="toolbox-muted mt-2">Competência identificada pela DT Digitação. IRRF 1708, CSRF 5952 (PIS + Cofins + CSLL), ISS 0000 e INSS 1162.</p></div></div>
        <div className="toolbox-period mt-4"><div><label className="filter-label" htmlFor="retidos-month">Mês de apuração</label><select id="retidos-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setView("apuracao"); setFeedback(null); }}>{!data.periods.length && <option value="">Nenhum mês importado</option>}{data.periods.map((item) => <option key={item.month} value={item.month}>{monthLabel(item.month)}</option>)}</select></div>{period && <div><strong>{period.invoiceCount} notas com retenção</strong><p className="toolbox-muted">{data.scoped ? "Dados da filial autorizada" : `${period.filename} · ${period.sourceRows.toLocaleString("pt-BR")} linhas do SD1`}</p></div>}</div>
        {period && <div className="flex flex-wrap gap-2 mt-4"><button type="button" className="toolbox-action" onClick={() => setView("apuracao")} aria-current={view === "apuracao" ? "page" : undefined}>Apuração</button>{finalized && <button type="button" className="toolbox-action" onClick={() => setView("resumo")} aria-current={view === "resumo" ? "page" : undefined}>Resumo</button>}</div>}
      </section>

      {isOwner && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">IMPORTAÇÃO MENSAL</p><h3>Enviar SD1</h3><p className="toolbox-muted mt-2">Envie um CSV com um único mês de DT Digitação. Reenviar o mesmo mês substitui apenas uma apuração ainda não finalizada.</p></div></div><div className="toolbox-form mt-4"><div><label className="filter-label" htmlFor="retidos-file">Arquivo SD1 (.csv)</label><input id="retidos-file" type="file" accept=".csv,text/csv" disabled={Boolean(busy)} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></div><button type="button" className="primary-button" disabled={!file || Boolean(busy)} onClick={() => void importSd1()}><Upload size={16} /> {busy === "import" ? "Importando…" : "Importar SD1"}</button></div></section>}
      {feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}

      {!period && <section className="surface-card"><h3>Nenhum SD1 importado</h3><p className="toolbox-muted mt-2">Envie o CSV mensal para listar somente as notas com retenção.</p></section>}
      {period && view === "apuracao" && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">NOTAS COM RETENÇÃO · {monthLabel(month).toUpperCase()}</p><h3>Conferência antes de finalizar</h3><p className="toolbox-muted mt-2">Valores somados por nota e tributo, sem misturar os itens da mesma NF.</p></div>{isOwner && !finalized && <button type="button" className="primary-button" disabled={Boolean(busy)} onClick={() => void finalize()}>{busy === "finalize" ? "Finalizando…" : "Finalizar apuração"}</button>}{finalized && <span className="toolbox-done"><Check size={16} /> Finalizada</span>}</div><div className="admin-table-scroll mt-5"><table className="retidos-table"><thead><tr><th>Filial</th><th>Nota fiscal / série</th><th>Emissão</th><th>Digitação</th><th>Fornecedor / loja</th><th>ISS</th><th>IRRF</th><th>CSRF</th><th>INSS</th><th>Total retido</th></tr></thead><tbody>{invoices.map((row) => <tr key={row.key}><td>{row.filial}</td><td><strong>{row.documento}</strong>{row.serie && ` / ${row.serie}`}</td><td>{dateLabel(row.dataEmissao)}</td><td>{dateLabel(row.dataDigitacao)}</td><td>{row.fornecedor} / {row.loja}</td><td>{money(row.iss)}</td><td>{money(row.irrf)}</td><td>{money(row.csrf)}</td><td>{money(row.inss)}</td><td><strong>{money(row.iss + row.irrf + row.csrf + row.inss)}</strong></td></tr>)}</tbody><tfoot><tr><th colSpan={5}>Total do mês</th><th>{money(totals.ISS)}</th><th>{money(totals.IRRF)}</th><th>{money(totals.CSRF)}</th><th>{money(totals.INSS)}</th><th>{money(totals.ISS + totals.IRRF + totals.CSRF + totals.INSS)}</th></tr></tfoot></table></div>{!invoices.length && <p className="toolbox-muted mt-4">O SD1 não tem retenções neste mês.</p>}</section>}

      {period && view === "resumo" && finalized && <section className="surface-card">
        <div className="surface-heading"><div><p className="section-eyebrow">RESUMO · {monthLabel(month).toUpperCase()}</p><h3>Tributos a recolher</h3><p className="toolbox-muted mt-2">Vencimento exibido conforme a regra informada: dia 20 do mês seguinte. Confira eventuais ajustes legais e, para ISS, o prazo do município antes do recolhimento. ISS ignorado permanece na apuração original, mas não entra neste resumo nem no PDF.</p></div></div>
        <div className="retidos-totals mt-5"><div><small>ISS · 0000</small><strong>{money(activeIssTotal)}</strong></div><div><small>CSRF · 5952</small><strong>{money(totals.CSRF)}</strong></div><div><small>IRRF · 1708</small><strong>{money(totals.IRRF)}</strong></div><div><small>INSS · 1162</small><strong>{money(totals.INSS)}</strong></div><div><small>Total</small><strong>{money(activeIssTotal + totals.CSRF + totals.IRRF + totals.INSS)}</strong></div></div>
        <div className="retidos-actions mt-5">
          {(totals.CSRF > 0 || totals.IRRF > 0) && <div className="retidos-action-card"><div><strong>Guias IRRF e CSRF</strong><p className="toolbox-muted">Gere as guias no Sicalc e envie um único PDF. O sistema confere o código e o valor principal de cada tributo com a apuração.</p>{guidesVerified && <span className="toolbox-done"><Check size={15} /> Guias conferidas · {guide?.filename}</span>}</div>{isOwner && <div className="flex flex-wrap items-center gap-2"><a className="primary-button" href="https://sicalc.receita.fazenda.gov.br/sicalc/rapido/contribuinte" target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /> Gerar guia</a><label className="filter-label" htmlFor="retidos-guide-file">PDF das duas guias</label><input id="retidos-guide-file" type="file" accept=".pdf,application/pdf" disabled={Boolean(busy)} onChange={(event) => setGuideFile(event.target.files?.[0] ?? null)} /><button type="button" className="toolbox-action" disabled={!guideFile || Boolean(busy)} onClick={() => void uploadGuide()}><Upload size={15} /> {busy === "guide" ? "Conferindo…" : guidesVerified ? "Substituir e conferir" : "Anexar e conferir"}</button></div>}</div>}
          {totals.INSS > 0 && <div className="retidos-action-card"><div><strong>INSS · DCTF</strong><p className="toolbox-muted">Marque após a entrega da declaração.</p>{period.inssDctfAt && <span className="toolbox-done"><Check size={15} /> DCTF entregue</span>}</div>{isOwner && !period.inssDctfAt && <button type="button" className="toolbox-action" disabled={Boolean(busy)} onClick={() => void completeTax("inss_dctf")}>{busy === "inss" ? "Salvando…" : "DCTF entregue"}</button>}</div>}
          <div className="retidos-action-card"><div><strong>PDF do resumo e guias</strong><p className="toolbox-muted">Disponível quando todas as etapas estiverem concluídas. Inclui IRRF, CSRF e ISS ativo com as guias anexadas; não inclui INSS nem ISS ignorado.</p></div>{!isOwner ? <span className="toolbox-wait">Disponível ao administrador</span> : reportReady && entries.length > 0 ? <a className="primary-button" href={`/api/toolbox/retidos/report?month=${encodeURIComponent(month)}`}><ExternalLink size={15} /> Gerar PDF</a> : <span className="toolbox-wait">Aguardando conclusão</span>}</div>
        </div>
        <div className="admin-table-scroll mt-5"><table className="retidos-table retidos-summary"><thead><tr><th>Código</th><th>Tributo</th><th>Empresa da NF</th><th>Nota fiscal</th><th>Filial / centro de custo</th><th>Vencimento</th><th>Apuração</th><th>Valor</th><th>Situação / cidade</th></tr></thead><tbody>{[...entries].sort((a, b) => taxOrder[a.tributo] - taxOrder[b.tributo] || a.filial.localeCompare(b.filial) || a.documento.localeCompare(b.documento)).map((entry) => {
          const issGuide = data.issGuides.find((item) => item.invoiceKey === entry.invoiceKey);
          const ignored = entry.tributo === "ISS" && Boolean(entry.issIgnoredAt);
          const done = entry.tributo === "ISS" ? Boolean(ignored || (entry.issCompletedAt && issGuide)) : entry.tributo === "INSS" ? Boolean(period.inssDctfAt) : guidesVerified;
          return <tr key={`${entry.invoiceKey}|${entry.tributo}`} className={done ? "retidos-verified" : undefined}>
            <td>{entry.codigo}</td><td><strong>{entry.tributo}</strong></td>
            <td>{isOwner ? <input className="clear-input" aria-label={`Empresa da NF ${entry.documento}, filial ${entry.filial}`} value={names[entry.invoiceKey] ?? entry.companyName} maxLength={180} disabled={busy === entry.invoiceKey} placeholder="Informar empresa" onChange={(event) => setNames((current) => ({ ...current, [entry.invoiceKey]: event.target.value }))} onBlur={() => void saveCompany(entry)} /> : entry.companyName || "—"}</td>
            <td>{entry.documento}{entry.serie && ` / ${entry.serie}`}</td><td>{entry.filial} / L{entry.filial}</td><td>{dateLabel(retidosDueDate(month))}</td><td>{monthLabel(month)}</td>
            <td><strong>{money(entry.amount)}</strong>{ignored && <small>Excluído do resumo e do PDF</small>}</td>
            <td>{entry.tributo === "ISS" ? <div className="retidos-iss-action">
              {ignored ? <><span className="toolbox-done"><Check size={15} /> ISS ignorado</span>{isOwner && <button type="button" className="toolbox-action" disabled={Boolean(busy)} onClick={() => void setIssIgnored(entry, false)}>Restaurar ISS</button>}</> : <>
                {done ? <span className="toolbox-done"><Check size={15} /> Concluído · {entry.issCity}</span> : !isOwner ? <span className="toolbox-wait">Pendente{entry.issCity ? ` · ${entry.issCity}` : ""}</span> : <><input className="clear-input" aria-label={`Cidade do ISS da NF ${entry.documento}, filial ${entry.filial}`} value={cities[entry.invoiceKey] ?? entry.issCity ?? ""} maxLength={100} placeholder="Cidade do ISS" disabled={Boolean(busy)} onChange={(event) => setCities((current) => ({ ...current, [entry.invoiceKey]: event.target.value }))} /><button type="button" className="toolbox-action" disabled={Boolean(busy) || !issGuide || !(cities[entry.invoiceKey] ?? entry.issCity ?? "").trim()} onClick={() => void completeTax("iss_complete", entry)}>Marcar concluído</button></>}
                {issGuide && <small>Guia: {issGuide.filename}</small>}
                {isOwner && <label className="toolbox-action inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {issGuide ? "Substituir guia ISS" : "Anexar guia ISS"}<input className="sr-only" type="file" accept=".pdf,application/pdf" aria-label={`Anexar guia ISS da NF ${entry.documento}`} disabled={Boolean(busy)} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void uploadIssGuide(entry, file); }} /></label>}
                {isOwner && <button type="button" className="toolbox-action" disabled={Boolean(busy)} onClick={() => void setIssIgnored(entry, true)}>ISS ignorado</button>}
              </>}
            </div> : done ? <span className="toolbox-done"><Check size={15} /> {entry.tributo === "INSS" ? "DCTF entregue" : "Guia conferida"}</span> : <span className="toolbox-wait">Pendente</span>}</td>
          </tr>;
        })}</tbody></table></div>{!entries.length && <p className="toolbox-muted mt-4">Nenhum tributo retido neste mês.</p>}
      </section>}
    </>}
  </div>;
}

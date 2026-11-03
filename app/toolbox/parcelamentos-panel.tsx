"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, ExternalLink, Plus, Upload } from "lucide-react";
import { monthLabel } from "@/lib/dashboard";
import { filialGuideTotal, financialRows, GUIDE_URLS, isAutomaticDebit, isClosedParcelamentoMonth, nextParcelamentoMonth, parcelamentoAttachmentFor, parcelamentoDocumentationComplete, parcelamentoTotal, scCombinedRows, type ParcelamentosData, type ParcelamentoRow } from "@/lib/parcelamentos-model";

type FormValues = {
  agency: string; branch: string; reference: string; installment: string; dueDate: string;
  principal: string; interest: string; fine: string; status: string; guideUrl: string;
};

const emptyForm: FormValues = { agency: "SEFAZ SC", branch: "", reference: "", installment: "", dueDate: "2026-10-30", principal: "", interest: "0,00", fine: "0,00", status: "EM DIA", guideUrl: GUIDE_URLS["SEFAZ SC"] };
const money = (cents: number) => `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const moneyInput = (cents: number) => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
function cents(value: string): number {
  const normalized = value.trim().includes(",") ? value.trim().replace(/\./g, "").replace(",", ".") : value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) throw new Error("Informe os valores em reais, por exemplo 1.234,56.");
  return Math.round(Number(normalized) * 100);
}

export function ParcelamentosPanel({ data, isOwner }: { data: ParcelamentosData; isOwner: boolean }) {
  const router = useRouter();
  const months = useMemo(() => [...new Set(data.rows.map((row) => row.month))].sort().reverse(), [data.rows]);
  const [month, setMonth] = useState(months[0] ?? "");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormValues>(emptyForm);
  const [editing, setEditing] = useState<{ row: ParcelamentoRow; dueDate: string; principal: string; interest: string; fine: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const rows = data.rows.filter((row) => row.month === month).sort((a, b) => a.branch.localeCompare(b.branch, "pt-BR") || a.reference.localeCompare(b.reference, "pt-BR"));
  const filialGroups = rows.filter((row) => !isAutomaticDebit(row) && financialRows(row, rows)[0]?.id === row.id).map((row) => {
    const items = financialRows(row, rows);
    return { row, items, officialTotal: filialGuideTotal(items, data.attachments, rows) };
  });
  const total = rows.reduce((sum, row) => sum + parcelamentoTotal(row), 0);
  const complete = rows.filter((row) => parcelamentoDocumentationComplete(row, data.attachments, rows, data.closedMonths)).length;
  const hasEstimates = rows.some((row) => row.source === "estimativa");
  const closed = isClosedParcelamentoMonth(month, data.closedMonths);
  const set = (field: keyof FormValues, value: string) => setForm((current) => ({ ...current, [field]: value }));

  async function addRow(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("create"); setNotice(null);
    try {
      const payload = { ...form, principal: cents(form.principal), interest: cents(form.interest), fine: cents(form.fine) };
      const response = await fetch("/api/toolbox/parcelamentos", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(payload) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível cadastrar o parcelamento.");
      setMonth(form.dueDate.slice(0, 7)); setForm(emptyForm); setShowForm(false);
      setNotice({ ok: true, text: "Parcelamento cadastrado. A parcela e o vencimento informados foram preservados." });
      router.refresh();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Não foi possível cadastrar o parcelamento." }); }
    finally { setBusy(""); }
  }

  async function upload(row: ParcelamentoRow, kind: "guide" | "finance", file: File | null) {
    if (!file) return;
    const group = scCombinedRows(row, rows);
    if (kind === "guide" && group.length === 2 && !/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setNotice({ ok: false, text: "Em SC, anexe o PDF único com as duas guias. Os valores serão lançados separadamente nas duas linhas." }); return;
    }
    let guideTotal = "";
    if (kind === "guide" && group.length === 1 && !/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      const informed = window.prompt(`Informe o valor TOTAL da guia de ${row.branch}, parcela ${row.installment} (ex.: 1.234,56):`);
      if (informed === null) return;
      try { cents(informed); guideTotal = informed.trim(); }
      catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Valor inválido." }); return; }
    }
    setBusy(`${row.id}|${kind}`); setNotice(null);
    try {
      const body = new FormData(); body.set("rowId", row.id); body.set("kind", kind); body.set("file", file);
      if (guideTotal) body.set("guideTotal", guideTotal);
      let response = await fetch("/api/toolbox/parcelamentos/attachment", { method: "POST", body, credentials: "same-origin" });
      let result = await response.json() as { ok?: boolean; error?: string; guideTotal?: number | null; guideTotalSource?: "pdf" | "informado" | null; filialTotal?: number | null };
      if (kind === "guide" && group.length === 1 && response.status === 422 && !guideTotal) {
        const informed = window.prompt(`${result.error ?? "Não foi possível ler o total."}\n\nConfira a guia e informe o valor TOTAL em reais (ex.: 1.234,56):`);
        if (informed === null) return;
        cents(informed);
        body.set("guideTotal", informed.trim());
        response = await fetch("/api/toolbox/parcelamentos/attachment", { method: "POST", body, credentials: "same-origin" });
        result = await response.json() as typeof result;
      }
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível anexar o arquivo.");
      setNotice({ ok: true, text: kind === "finance" ? `Lançamento financeiro único anexado para ${row.branch}. Total das guias da filial: ${money(result.filialTotal ?? 0)}.` : group.length === 2 ? `PDF com as duas guias de SC anexado. Cada linha recebeu seu valor e o total financeiro da filial é ${money(result.guideTotal ?? 0)}.` : `Guia anexada à parcela ${row.installment} de ${row.branch}. O total exibido foi atualizado para ${money(result.guideTotal ?? 0)} (${result.guideTotalSource === "pdf" ? "lido do PDF" : "informado por você"}).` });
      router.refresh();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Não foi possível anexar o arquivo." }); }
    finally { setBusy(""); }
  }

  async function confirmEstimate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setBusy("confirm"); setNotice(null);
    try {
      const payload = { id: editing.row.id, dueDate: editing.dueDate, principal: cents(editing.principal), interest: cents(editing.interest), fine: cents(editing.fine) };
      const response = await fetch("/api/toolbox/parcelamentos", { method: "PUT", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(payload) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível confirmar o valor.");
      setEditing(null);
      setNotice({ ok: true, text: "Valor e vencimento confirmados. Agora você pode anexar a guia e o print financeiro." });
      router.refresh();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Não foi possível confirmar o valor." }); }
    finally { setBusy(""); }
  }

  function startEditing(row: ParcelamentoRow) {
    setEditing({ row, dueDate: row.dueDate, principal: moneyInput(row.principal), interest: moneyInput(row.interest), fine: moneyInput(row.fine) });
    setShowForm(false); setNotice(null);
  }

  async function downloadReport() {
    if (!month) return;
    setBusy("pdf"); setNotice(null);
    try {
      const response = await fetch(`/api/toolbox/parcelamentos/report?month=${encodeURIComponent(month)}`, { credentials: "same-origin" });
      if (!response.ok) { const error = await response.json() as { error?: string }; throw new Error(error.error ?? "Não foi possível gerar o PDF."); }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = `Parcelamentos_${month.replace("-", "")}.pdf`; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNotice({ ok: true, text: "PDF consolidado gerado com o resumo e todos os anexos disponíveis deste mês." });
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Não foi possível gerar o PDF." }); }
    finally { setBusy(""); }
  }

  async function finalizeMonth() {
    if (!month || closed || complete !== rows.length || !rows.length) return;
    const nextMonth = nextParcelamentoMonth(month);
    if (!window.confirm(`Finalizar ${monthLabel(month)} e abrir ${monthLabel(nextMonth)} com parcelas previstas? Após finalizar, os documentos deste mês ficarão apenas para consulta.`)) return;
    setBusy("finalize"); setNotice(null);
    try {
      const response = await fetch("/api/toolbox/parcelamentos/finalize", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ month }) });
      const result = await response.json() as { ok?: boolean; error?: string; nextMonth?: string; forecastCount?: number };
      if (!response.ok || !result.ok || !result.nextMonth) throw new Error(result.error ?? "Não foi possível finalizar o mês.");
      setMonth(result.nextMonth); setEditing(null); setShowForm(false);
      setNotice({ ok: true, text: `${monthLabel(month)} finalizado. ${monthLabel(result.nextMonth)} aberto com ${result.forecastCount ?? 0} parcela${result.forecastCount === 1 ? "" : "s"} prevista${result.forecastCount === 1 ? "" : "s"}. Confira os valores com as próximas guias.` });
      router.refresh();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Não foi possível finalizar o mês." }); }
    finally { setBusy(""); }
  }

  return <div className="space-y-5">
    <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">TOOLBOX · PARCELAMENTOS</p><h3>Controle mensal de parcelas</h3><p className="toolbox-muted mt-2">Setembro está fechado e pago. Os meses seguintes abrem com previsões baseadas nos juros do histórico; principal e multa permanecem iguais. Ao anexar um PDF com texto selecionável, o site lê o total da guia e atualiza o valor da parcela. Se o PDF não tiver texto legível ou for uma imagem, você informa o total. Confira também o vencimento na guia. A RFB em débito automático dispensa guia e print financeiro.</p></div></div>
      {!data.storageAvailable && <p className="storage-warning mt-3" role="alert">O armazenamento está indisponível. Os dados da planilha aparecem somente para consulta; cadastros e anexos estão bloqueados.</p>}
      <div className="toolbox-period mt-4"><div><label className="filter-label" htmlFor="parcelamentos-month">Mês do vencimento</label><select id="parcelamentos-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setEditing(null); setNotice(null); }}>{months.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></div><div><strong>{rows.length} lançamentos · {hasEstimates ? "Total previsto" : "Total"} {money(total)}</strong><p className="toolbox-muted">{closed ? month === "2026-09" ? "Mês fechado e pago" : "Mês finalizado" : `${complete} de ${rows.length} sem anexos pendentes`}</p></div></div>
      {!closed && filialGroups.length > 0 && <div className="parcelamentos-filial-grid">{filialGroups.map(({ row, items, officialTotal }) => <div className="parcelamentos-filial-card" key={row.id}><p className="section-eyebrow">TOTAL PARA O FINANCEIRO · {row.branch}</p><strong>{officialTotal === null ? "Aguardando guias" : money(officialTotal)}</strong><small>{officialTotal === null ? `${items.filter((item) => parcelamentoAttachmentFor(data.attachments, item, rows, "guide") && item.guideTotal != null).length} de ${items.length} parcelas com guia anexada. O total oficial aparecerá quando todas estiverem lançadas.` : `${items.length} parcela${items.length === 1 ? "" : "s"} somada${items.length === 1 ? "" : "s"}; faça um único lançamento financeiro para a filial.`}</small></div>)}</div>}
      {closed && <p className="upload-success mt-4">{monthLabel(month)} está finalizado. Os lançamentos permanecem apenas para consulta.</p>}
      {hasEstimates && <p className="storage-warning mt-4">Valores sem guia anexada e vencimentos deste mês são estimativas históricas. Anexe a guia para atualizar o total de SC e PR; o valor da RFB em débito automático segue como previsto.</p>}
      <div className="toolbox-form mt-4">{isOwner && <button type="button" className="primary-button" disabled={!data.storageAvailable || Boolean(busy)} onClick={() => { if (!showForm && month) setForm({ ...emptyForm, dueDate: rows[0]?.dueDate ?? `${month}-01` }); setShowForm((value) => !value); }}><Plus size={16} /> Novo parcelamento</button>}{isOwner && !closed && <button type="button" className="primary-button" disabled={!data.storageAvailable || Boolean(busy) || !rows.length || complete !== rows.length} onClick={() => void finalizeMonth()}><Check size={16} /> {busy === "finalize" ? "Finalizando…" : "Finalizar mês e abrir próximo"}</button>}<button type="button" className="toolbox-action inline-flex items-center gap-2" disabled={!rows.length || !data.storageAvailable || Boolean(busy)} onClick={() => void downloadReport()}><Download size={15} /> {busy === "pdf" ? "Gerando PDF…" : "Baixar PDF consolidado"}</button></div>
      {isOwner && !closed && rows.length > 0 && complete !== rows.length && <p className="toolbox-muted mt-2">Para finalizar, anexe as guias e o lançamento financeiro das {rows.length - complete} parcelas pendentes. A RFB em débito automático já conta como concluída.</p>}
      <p className="toolbox-muted mt-3">Em SC, as duas linhas do mesmo parcelamento usam um PDF com as duas guias. Em Curitiba, cada guia é anexada separadamente. Em ambas, há um único lançamento financeiro pelo total oficial da filial, exibido acima após todas as guias. O PDF consolidado inclui cada anexo apenas uma vez.</p>
    </section>
    {notice && <p className={notice.ok ? "upload-success" : "upload-error"} role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
    {isOwner && editing && <section className="surface-card"><p className="section-eyebrow">CONFERÊNCIA COM A GUIA OFICIAL</p><h3>{editing.row.agency} · {editing.row.branch} · Parcela {editing.row.installment}</h3><p className="toolbox-muted mt-2">A previsão está preenchida. Se a guia tiver outro valor ou vencimento, corrija abaixo; se estiver igual, apenas confirme. O PDF usará os valores confirmados.</p><form className="parcelamentos-form mt-4" onSubmit={(event) => void confirmEstimate(event)}>
      <label>Vencimento<input className="clear-input" type="date" required value={editing.dueDate} onChange={(event) => setEditing((current) => current && { ...current, dueDate: event.target.value })} /></label>
      <label>Valor da parcela (R$)<input className="clear-input" required inputMode="decimal" value={editing.principal} onChange={(event) => setEditing((current) => current && { ...current, principal: event.target.value })} /></label>
      <label>Juros (R$)<input className="clear-input" required inputMode="decimal" value={editing.interest} onChange={(event) => setEditing((current) => current && { ...current, interest: event.target.value })} /></label>
      <label>Multa (R$)<input className="clear-input" required inputMode="decimal" value={editing.fine} onChange={(event) => setEditing((current) => current && { ...current, fine: event.target.value })} /></label>
      <div className="parcelamentos-wide flex gap-3"><button className="primary-button" disabled={Boolean(busy)} type="submit">{busy === "confirm" ? "Salvando…" : "Confirmar valores"}</button><button className="toolbox-action" type="button" onClick={() => setEditing(null)}>Cancelar</button></div>
    </form></section>}
    {isOwner && showForm && <section className="surface-card"><p className="section-eyebrow">CADASTRO</p><h3>Novo parcelamento ou nova parcela</h3><form className="parcelamentos-form mt-4" onSubmit={(event) => void addRow(event)}>
      <label>Órgão<select className="clear-input" value={form.agency} onChange={(event) => { const agency = event.target.value; setForm((current) => ({ ...current, agency, guideUrl: GUIDE_URLS[agency] ?? "" })); }}><option>SEFAZ SC</option><option>SEFAZ PR</option><option>SEFAZ RS</option><option>SEFAZ SP</option><option>RFB</option><option>OUTRO</option></select></label>
      <label>Filial<input className="clear-input" required maxLength={100} value={form.branch} onChange={(event) => set("branch", event.target.value)} placeholder="LIDER JOINVILLE" /></label>
      <label>Referência<input className="clear-input" required maxLength={100} value={form.reference} onChange={(event) => set("reference", event.target.value)} placeholder="Número do parcelamento" /></label>
      <label>Parcela<input className="clear-input" required value={form.installment} onChange={(event) => set("installment", event.target.value)} placeholder="11/60" pattern="[0-9]{1,3}/[0-9]{1,3}" /></label>
      <label>Vencimento<input className="clear-input" type="date" required value={form.dueDate} onChange={(event) => set("dueDate", event.target.value)} /></label>
      <label>Valor da parcela (R$)<input className="clear-input" required inputMode="decimal" value={form.principal} onChange={(event) => set("principal", event.target.value)} placeholder="0,00" /></label>
      <label>Juros (R$)<input className="clear-input" required inputMode="decimal" value={form.interest} onChange={(event) => set("interest", event.target.value)} placeholder="0,00" /></label>
      <label>Multa (R$)<input className="clear-input" required inputMode="decimal" value={form.fine} onChange={(event) => set("fine", event.target.value)} placeholder="0,00" /></label>
      <label>Status<select className="clear-input" value={form.status} onChange={(event) => set("status", event.target.value)}><option>EM DIA</option><option>PENDENTE</option><option>DEB AUTOMÁTICO</option><option>PAGO</option></select></label>
      <label className="parcelamentos-wide">Link para gerar a guia<input className="clear-input" type="url" value={form.guideUrl} onChange={(event) => set("guideUrl", event.target.value)} placeholder="https://..." /><small>SC, PR e RFB são preenchidos com os portais oficiais. Para outros órgãos, informe o link correto.</small></label>
      <div className="parcelamentos-wide flex gap-3"><button className="primary-button" disabled={Boolean(busy)} type="submit">{busy === "create" ? "Salvando…" : "Salvar parcelamento"}</button><button className="toolbox-action" type="button" onClick={() => setShowForm(false)}>Cancelar</button></div>
    </form></section>}
    <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">PARCELAS DO MÊS</p><h3>Guias e financeiro</h3></div></div>
      <div className="admin-table-scroll mt-4"><table className="parcelamentos-table"><thead><tr><th>Órgão / filial</th><th>Referência</th><th>Parcela / vencimento</th><th>Valor</th><th>Status</th><th>Gerar guia</th><th>Guia anexada</th><th>LANÇAMENTO FINANCEIRO</th></tr></thead><tbody>{rows.map((row) => {
        const group = scCombinedRows(row, rows);
        const combined = group.length === 2;
        const firstInGroup = group[0].id === row.id;
        const financeGroup = financialRows(row, rows);
        const firstFinance = financeGroup[0]?.id === row.id;
        const filialTotal = filialGuideTotal(financeGroup, data.attachments, rows);
        const guide = parcelamentoAttachmentFor(data.attachments, row, rows, "guide");
        const finance = parcelamentoAttachmentFor(data.attachments, row, rows, "finance");
        const automatic = isAutomaticDebit(row);
        const estimated = row.source === "estimativa";
        const canAttachGuide = isOwner && !closed && !automatic && firstInGroup;
        const canAttachFinance = isOwner && !closed && !automatic && firstFinance && filialTotal !== null;
        const sourceLabel = row.guideTotal != null ? row.guideTotalSource === "pdf" ? "Total lido da guia PDF" : "Total informado da guia" : { planilha: "Planilha original", estimativa: "Estimativa histórica", ajustado: "Valor confirmado", cadastro: "Cadastrado no site" }[row.source];
        return <tr key={row.id} className={!automatic && (closed || (guide && finance)) ? "parcelamentos-complete" : undefined}>
          <td><strong>{row.agency}</strong><small>{row.branch}</small></td>
          <td>{row.reference}<small>{sourceLabel}</small></td>
          <td><strong>{row.installment}</strong><small>{estimated ? "Vencimento previsto: " : ""}{date(row.dueDate)}</small></td>
          <td><strong>{estimated ? "Previsto: " : row.guideTotal != null ? "Total da guia: " : ""}{money(parcelamentoTotal(row))}</strong><small>{row.guideTotal != null ? "Componentes cadastrados, não lidos da guia: " : ""}Parcela {money(row.principal)} · Juros {money(row.interest)} · Multa {money(row.fine)}</small>{firstFinance && filialTotal !== null && <small>Lançamento financeiro único da filial: {money(filialTotal)}</small>}{isOwner && !closed && !automatic && row.guideTotal == null && (estimated || row.source === "ajustado") && <button className="toolbox-action mt-2" type="button" onClick={() => startEditing(row)}>{estimated ? "Confirmar valores" : "Corrigir valores"}</button>}</td>
          <td>{closed ? month === "2026-09" ? "PAGO · FECHADO" : "FINALIZADO" : row.status}</td>
          <td>{closed ? <span className="toolbox-done">Mês fechado</span> : automatic ? <span className="toolbox-done">Débito automático</span> : row.guideUrl ? <a className="toolbox-action inline-flex items-center gap-1" href={row.guideUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Abrir portal</a> : <span className="toolbox-wait">Link não informado</span>}</td>
          <td>{closed || automatic ? <span className="toolbox-done">Dispensada</span> : <>{guide ? <span className="toolbox-done"><Check size={14} /> {guide.filename}</span> : <span className="toolbox-wait">Pendente</span>}{combined && !firstInGroup && <small>PDF compartilhado com a linha acima</small>}{canAttachGuide && <label className="toolbox-action mt-2 inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {combined ? guide ? "Substituir PDF das 2 guias" : "Anexar PDF das 2 guias" : guide ? "Substituir guia" : "Anexar guia"}<input className="sr-only" type="file" accept={combined ? ".pdf,application/pdf" : ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"} disabled={Boolean(busy) || !data.storageAvailable} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void upload(row, "guide", file); }} /></label>}</>}</td>
          <td>{closed || automatic ? <span className="toolbox-done">Dispensado</span> : <>{finance ? <span className="toolbox-done"><Check size={14} /> {finance.filename}</span> : <span className="toolbox-wait">{filialTotal === null ? "Anexe todas as guias da filial" : "Pendente"}</span>}{financeGroup.length > 1 && !firstFinance && <small>Um lançamento financeiro compartilhado pela filial</small>}{canAttachFinance && <label className="toolbox-action mt-2 inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {finance ? "Substituir print único" : "Anexar print do total"}<input className="sr-only" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" disabled={Boolean(busy) || !data.storageAvailable} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void upload(row, "finance", file); }} /></label>}</>}</td>
        </tr>;
      })}</tbody></table>{!rows.length && <p className="toolbox-muted p-4">Não há parcelamentos neste mês.</p>}</div>
    </section>
  </div>;
}

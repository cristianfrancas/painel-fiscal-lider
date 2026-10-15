"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, ExternalLink, Plus, Upload } from "lucide-react";
import { monthLabel } from "@/lib/dashboard";
import { attachmentFor, GUIDE_URLS, parcelamentoTotal, type ParcelamentosData, type ParcelamentoRow } from "@/lib/parcelamentos-model";

type FormValues = {
  agency: string; branch: string; reference: string; installment: string; dueDate: string;
  principal: string; interest: string; fine: string; status: string; guideUrl: string;
};

const emptyForm: FormValues = { agency: "SEFAZ SC", branch: "", reference: "", installment: "", dueDate: "", principal: "", interest: "0,00", fine: "0,00", status: "EM DIA", guideUrl: GUIDE_URLS["SEFAZ SC"] };
const money = (cents: number) => `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const rows = data.rows.filter((row) => row.month === month).sort((a, b) => a.branch.localeCompare(b.branch, "pt-BR") || a.reference.localeCompare(b.reference, "pt-BR"));
  const total = rows.reduce((sum, row) => sum + parcelamentoTotal(row), 0);
  const complete = rows.filter((row) => attachmentFor(data.attachments, row.id, "guide") && attachmentFor(data.attachments, row.id, "finance")).length;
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
    setBusy(`${row.id}|${kind}`); setNotice(null);
    try {
      const body = new FormData(); body.set("rowId", row.id); body.set("kind", kind); body.set("file", file);
      const response = await fetch("/api/toolbox/parcelamentos/attachment", { method: "POST", body, credentials: "same-origin" });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível anexar o arquivo.");
      setNotice({ ok: true, text: `${kind === "guide" ? "Guia" : "Print financeiro"} anexado à parcela ${row.installment} de ${row.branch}.` });
      router.refresh();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Não foi possível anexar o arquivo." }); }
    finally { setBusy(""); }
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

  return <div className="space-y-5">
    <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">TOOLBOX · PARCELAMENTOS</p><h3>Controle mensal de parcelas</h3><p className="toolbox-muted mt-2">Os cinco lançamentos da planilha foram mantidos como setembro/2026. As duas linhas de Joinville, embora tenham a mesma referência, permanecem separadas. Valores futuros não são calculados automaticamente: cadastre cada nova parcela com seu valor atualizado.</p></div></div>
      {!data.storageAvailable && <p className="storage-warning mt-3" role="alert">O armazenamento está indisponível. Os dados da planilha aparecem somente para consulta; cadastros e anexos estão bloqueados.</p>}
      <div className="toolbox-period mt-4"><div><label className="filter-label" htmlFor="parcelamentos-month">Mês do vencimento</label><select id="parcelamentos-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setNotice(null); }}>{months.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></div><div><strong>{rows.length} lançamentos · {money(total)}</strong><p className="toolbox-muted">{complete} de {rows.length} com guia e print financeiro</p></div></div>
      <div className="toolbox-form mt-4">{isOwner && <button type="button" className="primary-button" disabled={!data.storageAvailable || Boolean(busy)} onClick={() => setShowForm((value) => !value)}><Plus size={16} /> Novo parcelamento</button>}<button type="button" className="toolbox-action inline-flex items-center gap-2" disabled={!rows.length || !data.storageAvailable || Boolean(busy)} onClick={() => void downloadReport()}><Download size={15} /> {busy === "pdf" ? "Gerando PDF…" : "Baixar PDF consolidado"}</button></div>
      <p className="toolbox-muted mt-3">O PDF reúne todos os lançamentos do mês, seguidos das guias e prints já anexados. Se faltar algum anexo, ele será identificado como pendente no resumo.</p>
    </section>
    {notice && <p className={notice.ok ? "upload-success" : "upload-error"} role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
    {isOwner && showForm && <section className="surface-card"><p className="section-eyebrow">CADASTRO</p><h3>Novo parcelamento ou nova parcela</h3><form className="parcelamentos-form mt-4" onSubmit={(event) => void addRow(event)}>
      <label>Órgão<select className="clear-input" value={form.agency} onChange={(event) => { const agency = event.target.value; setForm((current) => ({ ...current, agency, guideUrl: GUIDE_URLS[agency] ?? "" })); }}><option>SEFAZ SC</option><option>SEFAZ PR</option><option>SEFAZ RS</option><option>SEFAZ SP</option><option>RFB</option><option>OUTRO</option></select></label>
      <label>Filial<input className="clear-input" required maxLength={100} value={form.branch} onChange={(event) => set("branch", event.target.value)} placeholder="LAR JOINVILLE" /></label>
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
        const guide = attachmentFor(data.attachments, row.id, "guide");
        const finance = attachmentFor(data.attachments, row.id, "finance");
        return <tr key={row.id} className={guide && finance ? "parcelamentos-complete" : undefined}><td><strong>{row.agency}</strong><small>{row.branch}</small></td><td>{row.reference}<small>{row.source === "planilha" ? "Planilha original" : "Cadastrado no site"}</small></td><td><strong>{row.installment}</strong><small>{date(row.dueDate)}</small></td><td><strong>{money(parcelamentoTotal(row))}</strong><small>Parcela {money(row.principal)} · Juros {money(row.interest)} · Multa {money(row.fine)}</small></td><td>{row.status}</td><td>{row.guideUrl ? <a className="toolbox-action inline-flex items-center gap-1" href={row.guideUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Abrir portal</a> : <span className="toolbox-wait">Link não informado</span>}</td><td>{guide ? <span className="toolbox-done"><Check size={14} /> {guide.filename}</span> : <span className="toolbox-wait">Pendente</span>}{isOwner && <label className="toolbox-action mt-2 inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {guide ? "Substituir guia" : "Anexar guia"}<input className="sr-only" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" disabled={Boolean(busy) || !data.storageAvailable} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void upload(row, "guide", file); }} /></label>}</td><td>{finance ? <span className="toolbox-done"><Check size={14} /> {finance.filename}</span> : <span className="toolbox-wait">Pendente</span>}{isOwner && <label className="toolbox-action mt-2 inline-flex cursor-pointer items-center gap-1"><Upload size={14} /> {finance ? "Substituir print" : "Anexar print"}<input className="sr-only" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" disabled={Boolean(busy) || !data.storageAvailable} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; void upload(row, "finance", file); }} /></label>}</td></tr>;
      })}</tbody></table>{!rows.length && <p className="toolbox-muted p-4">Não há parcelamentos neste mês.</p>}</div>
    </section>
  </div>;
}

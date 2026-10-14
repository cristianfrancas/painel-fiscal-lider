"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Upload } from "lucide-react";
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
  const period = data.periods.find((item) => item.month === month);
  const entries = useMemo(() => data.entries.filter((item) => item.month === month), [data.entries, month]);
  const invoices = useMemo(() => invoiceRows(entries), [entries]);
  const finalized = Boolean(period?.finalizedAt || justFinalized === month);
  const totals = useMemo(() => ({
    ISS: entries.filter((item) => item.tributo === "ISS").reduce((sum, item) => sum + item.amount, 0),
    CSRF: entries.filter((item) => item.tributo === "CSRF").reduce((sum, item) => sum + item.amount, 0),
    IRRF: entries.filter((item) => item.tributo === "IRRF").reduce((sum, item) => sum + item.amount, 0),
    INSS: entries.filter((item) => item.tributo === "INSS").reduce((sum, item) => sum + item.amount, 0),
  }), [entries]);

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

  return <div className="space-y-5">
    {!data.storageAvailable && <p className="storage-warning" role="alert">Retidos Federais está indisponível. Tente novamente mais tarde.</p>}
    {data.storageAvailable && <>
      <section className="surface-card">
        <div className="surface-heading"><div><p className="section-eyebrow">RETIDOS FEDERAIS</p><h3>{view === "resumo" && finalized ? "Resumo da apuração" : "Apuração pelo SD1"}</h3><p className="toolbox-muted mt-2">Competência identificada pela DT Digitação. IRRF 1708, CSRF 5952 (PIS + Cofins + CSLL), ISS 0000 e INSS 1162.</p></div></div>
        <div className="toolbox-period mt-4"><div><label className="filter-label" htmlFor="retidos-month">Mês de apuração</label><select id="retidos-month" className="clear-input" value={month} onChange={(event) => { setMonth(event.target.value); setView("apuracao"); setFeedback(null); }}>{!data.periods.length && <option value="">Nenhum mês importado</option>}{data.periods.map((item) => <option key={item.month} value={item.month}>{monthLabel(item.month)}</option>)}</select></div>{period && <div><strong>{period.invoiceCount} notas com retenção</strong><p className="toolbox-muted">{period.filename} · {period.sourceRows.toLocaleString("pt-BR")} linhas do SD1</p></div>}</div>
        {period && <div className="flex flex-wrap gap-2 mt-4"><button type="button" className="toolbox-action" onClick={() => setView("apuracao")} aria-current={view === "apuracao" ? "page" : undefined}>Apuração</button>{finalized && <button type="button" className="toolbox-action" onClick={() => setView("resumo")} aria-current={view === "resumo" ? "page" : undefined}>Resumo</button>}</div>}
      </section>

      {isOwner && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">IMPORTAÇÃO MENSAL</p><h3>Enviar SD1</h3><p className="toolbox-muted mt-2">Envie um CSV com um único mês de DT Digitação. Reenviar o mesmo mês substitui apenas uma apuração ainda não finalizada.</p></div></div><div className="toolbox-form mt-4"><div><label className="filter-label" htmlFor="retidos-file">Arquivo SD1 (.csv)</label><input id="retidos-file" type="file" accept=".csv,text/csv" disabled={Boolean(busy)} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></div><button type="button" className="primary-button" disabled={!file || Boolean(busy)} onClick={() => void importSd1()}><Upload size={16} /> {busy === "import" ? "Importando…" : "Importar SD1"}</button></div></section>}
      {feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}

      {!period && <section className="surface-card"><h3>Nenhum SD1 importado</h3><p className="toolbox-muted mt-2">Envie o CSV mensal para listar somente as notas com retenção.</p></section>}
      {period && view === "apuracao" && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">NOTAS COM RETENÇÃO · {monthLabel(month).toUpperCase()}</p><h3>Conferência antes de finalizar</h3><p className="toolbox-muted mt-2">Valores somados por nota e tributo, sem misturar os itens da mesma NF.</p></div>{isOwner && !finalized && <button type="button" className="primary-button" disabled={Boolean(busy)} onClick={() => void finalize()}>{busy === "finalize" ? "Finalizando…" : "Finalizar apuração"}</button>}{finalized && <span className="toolbox-done"><Check size={16} /> Finalizada</span>}</div><div className="admin-table-scroll mt-5"><table className="retidos-table"><thead><tr><th>Filial</th><th>Nota fiscal / série</th><th>Emissão</th><th>Digitação</th><th>Fornecedor / loja</th><th>ISS</th><th>IRRF</th><th>CSRF</th><th>INSS</th><th>Total retido</th></tr></thead><tbody>{invoices.map((row) => <tr key={row.key}><td>{row.filial}</td><td><strong>{row.documento}</strong>{row.serie && ` / ${row.serie}`}</td><td>{dateLabel(row.dataEmissao)}</td><td>{dateLabel(row.dataDigitacao)}</td><td>{row.fornecedor} / {row.loja}</td><td>{money(row.iss)}</td><td>{money(row.irrf)}</td><td>{money(row.csrf)}</td><td>{money(row.inss)}</td><td><strong>{money(row.iss + row.irrf + row.csrf + row.inss)}</strong></td></tr>)}</tbody><tfoot><tr><th colSpan={5}>Total do mês</th><th>{money(totals.ISS)}</th><th>{money(totals.IRRF)}</th><th>{money(totals.CSRF)}</th><th>{money(totals.INSS)}</th><th>{money(totals.ISS + totals.IRRF + totals.CSRF + totals.INSS)}</th></tr></tfoot></table></div>{!invoices.length && <p className="toolbox-muted mt-4">O SD1 não tem retenções neste mês.</p>}</section>}

      {period && view === "resumo" && finalized && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">RESUMO · {monthLabel(month).toUpperCase()}</p><h3>Tributos a recolher</h3><p className="toolbox-muted mt-2">Vencimento exibido conforme a regra informada: dia 20 do mês seguinte. Confira eventuais ajustes legais e, para ISS, o prazo do município antes do recolhimento.</p></div></div><div className="retidos-totals mt-5"><div><small>ISS · 0000</small><strong>{money(totals.ISS)}</strong></div><div><small>CSRF · 5952</small><strong>{money(totals.CSRF)}</strong></div><div><small>IRRF · 1708</small><strong>{money(totals.IRRF)}</strong></div><div><small>INSS · 1162</small><strong>{money(totals.INSS)}</strong></div><div><small>Total</small><strong>{money(totals.ISS + totals.CSRF + totals.IRRF + totals.INSS)}</strong></div></div><div className="admin-table-scroll mt-5"><table className="retidos-table retidos-summary"><thead><tr><th>Código</th><th>Tributo</th><th>Empresa da NF</th><th>Nota fiscal</th><th>Filial / centro de custo</th><th>Vencimento</th><th>Apuração</th><th>Valor</th></tr></thead><tbody>{[...entries].sort((a, b) => taxOrder[a.tributo] - taxOrder[b.tributo] || a.filial.localeCompare(b.filial) || a.documento.localeCompare(b.documento)).map((entry) => <tr key={`${entry.invoiceKey}|${entry.tributo}`}><td>{entry.codigo}</td><td><strong>{entry.tributo}</strong></td><td>{isOwner ? <input className="clear-input" aria-label={`Empresa da NF ${entry.documento}, filial ${entry.filial}`} value={names[entry.invoiceKey] ?? entry.companyName} maxLength={180} disabled={busy === entry.invoiceKey} placeholder="Informar empresa" onChange={(event) => setNames((current) => ({ ...current, [entry.invoiceKey]: event.target.value }))} onBlur={() => void saveCompany(entry)} /> : entry.companyName || "—"}</td><td>{entry.documento}{entry.serie && ` / ${entry.serie}`}</td><td>{entry.filial} / L{entry.filial}</td><td>{dateLabel(retidosDueDate(month))}</td><td>{monthLabel(month)}</td><td><strong>{money(entry.amount)}</strong></td></tr>)}</tbody></table></div>{!entries.length && <p className="toolbox-muted mt-4">Nenhum tributo retido neste mês.</p>}</section>}
    </>}
  </div>;
}

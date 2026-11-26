"use client";

import { useState } from "react";

type Branch = { code: string; displayName: string; uf: string };
type Sf1 = { invoice: string; series: string; supplierName?: string; supplierTaxId?: string; accessKey: string; issueDate: string; entryDate?: string; totalValue: number; classified: boolean };
type Row = { invoice: { id: string; accessKey: string; supplierName: string | null; invoiceNumber: string | null; issueDate: string | null; amountCents: number | null; hasFullXml: number }; status: string; sf1: Sf1 | null; detail: string };
type Result = { branch: string; from: string; to: string; checkedAt: string; xmlCount: number; sf1Count: number; rows: Row[]; sf1WithoutXml: Sf1[] };

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const labels: Record<string, string> = {
  conferida: "Conferida", pre_nota: "Pré-nota", sem_itens: "Sem itens", valor_divergente: "Valor divergente",
  fornecedor_divergente: "Fornecedor divergente", sf1_duplicada: "Duplicada na SF1", chave_pendente: "Chave a conferir",
  nao_localizada: "Não localizada na SF1", cancelada: "Cancelada",
};
const isoToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; };
const displayDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const normalized = /^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}` : value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? `${normalized.slice(8, 10)}/${normalized.slice(5, 7)}/${normalized.slice(0, 4)}` : value;
};

export function XmlSf1Comparison({ branches }: { branches: Branch[] }) {
  const today = isoToday();
  const [branch, setBranch] = useState("0101");
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [result, setResult] = useState<Result | null>(null);
  const [status, setStatus] = useState("");
  const [visible, setVisible] = useState(100);
  const [visibleSf1, setVisibleSf1] = useState(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function compare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setResult(null); setStatus(""); setVisible(100); setVisibleSf1(50);
    try {
      const response = await fetch("/api/xml-recebidos/compare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branch, from, to }), cache: "no-store" });
      const payload = await response.json() as Result & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível comparar as notas.");
      setResult(payload);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha na comparação."); }
    finally { setBusy(false); }
  }

  const filtered = result?.rows.filter((row) => !status || row.status === status) ?? [];
  const counts = result ? Object.entries(labels).map(([key, label]) => ({ key, label, count: result.rows.filter((row) => row.status === key).length })).filter((item) => item.count > 0) : [];
  return <section className="compare-card" style={{ marginTop: 18 }}>
    <h2>Conferência XML × Protheus (SF1)</h2>
    <p>Compare as NF-e recebidas pela SEFAZ com as entradas da filial no Protheus. A correspondência é pela chave de acesso; número, série e fornecedor servem apenas para sugerir uma conferência. Nenhum lançamento é alterado.</p>
    <p><strong>Verde:</strong> entrada conferida na SF1. <strong>Vermelho:</strong> entrada não localizada. <strong>Amarelo:</strong> registro encontrado que precisa de conferência. Notas canceladas ficam sem destaque.</p>
    <form onSubmit={(event) => void compare(event)} className="compare-form">
      <label>Filial<select value={branch} onChange={(event) => setBranch(event.target.value)}>{branches.map((item) => <option key={item.code} value={item.code}>{item.code} · {item.displayName}/{item.uf}</option>)}</select></label>
      <label>Emissão desde<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required /></label>
      <label>Emissão até<input type="date" value={to} onChange={(event) => setTo(event.target.value)} required /></label>
      <button type="submit" disabled={busy || !branches.length}>{busy ? "Comparando..." : "Comparar com a SF1"}</button>
    </form>
    {error && <p role="alert" className="compare-error">{error}</p>}
    {result && <>
      <p className="compare-meta">Consulta feita em {new Date(result.checkedAt).toLocaleString("pt-BR")} · {result.xmlCount} NF-e recebidas · {result.sf1Count} registros ativos na SF1</p>
      <div className="compare-counts">{counts.map((item) => <button type="button" key={item.key} onClick={() => { setStatus(status === item.key ? "" : item.key); setVisible(100); }} aria-pressed={status === item.key}><strong>{item.count}</strong><span>{item.label}</span></button>)}</div>
      {status && <button type="button" className="compare-clear" onClick={() => setStatus("")}>Mostrar todas as situações</button>}
      <div className="compare-scroll"><table><thead><tr><th>NF-e / chave</th><th>Fornecedor</th><th>Emissão</th><th>Valor NF-e</th><th>Valor SF1</th><th>Entrada SF1</th><th>Situação</th><th>DANFE</th></tr></thead><tbody>
        {filtered.slice(0, visible).map((row) => <tr key={row.invoice.id} className={row.status === "conferida" ? "compare-ok" : row.status === "nao_localizada" ? "compare-missing" : row.status === "cancelada" ? "" : "compare-review"}><td>{row.invoice.invoiceNumber ?? "—"}<small>{row.invoice.accessKey}</small></td><td>{row.invoice.supplierName ?? row.sf1?.supplierName ?? "—"}</td><td>{displayDate(row.invoice.issueDate)}</td><td>{row.invoice.amountCents === null ? "—" : brl.format(row.invoice.amountCents / 100)}</td><td>{row.sf1 ? brl.format(row.sf1.totalValue) : "—"}</td><td>{displayDate(row.sf1?.entryDate)}</td><td><strong>{labels[row.status] ?? row.status}</strong><small>{row.detail}</small></td><td>{row.invoice.hasFullXml ? <a className="compare-danfe" href={`/api/xml-recebidos/danfe?id=${encodeURIComponent(row.invoice.id)}`} target="_blank" rel="noopener noreferrer" aria-label={`Visualizar DANFE da NF-e ${row.invoice.invoiceNumber ?? row.invoice.accessKey}`}>Ver DANFE</a> : <span title="A SEFAZ ainda não disponibilizou o XML completo">Aguardando XML</span>}</td></tr>)}
        {!filtered.length && <tr><td colSpan={8}>Nenhuma NF-e nessa situação e período.</td></tr>}
      </tbody></table></div>
      {filtered.length > visible && <button type="button" className="compare-more" onClick={() => setVisible(visible + 100)}>Mostrar mais {Math.min(100, filtered.length - visible)} notas</button>}
      <details className="compare-reverse"><summary>Registros da SF1 sem XML nesta base ({result.sf1WithoutXml.length})</summary>
        <p>Esta lista não indica erro por si só: o XML pode ainda não ter sido distribuído pela SEFAZ ou estar fora do histórico coletado. Mostra somente notas com chave de NF-e na SF1.</p>
        <div className="compare-scroll"><table><thead><tr><th>NF / série</th><th>Fornecedor</th><th>Chave</th><th>Emissão</th><th>Entrada</th><th>Valor SF1</th></tr></thead><tbody>{result.sf1WithoutXml.slice(0, visibleSf1).map((row, index) => <tr key={`${row.accessKey}:${index}`}><td>{row.invoice} / {row.series}</td><td>{row.supplierName ?? "—"}</td><td>{row.accessKey}</td><td>{displayDate(row.issueDate)}</td><td>{displayDate(row.entryDate)}</td><td>{brl.format(row.totalValue)}</td></tr>)}{!result.sf1WithoutXml.length && <tr><td colSpan={6}>Nenhum registro nessa condição.</td></tr>}</tbody></table></div>
        {result.sf1WithoutXml.length > visibleSf1 && <button type="button" className="compare-more" onClick={() => setVisibleSf1(visibleSf1 + 50)}>Mostrar mais 50 registros</button>}
      </details>
    </>}
    <style jsx>{`.compare-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px}.compare-card h2{font-size:20px;font-weight:750}.compare-card p{margin:10px 0;color:var(--muted-foreground);line-height:1.5}.compare-form{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin-top:16px}.compare-form label{display:flex;flex-direction:column;gap:5px;min-width:180px;font-size:14px;font-weight:650}.compare-form input,.compare-form select{padding:9px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground)}.compare-form button,.compare-more{background:#276b4b;color:white;border:0;border-radius:8px;padding:10px 14px;font-weight:700;cursor:pointer}.compare-form button:disabled{opacity:.55;cursor:default}.compare-error{padding:12px;background:#fee2e2;color:#7f1d1d!important;border-radius:8px}.compare-meta{font-weight:650}.compare-counts{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.compare-counts button{display:flex;gap:6px;align-items:center;border:1px solid var(--border);border-radius:8px;padding:8px 10px;background:var(--background);color:var(--foreground);cursor:pointer}.compare-counts button[aria-pressed=true]{border-color:#276b4b;box-shadow:0 0 0 2px #276b4b}.compare-clear{background:none;border:0;color:#276b4b;text-decoration:underline;cursor:pointer;margin-bottom:8px}.compare-scroll{overflow-x:auto;margin-top:12px}.compare-scroll table{width:100%;min-width:980px;border-collapse:collapse;font-size:13px}.compare-scroll th,.compare-scroll td{border-bottom:1px solid var(--border);padding:10px;text-align:left;vertical-align:top}.compare-scroll th{font-weight:800}.compare-scroll tr.compare-ok{background:#15803d24}.compare-scroll tr.compare-missing{background:#dc262624}.compare-scroll tr.compare-review{background:#ca8a0424}.compare-scroll small{display:block;margin-top:4px;overflow-wrap:anywhere;color:var(--muted-foreground)}.compare-danfe{display:inline-block;white-space:nowrap;padding:6px 9px;border:1px solid #276b4b;border-radius:6px;color:#276b4b;font-weight:700}.compare-more{margin-top:12px}.compare-reverse{margin-top:20px;border-top:1px solid var(--border);padding-top:15px}.compare-reverse summary{cursor:pointer;font-weight:750}`}</style>
  </section>;
}

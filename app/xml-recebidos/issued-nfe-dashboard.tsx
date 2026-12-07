"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";

type Row = { branch: string; invoice: string; series: string; issueDate: string; accessKey: string;
  customerName: string; totalValue: number };
type Payload = { records: Row[]; branch: string; branches: { code: string; name: string; uf: string }[];
  totalPages: number; totalItems: number; page: number; month: string; error?: string };

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 ? `${digits.slice(6, 8)}/${digits.slice(4, 6)}/${digits.slice(0, 4)}` : value || "—";
};
const currentMonth = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const get = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}`;
};

export function IssuedNfeDashboard() {
  const [branch, setBranch] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [number, setNumber] = useState("");
  const [applied, setApplied] = useState({ branch: "", month: currentMonth(), number: "" });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ ...applied, page: String(page) });
      const response = await fetch(`/api/xml-recebidos/emitidas?${params}`, { cache: "no-store" });
      const payload = await response.json() as Payload;
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível consultar a SF2.");
      setData(payload); setBranch((current) => current || payload.branch);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha na consulta."); }
    finally { setBusy(false); }
  }, [applied, page]);
  useEffect(() => { void load(); }, [load]);

  function query() { setPage(1); setApplied({ branch, month, number: number.trim() }); }
  const fileUrl = (row: Row, kind: "download" | "danfe") => {
    const params = new URLSearchParams({ branch: row.branch, invoice: row.invoice, series: row.series });
    return `/api/xml-recebidos/emitidas/${kind}?${params}`;
  };

  return <main className="issued-page">
    <nav className="page-back-nav" aria-label="Navegação"><a href="/" className="admin-link">Voltar ao início</a></nav>
    <div className="issued-hero"><div><p className="section-eyebrow">PROTHEUS · SF2 E TSS</p><h1>NF-e emitidas</h1>
      <p>Notas da filial registradas na SF2. O XML autorizado é consultado no TSS quando você abre o arquivo.</p></div>
      <button type="button" className="issued-button" disabled={busy} onClick={() => void load()}><RefreshCw size={17} /> Atualizar</button></div>
    <section className="issued-card"><form onSubmit={(event) => { event.preventDefault(); query(); }}>
      <div className="issued-filters"><label>Filial<select value={branch} onChange={(event) => setBranch(event.target.value)}>
        {(data?.branches.length ? data.branches : [{ code: "", name: "Carregando filiais", uf: "" }]).map((item) => <option key={item.code} value={item.code}>{item.code ? `${item.code} · ${item.name}/${item.uf}` : item.name}</option>)}</select></label>
        <label>Mês de emissão<input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
        <label>Número da NF-e<input inputMode="numeric" placeholder="Todas no mês" value={number} onChange={(event) => setNumber(event.target.value)} /></label>
        <button type="submit" className="issued-button" disabled={busy}>Pesquisar</button></div>
    </form>
    <p className="issued-note">A lista mostra apenas NF-e ativas com chave válida e CNPJ emitente da filial. Consulte outra filial pelo filtro. O XML não altera a escrituração nem a conciliação da SFT.</p>
    {error && <p role="alert" className="issued-error">{error}</p>}
    <div className="issued-heading"><h2>Documentos emitidos</h2><span>{data ? `${data.records.length} nesta página · ${data.totalItems} registro(s) na SF2` : ""}</span></div>
    <div className="issued-scroll"><table><thead><tr><th>NF / Série</th><th>Cliente</th><th>Emissão</th><th>Valor</th><th>Chave</th><th>Arquivos</th></tr></thead><tbody>
      {data?.records.map((row) => <tr key={`${row.branch}:${row.invoice}:${row.series}:${row.accessKey}`}>
        <td><strong>{row.invoice}</strong><small>Série {row.series}</small></td><td>{row.customerName || "—"}</td>
        <td>{date(row.issueDate)}</td><td className="issued-money">{money(row.totalValue)}</td><td className="issued-key" title={row.accessKey}>{row.accessKey}</td>
        <td><div className="issued-actions"><a href={fileUrl(row, "download")}><Download size={15} /> XML</a>
          <a href={fileUrl(row, "danfe")} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /> DANFE</a></div></td></tr>)}
      {!data?.records.length && <tr><td colSpan={6} className="issued-empty">{busy ? "Consultando a SF2…" : "Nenhuma NF-e ativa com chave nesta página."}</td></tr>}
    </tbody></table></div>
    <div className="issued-pages"><button type="button" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>Página {page} de {Math.max(1, data?.totalPages ?? 1)}</span>
      <button type="button" disabled={busy || !data || page >= data.totalPages || Boolean(applied.number)} onClick={() => setPage(page + 1)}>Próxima</button></div>
    </section>
    <style jsx>{`.issued-page{max-width:1440px;margin:0 auto;padding:20px 22px 60px;color:var(--foreground)}.issued-hero{display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;margin:18px 0 22px}.issued-hero h1{font-size:clamp(28px,3vw,38px);font-weight:800;line-height:1.15}.issued-hero p:last-child{color:var(--muted-foreground);font-size:16px;margin-top:8px}.issued-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px}.issued-filters{display:grid;grid-template-columns:repeat(3,minmax(170px,1fr)) auto;gap:12px;align-items:end}.issued-filters label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:700}.issued-filters input,.issued-filters select{width:100%;min-height:42px;padding:9px;border:1px solid var(--border);border-radius:8px;background:var(--background);color:var(--foreground)}.issued-button{display:inline-flex;gap:8px;align-items:center;justify-content:center;min-height:42px;padding:9px 15px;background:#276b4b;color:#fff;border:0;border-radius:8px;font-weight:750;cursor:pointer}.issued-button:disabled{opacity:.55}.issued-note{margin:16px 0;color:var(--muted-foreground);font-size:14px;line-height:1.5}.issued-error{padding:12px;border-radius:8px;background:#fee2e2;color:#842020}.issued-heading{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin:24px 0 10px}.issued-heading h2{font-size:20px;font-weight:750}.issued-heading span{font-size:14px;color:var(--muted-foreground)}.issued-scroll{overflow-x:auto}.issued-scroll table{min-width:940px;width:100%;border-collapse:collapse;font-size:14px}.issued-scroll th,.issued-scroll td{text-align:left;padding:12px;border-bottom:1px solid var(--border);vertical-align:top}.issued-scroll th{background:var(--background);font-weight:800}.issued-scroll td small{display:block;color:var(--muted-foreground)}.issued-money{font-variant-numeric:tabular-nums;white-space:nowrap}.issued-key{font-family:monospace;overflow-wrap:anywhere;max-width:280px}.issued-actions{display:flex;gap:10px;flex-wrap:wrap}.issued-actions a{display:inline-flex;align-items:center;gap:4px;color:#26764f;font-weight:750}.issued-empty{text-align:center!important;padding:28px!important}.issued-pages{display:flex;justify-content:flex-end;align-items:center;gap:12px;margin-top:16px;font-size:14px}.issued-pages button{padding:8px 12px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground)}.issued-pages button:disabled{opacity:.45}@media(max-width:800px){.issued-filters{grid-template-columns:repeat(2,minmax(160px,1fr))}}@media(max-width:480px){.issued-filters{grid-template-columns:1fr}.issued-card{padding:15px}}`}</style>
  </main>;
}

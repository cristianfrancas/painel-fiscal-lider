"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Counter = { modality1: number; modality2: number; value1: number; value2: number };
type Report = {
  branches: { code: string; name: string }[]; sellers: string[]; months: string[]; totals: Counter;
  byMonth: (Counter & { month: string; loadedBranches: number })[];
  byBranch: (Counter & { branch: string; name: string })[];
  bySeller: (Counter & { seller: string })[];
  rates: { rate: string; invoices: number; share: number }[]; withoutRate: number;
  coverage: { loaded: number; expected: number; lastUpdatedAt: string | null };
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const percentage = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const monthLabel = (month: string) => `${month.slice(4, 6)}/${month.slice(0, 4)}`;
const color1 = "#208764";
const color2 = "#d39a2e";

export function CrmModalities({ isOwner, crmBranches }: { isOwner: boolean; crmBranches: string[] }) {
  const currentParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const currentMonth = `${currentParts.find((part) => part.type === "year")?.value}${currentParts.find((part) => part.type === "month")?.value}`;
  const [from, setFrom] = useState("202611");
  const [to, setTo] = useState(currentMonth < "202611" ? "202611" : currentMonth);
  const [branch, setBranch] = useState("");
  const [seller, setSeller] = useState("");
  const [syncMonth, setSyncMonth] = useState(to);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState("");

  const months = useMemo(() => {
    const values: string[] = [];
    for (let year = 2026, month = 11; year * 100 + month <= Number(currentMonth);) {
      values.push(`${year}${String(month).padStart(2, "0")}`);
      month += 1; if (month > 12) { month = 1; year += 1; }
    }
    return values;
  }, [currentMonth]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ de: from, ate: to });
      if (branch) params.set("filial", branch);
      if (seller) params.set("vendedor", seller);
      const response = await fetch(`/api/crm/modalidades?${params}`, { cache: "no-store", signal });
      const data = await response.json() as Report & { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar Modalidades.");
      if (!signal?.aborted) setReport(data);
    } catch (issue) {
      if ((issue as Error).name !== "AbortError") setError((issue as Error).message);
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [from, to, branch, seller]);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);

  async function updateFromApis() {
    if (!isOwner || updating || !report) return;
    const branches = branch ? [branch] : report.branches.map((item) => item.code);
    setUpdating(true); setError(""); setProgress("");
    const failures: string[] = [];
    for (const [index, code] of branches.entries()) {
      setProgress(`Consultando ${monthLabel(syncMonth)} · filial ${code} (${index + 1}/${branches.length})`);
      try {
        const response = await fetch("/api/crm/modalidades/sync", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ month: syncMonth, branch: code }) });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || "Falha na consulta.");
      } catch (issue) { failures.push(`${code}: ${(issue as Error).message}`); }
    }
    setProgress(failures.length ? `Concluído com ${failures.length} filial(is) pendente(s).` : `Atualização de ${monthLabel(syncMonth)} concluída.`);
    setUpdating(false);
    await refresh();
    if (failures.length) setError(failures.join(" · "));
  }

  const totalNotes = (report?.totals.modality1 ?? 0) + (report?.totals.modality2 ?? 0);
  const modeShare = totalNotes ? (report?.totals.modality1 ?? 0) / totalNotes : 0;
  const pie = report ? [{ name: "Modalidade 1 · série 2", value: report.totals.modality1, fill: color1 },
    { name: "Modalidade 2 · série R", value: report.totals.modality2, fill: color2 }] : [];
  const rateRows = report?.rates.map((item) => ({ ...item, label: item.rate })) ?? [];

  return <div className="crm-modalities">
    <section className="surface-card crm-modalities-intro"><div><p className="section-eyebrow">DESDE 01/11/2026 · SF2 + SFT</p><h3>Modalidades de vendas</h3><p className="toolbox-muted mt-2">Modalidade 1: notas ativas da série 2. Modalidade 2: notas ativas da série R. Notas canceladas e registros excluídos não entram nas contagens.</p></div>
      {report?.coverage.lastUpdatedAt && <span className="surface-note">Última consulta: {new Date(report.coverage.lastUpdatedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>}</section>
    <section className="surface-card"><div className="surface-heading"><h3>Filtros</h3><span className="surface-note">Emissão das notas</span></div><div className="crm-filters">
      <label className="filter-label">De<select value={from} onChange={(event) => { setFrom(event.target.value); if (event.target.value > to) setTo(event.target.value); }}>{months.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Até<select value={to} onChange={(event) => { setTo(event.target.value); if (event.target.value < from) setFrom(event.target.value); }}>{months.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Filial<select value={branch} onChange={(event) => { setBranch(event.target.value); setSeller(""); }}><option value="">{crmBranches.length ? "Minhas filiais" : "Todas as filiais"}</option>{report?.branches.map((item) => <option value={item.code} key={item.code}>{item.code} · {item.name}</option>)}</select></label>
      <label className="filter-label">Vendedor<select value={seller} onChange={(event) => setSeller(event.target.value)}><option value="">Todos os vendedores</option>{report?.sellers.map((name) => <option value={name} key={name}>{name}</option>)}</select></label>
    </div></section>
    {isOwner && <section className="surface-card crm-modalities-update"><div><p className="section-eyebrow">ATUALIZAR PELAS APIS</p><h3>Consultar notas e alíquotas</h3><p className="toolbox-muted mt-2">Escolha o mês. A atualização consulta as filiais selecionadas na SF2, SFT e no cadastro de vendedores; pode levar alguns minutos. O CRM importado por planilha permanece independente.</p></div><div className="crm-modalities-update-controls"><label className="filter-label">Mês<select value={syncMonth} onChange={(event) => setSyncMonth(event.target.value)} disabled={updating}>{months.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}</select></label><button className="primary-button" type="button" disabled={updating || !report} onClick={() => void updateFromApis()}>{updating ? "Consultando…" : "Atualizar Modalidades"}</button></div>{progress && <p className="surface-note" role="status">{progress}</p>}</section>}
    {error && <p className="upload-error" role="alert">{error}</p>}
    {loading && !report && <section className="surface-card"><p>Carregando Modalidades…</p></section>}
    {report && <>
      {report.coverage.loaded < report.coverage.expected && <p className="storage-warning" role="status">Base parcial: {integer.format(report.coverage.loaded)} de {integer.format(report.coverage.expected)} combinações de mês e filial consultadas. {isOwner ? "Use Atualizar Modalidades para completar a base." : "A atualização será feita pelo administrador."}</p>}
      {report.coverage.loaded === 0 ? <section className="surface-card"><h3>Nenhuma filial consultada neste período</h3><p className="toolbox-muted mt-2">{isOwner ? "Escolha o mês acima e clique em Atualizar Modalidades para buscar os dados reais das APIs." : "Aguarde a atualização do administrador."}</p></section> : <>
      <div className="crm-metrics crm-modalities-metrics">
        <div className="metric-card"><p className="metric-label">Notas de venda</p><p className="metric-value">{integer.format(totalNotes)}</p></div>
        <div className="metric-card"><p className="metric-label">Modalidade 1 · série 2</p><p className="metric-value">{integer.format(report.totals.modality1)}</p><p className="surface-note">{percentage.format(modeShare)} das notas · {money.format(report.totals.value1)}</p></div>
        <div className="metric-card"><p className="metric-label">Modalidade 2 · série R</p><p className="metric-value">{integer.format(report.totals.modality2)}</p><p className="surface-note">{percentage.format(totalNotes ? 1 - modeShare : 0)} das notas · {money.format(report.totals.value2)}</p></div>
      </div>
      <div className="crm-chart-grid"><section className="surface-card"><div className="surface-heading"><h3>Evolução por modalidade</h3><span className="surface-note">Quantidade de notas</span></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={report.byMonth} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 4" vertical={false} /><XAxis dataKey="month" tickFormatter={monthLabel} fontSize={12} /><YAxis allowDecimals={false} fontSize={12} /><Tooltip formatter={(value, name) => [integer.format(Number(value ?? 0)), name === "modality1" ? "Modalidade 1" : "Modalidade 2"]} labelFormatter={(label) => monthLabel(String(label))} /><Legend formatter={(name) => name === "modality1" ? "Modalidade 1 · série 2" : "Modalidade 2 · série R"} /><Bar dataKey="modality1" stackId="total" fill={color1} radius={[0, 0, 0, 0]} /><Bar dataKey="modality2" stackId="total" fill={color2} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></section>
        <section className="surface-card"><div className="surface-heading"><h3>Participação</h3><span className="surface-note">Notas por série</span></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={pie} dataKey="value" nameKey="name" innerRadius={65} outerRadius={100} paddingAngle={totalNotes ? 3 : 0}>{pie.map((item) => <Cell key={item.name} fill={item.fill} />)}</Pie><Tooltip formatter={(value) => integer.format(Number(value ?? 0))} /><Legend /></PieChart></ResponsiveContainer></div></section></div>
      <div className="crm-chart-grid"><section className="surface-card"><div className="surface-heading"><h3>Alíquotas de ICMS · modalidade 1</h3><span className="surface-note">Notas com cada alíquota</span></div>{rateRows.length ? <div className="crm-modalities-rates"><div className="crm-chart" style={{ height: Math.max(240, rateRows.length * 45) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={rateRows} layout="vertical" margin={{ top: 8, right: 30, left: 8, bottom: 8 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 4" horizontal={false} /><XAxis type="number" allowDecimals={false} fontSize={12} /><YAxis dataKey="label" type="category" width={62} fontSize={13} /><Tooltip formatter={(value) => integer.format(Number(value ?? 0))} /><Bar dataKey="invoices" name="Notas" fill={color1} radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer></div><div className="crm-modalities-rate-list">{rateRows.map((item) => <div key={item.rate}><strong>{item.rate}</strong><span>{integer.format(item.invoices)} NF · {percentage.format(item.share)}</span></div>)}</div></div> : <p className="toolbox-muted mt-3">Nenhuma alíquota disponível para os filtros.</p>}{report.withoutRate > 0 && <p className="surface-note mt-3">{integer.format(report.withoutRate)} nota(s) da série 2 sem alíquota identificada na SFT.</p>}<p className="surface-note mt-3">Uma nota com itens em alíquotas diferentes aparece em cada faixa; por isso a soma das faixas pode superar o total de notas.</p></section>
        <section className="surface-card"><div className="surface-heading"><h3>Filiais</h3><span className="surface-note">Quantidade por modalidade</span></div><div className="crm-modalities-list">{report.byBranch.map((item) => <div key={item.branch}><strong>{item.branch} · {item.name}</strong><span><b style={{ color: color1 }}>{integer.format(item.modality1)} série 2</b><b style={{ color: color2 }}>{integer.format(item.modality2)} série R</b></span></div>)}{!report.byBranch.length && <p className="toolbox-muted">Nenhuma filial consultada neste período.</p>}</div></section></div>
      <section className="surface-card"><div className="surface-heading"><h3>Vendedores</h3><span className="surface-note">Notas emitidas nas filiais filtradas</span></div><div className="crm-table-scroll"><table className="toolbox-table crm-table"><thead><tr><th>Vendedor</th><th>Modalidade 1</th><th>Modalidade 2</th><th>Total</th><th>Participação série 2</th></tr></thead><tbody>{report.bySeller.map((item) => <tr key={item.seller}><td>{item.seller}</td><td className="crm-numeric">{integer.format(item.modality1)}</td><td className="crm-numeric">{integer.format(item.modality2)}</td><td className="crm-numeric">{integer.format(item.modality1 + item.modality2)}</td><td className="crm-numeric">{percentage.format(item.modality1 + item.modality2 ? item.modality1 / (item.modality1 + item.modality2) : 0)}</td></tr>)}</tbody></table></div>{!report.bySeller.length && <p className="toolbox-muted mt-3">Nenhuma venda encontrada para os filtros.</p>}</section>
      </>}
      {loading && <p className="surface-note">Atualizando resultados…</p>}
    </>}
  </div>;
}

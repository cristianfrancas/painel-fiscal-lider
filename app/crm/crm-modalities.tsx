"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Counter = { modality1: number; modality2: number; value1: number; value2: number };
type DocumentRow = { branch: string; invoice: string; series: "2" | "R"; issueDate: string;
  customerCode: string; customerStore: string; customerName: string; sellerName: string;
  value: number; cfops: string[]; rates: { rate: string; value: number }[]; accessKey: string };
type Report = {
  branches: { code: string; name: string }[]; sellers: string[]; availableRates: string[]; months: string[]; totals: Counter;
  byMonth: (Counter & { month: string; loadedBranches: number })[];
  byBranch: (Counter & { branch: string; name: string })[];
  bySeller: (Counter & { seller: string })[];
  rates: { rate: string; invoices: number; value: number; share: number }[]; withoutRate: number;
  icms: { value: number | null; complete: boolean };
  futureDelivery: { billingValue: number; remittanceValue: number; complete: boolean };
  coverage: { loaded: number; expected: number; lastUpdatedAt: string | null };
  documents: { page: number; pageSize: number; total: number; rows: DocumentRow[] };
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const percentage = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const icmsPercentage = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 4, maximumFractionDigits: 4 });
const monthLabel = (month: string) => `${month.slice(4, 6)}/${month.slice(0, 4)}`;
const dateLabel = (value: string) => { const digits = value.replace(/\D/g, ""); return digits.length >= 8 ? `${digits.slice(6, 8)}/${digits.slice(4, 6)}/${digits.slice(0, 4)}` : value; };
const color1 = "#208764";
const color2 = "#d39a2e";

export function CrmModalities({ isOwner, crmBranches }: { isOwner: boolean; crmBranches: string[] }) {
  const currentParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const currentMonth = `${currentParts.find((part) => part.type === "year")?.value}${currentParts.find((part) => part.type === "month")?.value}`;
  const [from, setFrom] = useState("202611");
  const [to, setTo] = useState(currentMonth < "202611" ? "202611" : currentMonth);
  const [branch, setBranch] = useState("");
  const [seller, setSeller] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [modality, setModality] = useState("");
  const [rate, setRate] = useState("");
  const [page, setPage] = useState(1);
  const [chartMetric, setChartMetric] = useState<"quantity" | "value">("value");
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
      if (dateFrom) params.set("dataDe", dateFrom);
      if (dateTo) params.set("dataAte", dateTo);
      if (modality) params.set("modalidade", modality);
      if (rate) params.set("aliquota", rate);
      params.set("pagina", String(page));
      const response = await fetch(`/api/crm/modalidades?${params}`, { cache: "no-store", signal });
      const data = await response.json() as Report & { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar NFE e NFS-E.");
      if (!signal?.aborted) setReport(data);
    } catch (issue) {
      if ((issue as Error).name !== "AbortError") setError((issue as Error).message);
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [from, to, branch, seller, dateFrom, dateTo, modality, rate, page]);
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
  const totalValue = (report?.totals.value1 ?? 0) + (report?.totals.value2 ?? 0);
  const valueShare = totalValue ? (report?.totals.value1 ?? 0) / totalValue : 0;
  const nfeValue = report?.totals.value1 ?? 0;
  const icmsValue = report?.icms?.complete ? report.icms.value ?? 0 : null;
  const icmsShare = nfeValue > 0 && icmsValue !== null ? icmsValue / nfeValue : 0;
  const futureBillingValue = report?.futureDelivery.billingValue ?? 0;
  const futureRemittanceValue = report?.futureDelivery.remittanceValue ?? 0;
  const futureShare = futureBillingValue > 0 ? futureRemittanceValue / futureBillingValue : 0;
  const chartShare = chartMetric === "value" ? valueShare : modeShare;
  const pie = report ? [{ name: "NFE", value: chartMetric === "value" ? report.totals.value1 : report.totals.modality1, fill: color1 },
    { name: "NFS-E", value: chartMetric === "value" ? report.totals.value2 : report.totals.modality2, fill: color2 }] : [];
  const rateRows = report?.rates.map((item) => ({ ...item, label: item.rate })) ?? [];
  const chartFormat = (value: number) => chartMetric === "value" ? money.format(value) : integer.format(value);
  const pageCount = report ? Math.max(1, Math.ceil(report.documents.total / report.documents.pageSize)) : 1;
  const maxFilterDate = `${to.slice(0, 4)}-${to.slice(4, 6)}-${String(new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(4, 6)), 0)).getUTCDate()).padStart(2, "0")}`;

  return <div className="crm-modalities">
    <section className="surface-card crm-modalities-intro"><div><p className="section-eyebrow">DESDE 01/11/2026 · SF2 + SFT + VENDAS</p><h3>NFE e NFS-E</h3><p className="toolbox-muted mt-2">NFE e NFS-E reúnem as notas de venda ativas. Na entrega futura, o faturamento da venda entra uma vez; a remessa é usada na leitura fiscal do ICMS. O gráfico de alíquotas considera as notas de venda e remessas da SFT. Notas canceladas e registros excluídos não entram.</p><p className="surface-note mt-2">O faturamento segue a emissão da nota de venda. O gráfico de alíquotas segue a emissão das notas fiscais, inclusive remessas, e pode ter total diferente do faturamento. O Dashboard Executivo usa o mês comercial do REP001; por isso ainda podem existir diferenças entre os painéis.</p></div>
      {report?.coverage.lastUpdatedAt && <span className="surface-note">Última consulta: {new Date(report.coverage.lastUpdatedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>}</section>
    <section className="surface-card"><div className="surface-heading"><h3>Filtros</h3><span className="surface-note">Emissão das notas</span></div><div className="crm-filters">
      <label className="filter-label">Mês inicial<select value={from} onChange={(event) => { setFrom(event.target.value); if (event.target.value > to) setTo(event.target.value); setDateFrom(""); setDateTo(""); setPage(1); }}>{months.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Mês final<select value={to} onChange={(event) => { setTo(event.target.value); if (event.target.value < from) setFrom(event.target.value); setDateFrom(""); setDateTo(""); setPage(1); }}>{months.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}</select></label>
      <label className="filter-label">Data inicial<input type="date" min={`${from.slice(0, 4)}-${from.slice(4, 6)}-01`} max={maxFilterDate} value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} /></label>
      <label className="filter-label">Data final<input type="date" min={`${from.slice(0, 4)}-${from.slice(4, 6)}-01`} max={maxFilterDate} value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} /></label>
      <label className="filter-label">Filial<select value={branch} onChange={(event) => { setBranch(event.target.value); setSeller(""); setPage(1); }}><option value="">{crmBranches.length ? "Minhas filiais" : "Todas as filiais"}</option>{report?.branches.map((item) => <option value={item.code} key={item.code}>{item.code} · {item.name}</option>)}</select></label>
      <label className="filter-label">Vendedor<select value={seller} onChange={(event) => { setSeller(event.target.value); setPage(1); }}><option value="">Todos os vendedores</option>{report?.sellers.map((name) => <option value={name} key={name}>{name}</option>)}</select></label>
      <label className="filter-label">Tipo de nota<select value={modality} onChange={(event) => { setModality(event.target.value); if (event.target.value === "2") setRate(""); setPage(1); }}><option value="">Todas</option><option value="1">NFE</option><option value="2">NFS-E</option></select></label>
      <label className="filter-label">Alíquota ICMS<select value={rate} disabled={modality === "2"} onChange={(event) => { setRate(event.target.value); if (event.target.value) setModality("1"); setPage(1); }}><option value="">Todas as alíquotas</option>{report?.availableRates.map((value) => <option value={value} key={value}>{value === "sem" ? "Sem alíquota identificada" : value}</option>)}</select></label>
    </div></section>
    {error && <p className="upload-error" role="alert">{error}</p>}
    {loading && !report && <section className="surface-card"><p>Carregando NFE e NFS-E…</p></section>}
    {report && <>
      {report.coverage.loaded < report.coverage.expected && <p className="storage-warning" role="status">Base parcial: {integer.format(report.coverage.loaded)} de {integer.format(report.coverage.expected)} combinações de mês e filial consultadas. {isOwner ? "A rotina diária tentará completar o mês atual; use Atualizar NFE e NFS-E se quiser consultar agora ou carregar um mês anterior." : "A atualização do mês atual será feita automaticamente."}</p>}
      {report.coverage.loaded === 0 ? <section className="surface-card"><h3>Nenhuma filial consultada neste período</h3><p className="toolbox-muted mt-2">{isOwner ? "Escolha o mês na atualização ao final da página e clique em Atualizar NFE e NFS-E para buscar os dados reais das APIs." : "Aguarde a atualização do administrador."}</p></section> : <>
      <div className="crm-metrics crm-modalities-metrics">
        <div className="metric-card"><p className="metric-label">Notas de venda</p><p className="metric-value">{integer.format(totalNotes)}</p><p className="crm-modalities-metric-amount">{money.format(totalValue)}</p></div>
        <div className="metric-card"><p className="metric-label">NFE</p><p className="metric-value">{integer.format(report.totals.modality1)}</p><div className="crm-modalities-metric-detail"><strong>{percentage.format(modeShare)} <small>das notas</small></strong><span>{money.format(report.totals.value1)}</span><small className="crm-modalities-value-share">{percentage.format(valueShare)} do faturamento</small></div></div>
        <div className="metric-card"><p className="metric-label">NFS-E</p><p className="metric-value">{integer.format(report.totals.modality2)}</p><div className="crm-modalities-metric-detail"><strong>{percentage.format(totalNotes ? 1 - modeShare : 0)} <small>das notas</small></strong><span>{money.format(report.totals.value2)}</span><small className="crm-modalities-value-share">{percentage.format(totalValue ? 1 - valueShare : 0)} do faturamento</small></div></div>
      </div>
      <section className="surface-card"><div className="surface-heading"><h3>Gráficos</h3><label className="filter-label">Mostrar<select value={chartMetric} onChange={(event) => setChartMetric(event.target.value as "quantity" | "value")}><option value="quantity">Quantidade de notas</option><option value="value">Valor das vendas (R$)</option></select></label></div></section>
      <div className="crm-chart-grid"><section className="surface-card"><div className="surface-heading"><h3>Evolução por tipo de nota</h3><span className="surface-note">{chartMetric === "value" ? "Valor das vendas" : "Quantidade de notas"}</span></div><div className="crm-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={report.byMonth} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 4" vertical={false} /><XAxis dataKey="month" tickFormatter={monthLabel} fontSize={13} /><YAxis allowDecimals={false} fontSize={13} tickFormatter={(value) => chartMetric === "value" ? `${integer.format(Number(value) / 1000)} mil` : integer.format(Number(value))} /><Tooltip formatter={(value, name) => [chartFormat(Number(value ?? 0)), String(name).endsWith("1") ? "NFE" : "NFS-E"]} labelFormatter={(label) => monthLabel(String(label))} /><Legend formatter={(name) => String(name).endsWith("1") ? "NFE" : "NFS-E"} /><Bar dataKey={chartMetric === "value" ? "value1" : "modality1"} stackId="total" fill={color1} /><Bar dataKey={chartMetric === "value" ? "value2" : "modality2"} stackId="total" fill={color2} /></BarChart></ResponsiveContainer></div><div className="crm-modalities-chart-breakdown">{report.byMonth.map((item) => { const monthTotal = item.value1 + item.value2; return <div key={item.month} className="crm-modalities-chart-period"><strong>{monthLabel(item.month)}</strong><span><i style={{ background: color1 }} />NFE: <b>{money.format(item.value1)}</b> · {percentage.format(monthTotal ? item.value1 / monthTotal : 0)}</span><span><i style={{ background: color2 }} />NFS-E: <b>{money.format(item.value2)}</b> · {percentage.format(monthTotal ? item.value2 / monthTotal : 0)}</span></div>; })}</div></section>
        <section className="surface-card"><div className="surface-heading"><h3>Participação</h3><span className="surface-note">{chartMetric === "value" ? "Valor por tipo" : "Notas por tipo"}</span></div><div className="crm-modalities-share-labels" aria-label={`Participação: NFE ${percentage.format(chartShare)}, NFS-E ${percentage.format(chartMetric === "value" ? (totalValue ? 1 - chartShare : 0) : (totalNotes ? 1 - chartShare : 0))}`}><div><i style={{ background: color1 }} /><span>NFE</span><strong>{percentage.format(chartShare)}</strong></div><div><i style={{ background: color2 }} /><span>NFS-E</span><strong>{percentage.format(chartMetric === "value" ? (totalValue ? 1 - chartShare : 0) : (totalNotes ? 1 - chartShare : 0))}</strong></div></div><div className="crm-chart crm-modalities-pie"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={pie} dataKey="value" nameKey="name" innerRadius={65} outerRadius={100} paddingAngle={totalNotes ? 3 : 0}>{pie.map((item) => <Cell key={item.name} fill={item.fill} />)}</Pie><Tooltip formatter={(value) => chartFormat(Number(value ?? 0))} /></PieChart></ResponsiveContainer></div><div className="crm-modalities-share-breakdown"><div><span><i style={{ background: color1 }} />NFE</span><strong>{money.format(report.totals.value1)}</strong><small>{integer.format(report.totals.modality1)} NF · {percentage.format(modeShare)} das notas</small></div><div><span><i style={{ background: color2 }} />NFS-E</span><strong>{money.format(report.totals.value2)}</strong><small>{integer.format(report.totals.modality2)} NF · {percentage.format(totalNotes ? 1 - modeShare : 0)} das notas</small></div></div></section></div>
      <section className="surface-card crm-modalities-icms">
        <div className="surface-heading"><div><h3>ICMS sobre o valor das NFE</h3><p className="surface-note mt-2">ICMS das NFE na SFT, inclusive remessas do período.</p></div>{icmsValue !== null && nfeValue > 0 && <strong className="crm-modalities-icms-percent">{icmsPercentage.format(icmsShare)} do valor das NFE</strong>}</div>
        {icmsValue === null ? <p className="storage-warning" role="status">O valor de ICMS estará disponível após atualizar as filiais e meses selecionados com os dados da SFT.</p> : nfeValue <= 0 ? <p className="storage-warning" role="status">Nenhuma NFE com valor encontrada nos filtros para calcular a proporção de ICMS.</p> : <div className="crm-modalities-icms-ratio">
          <div className="crm-modalities-icms-ratio-values"><div><span>Valor das NFE · 100%</span><strong>{money.format(nfeValue)}</strong></div><div><span>ICMS nas NFE</span><strong>{money.format(icmsValue)}</strong></div></div>
          <div className="crm-modalities-icms-track" role="img" aria-label={"ICMS de " + money.format(icmsValue) + " corresponde a " + icmsPercentage.format(icmsShare) + " do valor das NFE de " + money.format(nfeValue)}><span style={{ width: Math.min(100, Math.max(0, icmsShare * 100)) + "%" }} /></div>
          <div className="crm-modalities-icms-legend"><span><i />ICMS nas NFE: {icmsPercentage.format(icmsShare)}</span><span>Base de comparação: valor das NFE</span></div>
        </div>}
      </section>
      <section className="surface-card crm-modalities-icms">
        <div className="surface-heading"><div><h3>Remessas sobre as vendas futuras</h3><p className="surface-note mt-2">Faturamento pelos CFOPs 5922/6922 e remessas pelos CFOPs 5116/5117/6116/6117, emitidos no período filtrado.</p></div>{report.futureDelivery.complete && futureBillingValue > 0 && <strong className="crm-modalities-icms-percent">{icmsPercentage.format(futureShare)} do faturado</strong>}</div>
        {!report.futureDelivery.complete ? <p className="storage-warning" role="status">Atualize NFE e NFS-E para carregar os valores de venda futura e remessas das filiais selecionadas.</p> : futureBillingValue <= 0 ? <p className="storage-warning" role="status">Nenhuma venda futura faturada encontrada nos filtros.</p> : <div className="crm-modalities-icms-ratio">
          <div className="crm-modalities-icms-ratio-values"><div><span>Venda futura faturada · 100%</span><strong>{money.format(futureBillingValue)}</strong></div><div><span>Remessas emitidas</span><strong>{money.format(futureRemittanceValue)}</strong></div></div>
          <div className="crm-modalities-icms-track" role="img" aria-label={"Remessas de " + money.format(futureRemittanceValue) + " correspondem a " + icmsPercentage.format(futureShare) + " das vendas futuras faturadas de " + money.format(futureBillingValue)}><span style={{ width: Math.min(100, Math.max(0, futureShare * 100)) + "%" }} /></div>
          <div className="crm-modalities-icms-legend"><span><i />Remessas sobre venda futura: {icmsPercentage.format(futureShare)}</span><span>Base de comparação: venda futura faturada</span></div>
        </div>}
      </section>
      <section className="surface-card"><div className="surface-heading"><h3>Alíquotas de ICMS · NFE</h3><span className="surface-note">{chartMetric === "value" ? "Valor fiscal da SFT (inclusive remessas)" : "NF com cada alíquota (inclusive remessas)"}</span></div>{rateRows.length ? <div className="crm-modalities-rates"><div className="crm-chart" style={{ height: Math.max(240, rateRows.length * 45) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={rateRows} layout="vertical" margin={{ top: 8, right: 30, left: 8, bottom: 8 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 4" horizontal={false} /><XAxis type="number" allowDecimals={false} fontSize={13} tickFormatter={(value) => chartMetric === "value" ? `${integer.format(Number(value) / 1000)} mil` : integer.format(Number(value))} /><YAxis dataKey="label" type="category" width={62} fontSize={13} /><Tooltip formatter={(value) => chartFormat(Number(value ?? 0))} /><Bar dataKey={chartMetric === "value" ? "value" : "invoices"} name={chartMetric === "value" ? "Valor contábil" : "Notas"} fill={color1} radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer></div><div className="crm-modalities-rate-list">{rateRows.map((item) => <div key={item.rate}><strong>{item.rate}</strong><span>{integer.format(item.invoices)} NF · {percentage.format(item.share)} · {money.format(item.value)}</span></div>)}</div></div> : <p className="toolbox-muted mt-3">Nenhuma alíquota disponível para os filtros.</p>}{report.withoutRate > 0 && <p className="surface-note mt-3">{integer.format(report.withoutRate)} nota(s) NFE sem alíquota identificada na SFT.</p>}<p className="surface-note mt-3">A faixa de 0% inclui o faturamento antecipado sem ICMS; as demais mostram as alíquotas fiscais das vendas e remessas. Uma nota com itens em alíquotas diferentes aparece em cada faixa; a soma das faixas pode diferir do faturamento.</p></section>
      <section className="surface-card"><div className="surface-heading"><h3>Filiais</h3><span className="surface-note">Participação no faturamento de cada filial</span></div>
        <div className="crm-table-scroll crm-modalities-branches-scroll"><table className="toolbox-table crm-table crm-modalities-branches"><thead><tr><th scope="col">Filial</th><th scope="col">NFE</th><th scope="col">NFS-E</th><th scope="col">Total</th></tr></thead><tbody>{report.byBranch.map((item) => { const branchTotal = item.value1 + item.value2; return <tr key={item.branch}><th scope="row">{item.branch} · {item.name}</th><td className="crm-modalities-branch-nfe"><small className="crm-modalities-branch-type">NFE</small><strong>{money.format(item.value1)}</strong><span>{integer.format(item.modality1)} notas · {percentage.format(branchTotal ? item.value1 / branchTotal : 0)} do total</span></td><td className="crm-modalities-branch-nfse"><small className="crm-modalities-branch-type">NFS-E</small><strong>{money.format(item.value2)}</strong><span>{integer.format(item.modality2)} notas · {percentage.format(branchTotal ? item.value2 / branchTotal : 0)} do total</span></td><td><small className="crm-modalities-branch-type">Total</small><strong>{money.format(branchTotal)}</strong></td></tr>; })}{!report.byBranch.length && <tr><td colSpan={4}>Nenhuma filial consultada neste período.</td></tr>}</tbody></table></div>
      </section>
      <section className="surface-card"><div className="surface-heading"><h3>Comparativo mensal</h3><span className="surface-note">Notas e valores por tipo</span></div><div className="crm-table-scroll"><table className="toolbox-table crm-table crm-modalities-monthly"><thead><tr><th scope="col">Mês</th><th scope="col">Notas NFE</th><th scope="col">Valor NFE</th><th scope="col">Notas NFS-E</th><th scope="col">Valor NFS-E</th><th scope="col">Valor total</th></tr></thead><tbody>{report.byMonth.map((item) => <tr key={item.month}><th scope="row">{monthLabel(item.month)}{item.loadedBranches < (branch ? 1 : report.branches.length) ? <small>Parcial</small> : null}</th><td className="crm-numeric">{integer.format(item.modality1)}</td><td className="crm-numeric">{money.format(item.value1)}</td><td className="crm-numeric">{integer.format(item.modality2)}</td><td className="crm-numeric">{money.format(item.value2)}</td><td className="crm-numeric">{money.format(item.value1 + item.value2)}</td></tr>)}</tbody></table></div></section>
      <section className="surface-card"><div className="surface-heading"><h3>Vendedores</h3><span className="surface-note">Ranking pelo valor total das filiais filtradas</span></div><div className="crm-table-scroll"><table className="toolbox-table crm-table crm-modalities-sellers"><thead><tr><th>Vendedor</th><th>Notas NFE</th><th>Valor NFE</th><th>Notas NFS-E</th><th>Valor NFS-E</th><th>Total de notas</th><th>Valor total</th><th>Participação no valor</th></tr></thead><tbody>{report.bySeller.map((item) => { const sellerTotal = item.value1 + item.value2; return <tr key={item.seller}><td>{item.seller}</td><td className="crm-numeric">{integer.format(item.modality1)}</td><td className="crm-numeric">{money.format(item.value1)}</td><td className="crm-numeric">{integer.format(item.modality2)}</td><td className="crm-numeric">{money.format(item.value2)}</td><td className="crm-numeric">{integer.format(item.modality1 + item.modality2)}</td><td className="crm-numeric">{money.format(sellerTotal)}</td><td className="crm-modalities-seller-share"><span>NFE {percentage.format(sellerTotal ? item.value1 / sellerTotal : 0)}</span><span>NFS-E {percentage.format(sellerTotal ? item.value2 / sellerTotal : 0)}</span></td></tr>; })}</tbody></table></div>{!report.bySeller.length && <p className="toolbox-muted mt-3">Nenhuma venda encontrada para os filtros.</p>}</section>
      </>}
      {loading && <p className="surface-note">Atualizando resultados…</p>}
    </>}
    {isOwner && <section className="surface-card crm-modalities-update"><div><p className="section-eyebrow">ATUALIZAR PELAS APIS</p><h3>Consultar notas e alíquotas</h3><p className="toolbox-muted mt-2">Faça a primeira atualização para ver os dados agora. Depois, o mês atual é renovado diariamente no servidor; o botão continua disponível para uma consulta imediata. O CRM importado por planilha permanece independente.</p></div><div className="crm-modalities-update-controls"><label className="filter-label">Mês<select value={syncMonth} onChange={(event) => setSyncMonth(event.target.value)} disabled={updating}>{months.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}</select></label><button className="primary-button" type="button" disabled={updating || !report} onClick={() => void updateFromApis()}>{updating ? "Consultando…" : "Atualizar NFE e NFS-E"}</button></div>{progress && <p className="surface-note" role="status">{progress}</p>}</section>}
    {report && report.coverage.loaded > 0 && <>
      <section className="surface-card"><div className="surface-heading"><div><h3>Notas de venda</h3><p className="surface-note mt-2">{integer.format(report.documents.total)} nota(s) nos filtros · valores conferidos com os totais acima</p></div><span className="surface-note">Página {Math.min(page, pageCount)} de {pageCount}</span></div>
        <div className="crm-table-scroll"><table className="toolbox-table crm-table crm-modalities-documents"><thead><tr><th>Tipo</th><th>NF</th><th>Emissão</th><th>Filial</th><th>Cliente</th><th>Vendedor</th><th>CFOP</th><th>Alíquota ICMS</th><th>Valor</th><th>Chave NF-e</th></tr></thead><tbody>{report.documents.rows.map((item) => <tr key={`${item.branch}-${item.series}-${item.invoice}-${item.issueDate}-${item.customerCode}-${item.customerStore}`}><td>{item.series === "2" ? "NFE" : "NFS-E"}</td><td><strong>{item.invoice}</strong></td><td>{dateLabel(item.issueDate)}</td><td>{item.branch} · {report.branches.find((branchItem) => branchItem.code === item.branch)?.name ?? item.branch}</td><td>{item.customerName || `${item.customerCode}/${item.customerStore}`}</td><td>{item.sellerName}</td><td>{item.cfops.join(", ") || "—"}</td><td>{item.series === "2" ? item.rates.length ? item.rates.map((entry) => entry.rate).join(", ") : "Não identificada" : "—"}</td><td className="crm-numeric">{money.format(item.value)}</td><td className="crm-modalities-key">{item.series === "2" ? item.accessKey || "Não informada" : "—"}</td></tr>)}{!report.documents.rows.length && <tr><td colSpan={10}>Nenhuma nota encontrada para os filtros. {report.coverage.loaded < report.coverage.expected ? "Atualize as filiais pendentes para completar a base." : ""}</td></tr>}</tbody></table></div>
        <div className="crm-modalities-pagination"><span className="surface-note">{report.documents.total ? `${integer.format((page - 1) * report.documents.pageSize + 1)}–${integer.format(Math.min(page * report.documents.pageSize, report.documents.total))} de ${integer.format(report.documents.total)}` : "0 notas"}</span><div className="flex gap-2"><button type="button" className="toolbox-action" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Anterior</button><button type="button" className="toolbox-action" disabled={page >= pageCount || loading} onClick={() => setPage(page + 1)}>Próxima</button></div></div>
      </section>
    </>}
  </div>;
}

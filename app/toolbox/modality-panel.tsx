"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { brl, integer, monthLabel } from "@/lib/dashboard";
import type { ModalityData } from "@/lib/data-store";

type Props = { data: ModalityData; branches: Record<string, string>; fiscalMonths: string[] };

function money(cents: number): string { return brl.format(cents / 100); }
function dateLabel(day: string | null): string { return day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : "—"; }

export function ModalityPanel({ data, branches, fiscalMonths }: Props) {
  const months = useMemo(() => [...new Set([...data.periods.map((period) => period.month), ...fiscalMonths])].sort().reverse(), [data.periods, fiscalMonths]);
  const [month, setMonth] = useState(months[0] ?? "");
  const [filial, setFilial] = useState("all");
  const [query, setQuery] = useState("");
  const period = data.periods.find((item) => item.month === month);
  const filtered = data.alerts.filter((item) =>
    item.month === month && (filial === "all" || item.filial === filial) &&
    (!query || `${item.documento} ${item.cliente} ${item.cfops.join(" ")}`.toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR"))));

  return <section className="surface-card">
    <div className="surface-heading"><div><p className="section-eyebrow">ERRO DE MODALIDADE</p><h3>Série R com Valor ICMS diferente de zero</h3><p className="toolbox-muted mt-2">Uma linha por documento, consolidando as linhas da SFT em que a série é R e o campo Valor ICMS não é zero. Essas linhas ficam guardadas, mas não entram na Apuração Fiscal.</p></div><AlertTriangle className="text-amber-500" size={26} /></div>
    {!data.storageAvailable && <p className="storage-warning mt-4" role="alert">Não foi possível consultar as linhas da série R. Tente novamente mais tarde.</p>}
    {data.storageAvailable && !months.length && <p className="empty-note">Ainda não há SFT importada para esta conferência. Envie a SFT mensal em Administração.</p>}
    {data.storageAvailable && months.length > 0 && <>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="filter-label" htmlFor="modality-month">Mês de entrada</label><select id="modality-month" className="clear-input" value={month} onChange={(event) => setMonth(event.target.value)}>{months.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></div>
        <div><label className="filter-label" htmlFor="modality-branch">Filial</label><select id="modality-branch" className="clear-input" value={filial} onChange={(event) => setFilial(event.target.value)}><option value="all">Todas as filiais</option>{Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></div>
        <label className="search-box min-w-60"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar NF, cliente ou CFOP" aria-label="Buscar erro de modalidade" /></label>
      </div>
      {!period ? <p className="storage-warning mt-4" role="status">Este mês foi importado antes da criação desta conferência. Reenvie a SFT completa do mês para carregar as linhas da série R.</p> : <>
        <div className="my-4 flex flex-wrap items-center gap-3"><span className="admin-badge"><AlertTriangle size={15} /> {integer.format(filtered.length)} documento(s) em alerta</span><span className="toolbox-muted">{integer.format(period.rows)} linha(s) de série R guardada(s) neste mês · {period.filename}</span></div>
        <div className="admin-table-scroll"><table className="toolbox-table"><thead><tr><th>Filial</th><th>NF / Série</th><th>Entrada</th><th>Emissão</th><th>Cliente</th><th>CFOPs</th><th>Linhas com ICMS</th><th className="text-right">Valor ICMS consolidado</th></tr></thead><tbody>{filtered.map((item) => <tr key={item.key} className="bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-50"><td><strong>{item.filial} · {branches[item.filial] ?? item.filial}</strong></td><td className="font-semibold">{item.documento} / R</td><td>{dateLabel(item.dataEntrada)}</td><td>{dateLabel(item.dataEmissao)}</td><td>{item.cliente || "—"}</td><td>{item.cfops.join(", ") || "—"}</td><td>{integer.format(item.lines)}</td><td className="text-right font-semibold tabular-nums">{money(item.icms)}{item.icms === 0 && <small className="block font-normal">Linhas opostas somam {money(item.icmsAbsolute)} em valores absolutos</small>}</td></tr>)}</tbody></table></div>
        {!filtered.length && <p className="empty-note">Nenhum documento da série R com Valor ICMS diferente de zero para estes filtros.</p>}
      </>}
    </>}
  </section>;
}

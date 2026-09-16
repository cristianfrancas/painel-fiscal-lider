"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BarChart3, LockKeyhole } from "lucide-react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  brl,
  dateLabel,
  integer,
  monthLabel,
  type CubeCell,
  type PublicData,
} from "@/lib/dashboard";

type Totals = { documentos: number; itens: number; valor: number };
const empty = (): Totals => ({ documentos: 0, itens: 0, valor: 0 });

function sum(cells: CubeCell[]): Totals {
  return cells.reduce(
    (total, cell) => ({
      documentos: total.documentos + cell.documentos,
      itens: total.itens + cell.itens,
      valor: total.valor + cell.valor,
    }),
    empty(),
  );
}

function Kpi({
  label,
  value,
  tone,
  sub,
}: {
  label: string;
  value: string;
  tone: string;
  sub?: string;
}) {
  return (
    <div className="metric-card">
      <p className="metric-label">{label}</p>
      <p className={"metric-value " + tone}>{value}</p>
      {sub && <p className="metric-sub">{sub}</p>}
    </div>
  );
}

function MonthlyBars({
  rows,
  selectedMonth,
}: {
  rows: { mes: string; documentos: number; valor: number }[];
  selectedMonth: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.documentos));
  return (
    <div className="monthly-chart" role="img" aria-label="Documentos cancelados por mês">
      {rows.map((row) => (
        <div className="monthly-column" key={row.mes}>
          <span className="monthly-number">{integer.format(row.documentos)}</span>
          <div className="monthly-track">
            <div
              className={"monthly-bar" + (selectedMonth === row.mes ? " is-selected" : "")}
              style={{ height: `${Math.max(3, (row.documentos / max) * 100)}%` }}
              title={`${monthLabel(row.mes)}: ${integer.format(row.documentos)} documentos`}
            />
          </div>
          <span className="monthly-month">{monthLabel(row.mes)}</span>
        </div>
      ))}
    </div>
  );
}

export function PublicDashboard({ data, storageAvailable }: { data: PublicData; storageAvailable: boolean }) {
  const router = useRouter();
  const [branch, setBranch] = useState("all");
  const [month, setMonth] = useState("all");

  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [router]);

  const selected = useMemo(
    () =>
      data.cells.filter(
        (cell) =>
          (branch === "all" || cell.filial === branch) &&
          (month === "all" || cell.mes === month),
      ),
    [branch, month, data.cells],
  );
  const totals = useMemo(() => sum(selected), [selected]);
  const monthly = useMemo(
    () =>
      data.months.map((mes) => {
        const current = sum(
          data.cells.filter(
            (cell) => cell.mes === mes && (branch === "all" || cell.filial === branch),
          ),
        );
        return { mes, ...current };
      }),
    [branch, data.cells, data.months],
  );
  const branchRanking = useMemo(
    () =>
      data.branches
        .filter((item) => branch === "all" || item.code === branch)
        .map((item) => ({
          ...item,
          ...sum(
            data.cells.filter(
              (cell) =>
                cell.filial === item.code && (month === "all" || cell.mes === month),
            ),
          ),
        }))
        .sort((a, b) => b.valor - a.valor),
    [branch, month, data.branches, data.cells],
  );
  const bestBranchDocs = [...branchRanking].sort((a, b) => b.documentos - a.documentos)[0];
  const bestBranchValue = branchRanking[0];
  const consideredMonths = monthly.filter((row) => month === "all" || row.mes === month);
  const bestMonthDocs = [...consideredMonths].sort((a, b) => b.documentos - a.documentos)[0];
  const bestMonthValue = [...consideredMonths].sort((a, b) => b.valor - a.valor)[0];
  const maxBranchValue = Math.max(1, ...branchRanking.map((row) => row.valor));
  const visibleMonths = data.months.filter((item) => month === "all" || item === month);
  const visibleBranches = data.branches.filter((item) => branch === "all" || item.code === branch);
  const byKey = new Map(data.cells.map((cell) => [cell.mes + "|" + cell.filial, cell]));

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <header className="site-header">
        <div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
          <div className="flex items-center gap-3">
            <div className="brand-mark" aria-hidden="true"><BarChart3 size={22} strokeWidth={2.3} /></div>
            <div>
              <p className="brand-eyebrow">LÍDER</p>
              <h1 className="brand-title">Cancelamentos</h1>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="header-date">Dados até {dateLabel(data.lastDataDate)}</span>
            <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Área logada</a>
          </div>
        </div>
      </header>

      <main className="site-container pb-16 pt-7">
        {!storageAvailable && (
          <p className="storage-warning" role="status">
            As atualizações recentes estão temporariamente indisponíveis. Exibindo a base inicial.
          </p>
        )}
        <Tabs defaultValue="painel" className="gap-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="section-eyebrow">VISÃO PÚBLICA</p>
              <h2 className="page-title">Painel de cancelamentos</h2>
            </div>
            <TabsList variant="line" className="public-tabs">
              <TabsTrigger value="painel">Painel</TabsTrigger>
              <TabsTrigger value="mes-filial">Mês x Filial</TabsTrigger>
            </TabsList>
          </div>

          <section className="filter-panel" aria-label="Filtros do painel">
            <div>
              <label className="filter-label" htmlFor="branch-filter">Filial</label>
              <Select value={branch} onValueChange={setBranch}>
                <SelectTrigger id="branch-filter" className="filter-select">
                  <SelectValue placeholder="Todas as filiais" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as filiais</SelectItem>
                  {data.branches.map((item) => (
                    <SelectItem key={item.code} value={item.code}>
                      {item.code} · {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="filter-label" htmlFor="month-filter">Mês</label>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger id="month-filter" className="filter-select">
                  <SelectValue placeholder="Todos os meses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os meses</SelectItem>
                  {data.months.map((item) => (
                    <SelectItem key={item} value={item}>{monthLabel(item)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="filter-hint">Os números abaixo acompanham os filtros selecionados.</p>
          </section>

          <TabsContent value="painel" className="space-y-5">
            <div className="metric-grid">
              <Kpi label="Documentos cancelados" value={integer.format(totals.documentos)} tone="text-[#2456a8]" />
              <Kpi label="Valor total cancelado" value={brl.format(totals.valor)} tone="text-[#0d8b68]" />
              <Kpi label="Itens / linhas canceladas" value={integer.format(totals.itens)} tone="text-[#c36c16]" />
              <Kpi
                label="Ticket médio por NF"
                value={totals.documentos ? brl.format(totals.valor / totals.documentos) : "—"}
                tone="text-[#bd4856]"
              />
            </div>

            <div className="insight-grid">
              <div className="insight-card">
                <p className="insight-label">Filial com mais NFs</p>
                <p className="insight-title">{bestBranchDocs?.name ?? "—"}</p>
                <p className="insight-value">{integer.format(bestBranchDocs?.documentos ?? 0)} documentos</p>
              </div>
              <div className="insight-card">
                <p className="insight-label">Filial de maior valor</p>
                <p className="insight-title">{bestBranchValue?.name ?? "—"}</p>
                <p className="insight-value">{brl.format(bestBranchValue?.valor ?? 0)}</p>
              </div>
              <div className="insight-card">
                <p className="insight-label">Mês com mais NFs</p>
                <p className="insight-title">{bestMonthDocs ? monthLabel(bestMonthDocs.mes) : "—"}</p>
                <p className="insight-value">{integer.format(bestMonthDocs?.documentos ?? 0)} documentos</p>
              </div>
              <div className="insight-card">
                <p className="insight-label">Mês de maior valor</p>
                <p className="insight-title">{bestMonthValue ? monthLabel(bestMonthValue.mes) : "—"}</p>
                <p className="insight-value">{brl.format(bestMonthValue?.valor ?? 0)}</p>
              </div>
            </div>

            <div className="chart-grid">
              <section className="surface-card">
                <div className="surface-heading">
                  <div>
                    <p className="section-eyebrow">EVOLUÇÃO</p>
                    <h3>Documentos por mês</h3>
                  </div>
                  <span className="surface-note">Quantidade de NFs</span>
                </div>
                <MonthlyBars rows={monthly} selectedMonth={month} />
              </section>
              <section className="surface-card">
                <div className="surface-heading">
                  <div>
                    <p className="section-eyebrow">COMPARATIVO</p>
                    <h3>Valor por filial</h3>
                  </div>
                  <span className="surface-note">Valor cancelado</span>
                </div>
                <div className="ranking-list">
                  {branchRanking.map((item) => (
                    <div className="ranking-row" key={item.code}>
                      <div className="ranking-label">
                        <span>{item.name}</span>
                        <strong>{brl.format(item.valor)}</strong>
                      </div>
                      <div className="ranking-track">
                        <div style={{ width: `${(item.valor / maxBranchValue) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </TabsContent>

          <TabsContent value="mes-filial" className="space-y-5">
            <div className="month-intro">
              <div>
                <p className="section-eyebrow">COMPARATIVO</p>
                <h3>Cancelamentos por mês e filial</h3>
              </div>
              <p>Quantidades e valores consolidados por documento fiscal.</p>
            </div>
            <section className="surface-card table-card">
              <div className="surface-heading"><h3>Documentos cancelados</h3><span className="surface-note">Quantidade de NFs</span></div>
              <Table className="matrix-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Filial</TableHead>
                    {visibleMonths.map((item) => <TableHead key={item} className="text-right">{monthLabel(item)}</TableHead>)}
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleBranches.map((item) => (
                    <TableRow key={item.code}>
                      <TableCell className="font-medium">{item.name}</TableCell>
                      {visibleMonths.map((mes) => (
                        <TableCell key={mes} className="text-right">
                          {integer.format(byKey.get(mes + "|" + item.code)?.documentos ?? 0)}
                        </TableCell>
                      ))}
                      <TableCell className="text-right font-semibold">
                        {integer.format(visibleMonths.reduce((n, mes) => n + (byKey.get(mes + "|" + item.code)?.documentos ?? 0), 0))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
            <section className="surface-card table-card">
              <div className="surface-heading"><h3>Valor cancelado</h3><span className="surface-note">R$</span></div>
              <Table className="matrix-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Filial</TableHead>
                    {visibleMonths.map((item) => <TableHead key={item} className="text-right">{monthLabel(item)}</TableHead>)}
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleBranches.map((item) => (
                    <TableRow key={item.code}>
                      <TableCell className="font-medium">{item.name}</TableCell>
                      {visibleMonths.map((mes) => (
                        <TableCell key={mes} className="text-right">
                          {brl.format(byKey.get(mes + "|" + item.code)?.valor ?? 0)}
                        </TableCell>
                      ))}
                      <TableCell className="text-right font-semibold">
                        {brl.format(visibleMonths.reduce((n, mes) => n + (byKey.get(mes + "|" + item.code)?.valor ?? 0), 0))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

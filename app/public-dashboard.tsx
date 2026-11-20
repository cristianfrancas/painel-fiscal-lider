"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, BadgeDollarSign, BriefcaseBusiness, Calculator, Download, FileCode2, FileSearch2, LayoutDashboard, LockKeyhole, Search, Trash2, UsersRound, Wrench } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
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
  type QueryRecord,
} from "@/lib/dashboard";
import { makeQueryGroups } from "@/lib/query";
import type { CancellationExclusion } from "@/lib/data-store";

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
  if (!rows.length) return <p className="empty-note">Sem dados para mostrar.</p>;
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

function csvField(value: string | number): string {
  const raw = String(value);
  const safe = /^[\s]*[=+@-]/.test(raw) && typeof value === "string" ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function csvNfeKey(value: string): string {
  // Excel rounds long numeric CSV fields; a digits-only text formula preserves all 44 digits.
  return /^\d{44}$/.test(value) ? `"=""${value}"""` : csvField(value);
}

export function PublicDashboard({ data, records, exclusions, storageAvailable, isOwner, canAccessFiscal, canAccessToolbox, canAccessCrm, canAccessTransfers, canAccessOrderInvoice, canAccessXml, lastImportAt, userEmail, signOutPath }: {
  data: PublicData;
  records: QueryRecord[];
  exclusions: CancellationExclusion[];
  storageAvailable: boolean;
  isOwner: boolean;
  canAccessFiscal: boolean;
  canAccessToolbox: boolean;
  canAccessCrm: boolean;
  canAccessTransfers: boolean;
  canAccessOrderInvoice: boolean;
  canAccessXml: boolean;
  lastImportAt: string | null;
  userEmail: string;
  signOutPath: string;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState("painel");
  const [branch, setBranch] = useState("all");
  const [month, setMonth] = useState("all");
  const [queryBranch, setQueryBranch] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [nfSearch, setNfSearch] = useState("");
  const [queryPage, setQueryPage] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [exclusionTarget, setExclusionTarget] = useState<{ action: "exclude" | "restore"; key: string; label: string } | null>(null);
  const [exclusionBusy, setExclusionBusy] = useState(false);
  const [exclusionError, setExclusionError] = useState("");

  async function changeCancellationExclusion() {
    if (!exclusionTarget || !isOwner) return;
    setExclusionBusy(true);
    setExclusionError("");
    try {
      const response = await fetch("/api/cancellations/exclusions", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: exclusionTarget.action, key: exclusionTarget.key }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível atualizar o documento.");
      setExclusionTarget(null);
      router.refresh();
    } catch (error) {
      setExclusionError(error instanceof Error ? error.message : "Não foi possível atualizar o documento.");
    } finally {
      setExclusionBusy(false);
    }
  }

  async function signOutViewer() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const response = await fetch("/api/viewer/logout", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Não foi possível sair. Tente novamente.");
      window.location.assign("/entrar");
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : "Não foi possível sair.");
      setSigningOut(false);
    }
  }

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
  const bestBranchDocs = totals.documentos ? [...branchRanking].sort((a, b) => b.documentos - a.documentos)[0] : null;
  const bestBranchValue = totals.valor ? branchRanking[0] : null;
  const consideredMonths = monthly.filter((row) => month === "all" || row.mes === month);
  const bestMonthDocs = [...consideredMonths].sort((a, b) => b.documentos - a.documentos)[0];
  const bestMonthValue = [...consideredMonths].sort((a, b) => b.valor - a.valor)[0];
  const maxBranchValue = Math.max(1, ...branchRanking.map((row) => row.valor));
  const visibleMonths = data.months.filter((item) => month === "all" || item === month);
  const visibleBranches = data.branches.filter((item) => branch === "all" || item.code === branch);
  const byKey = new Map(data.cells.map((cell) => [cell.mes + "|" + cell.filial, cell]));
  const invalidRange = Boolean(startDate && endDate && startDate > endDate);
  const queryResults = useMemo(() => makeQueryGroups(records, {
    branch: queryBranch,
    startDate,
    endDate,
    item: itemSearch,
    nf: nfSearch,
  }), [records, queryBranch, startDate, endDate, itemSearch, nfSearch]);
  const queryTotal = queryResults.reduce((sum, group) => sum + group.record.valorCancelado, 0);
  const queryRowCount = queryResults.reduce((sum, group) => sum + group.rows.length, 0);
  const queryPageSize = 25;
  const effectiveQueryPage = Math.min(queryPage, Math.max(0, Math.ceil(queryResults.length / queryPageSize) - 1));
  const queryVisible = queryResults.slice(effectiveQueryPage * queryPageSize, effectiveQueryPage * queryPageSize + queryPageSize);

  function exportResults() {
    if (invalidRange || !queryResults.length) return;
    const columns = ["Filial", "NF", "Série", "Data emissão", "Data cancelamento", "Chave NF-e", "Cliente", "Número do item", "Código do produto", "Valor total NF (uma vez por NF, R$)"];
    const lines = queryResults.flatMap(({ record, rows }) => rows.map((row, index) => [
      record.filial + " " + record.nomeFilial,
      record.documento,
      record.serie,
      record.dataEmissao ? dateLabel(record.dataEmissao) : "",
      dateLabel(record.dataCancelamento),
      record.chaveNfe ?? "",
      record.cliente,
      row.numero ?? "",
      row.codigo ?? "",
      index === 0 ? record.valorCancelado.toFixed(2).replace(".", ",") : "",
    ].map((value, index) => index === 5 ? csvNfeKey(value) : csvField(value)).join(";")));
    const blob = new Blob(["\uFEFF", columns.map(csvField).join(";"), "\r\n", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cancelamentos_filtrados.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <header className="site-header">
        <div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
          <div className="flex items-center gap-3">
            <div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div>
            <div>
              <h1 className="brand-title">Cancelamentos</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="header-date">{userEmail}<small className="block">{lastImportAt ? `SFT atualizada em ${new Date(lastImportAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : "SFT ainda não importada"} · Último cancelamento em {dateLabel(data.lastDataDate)}</small></span>
            {canAccessFiscal && <a href="/fiscal" className="admin-link">Apuração Fiscal</a>}
            {canAccessTransfers && <a href="/transferencias" className="admin-link">Transferências</a>}
            {canAccessToolbox && <a href="/toolbox" className="admin-link">TOOLBOX</a>}{canAccessCrm && <a href="/crm" className="admin-link">CRM Gerencial</a>}{isOwner && <a href="/crm-comercial" className="admin-link">CRM Comercial</a>}{canAccessOrderInvoice && <a href="/pedido-nf" className="admin-link">Pedido ↔ NF</a>}{isOwner && <a href="/difal" className="admin-link">Simular DIFAL</a>}
            {canAccessXml && <a href="/xml-recebidos" className="admin-link">XML Recebidos</a>}
            {isOwner && <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a>}
            {!isOwner && <a href="/trocar-senha" className="admin-link">Trocar senha</a>}
            {isOwner ? <a href={signOutPath} target="_top" className="admin-link">Sair</a> : <button type="button" className="admin-link" onClick={() => void signOutViewer()} disabled={signingOut}>{signingOut ? "Saindo…" : "Sair"}</button>}
          </div>
        </div>
      </header>

      <main className="site-container pb-16 pt-7">
        {signOutError && <p className="storage-warning" role="alert">{signOutError}</p>}
        <section className="portal-modules" aria-label="Áreas disponíveis">
          <div className="portal-modules-heading"><p className="section-eyebrow">ÁREAS DO PORTAL</p><h2>Acesse suas funções</h2></div>
          <div className="portal-module-grid">
            <a href="/" className="portal-module is-current" aria-current="page"><LayoutDashboard size={23} /><strong>Cancelamentos</strong><span>Painel, consulta e mês por filial</span></a>
            {canAccessFiscal && <a href="/fiscal" className="portal-module"><BadgeDollarSign size={23} /><strong>Apuração Fiscal</strong><span>ICMS, SPED e ajustes</span></a>}
            {canAccessTransfers && <a href="/transferencias" className="portal-module"><ArrowLeftRight size={23} /><strong>Transferências</strong><span>Conciliação entre filiais</span></a>}
            {canAccessToolbox && <a href="/toolbox" className="portal-module"><Wrench size={23} /><strong>Toolbox</strong><span>Agenda e controles fiscais</span></a>}
            {canAccessCrm && <a href="/crm" className="portal-module"><UsersRound size={23} /><strong>CRM Gerencial</strong><span>Clientes e vendas</span></a>}
            {isOwner && <a href="/crm-comercial" className="portal-module"><BriefcaseBusiness size={23} /><strong>CRM Comercial</strong><span>Oportunidades e contatos</span></a>}
            {canAccessOrderInvoice && <a href="/pedido-nf" className="portal-module"><FileSearch2 size={23} /><strong>Pedido ↔ NF</strong><span>Consulta rápida por filial</span></a>}
            {canAccessXml && <a href="/xml-recebidos" className="portal-module"><FileCode2 size={23} /><strong>XML Recebidos</strong><span>NF-e de fornecedores</span></a>}
            {isOwner && <a href="/difal" className="portal-module"><Calculator size={23} /><strong>Simular DIFAL</strong><span>Prévia por pedido</span></a>}
            {isOwner && <a href="/admin" className="portal-module"><LockKeyhole size={23} /><strong>Administração</strong><span>Importações e usuários</span></a>}
          </div>
        </section>
        {!storageAvailable && (
          <p className="storage-warning" role="status">
            A base de dados está temporariamente indisponível. Tente novamente mais tarde.
          </p>
        )}
        {storageAvailable && !data.cells.length && <p className="storage-warning" role="status">A base está vazia. {isOwner ? "Envie a SFT completa na Administração." : "Aguarde a atualização pelo administrador."}</p>}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="section-eyebrow">ACESSO AUTORIZADO</p>
              <h2 className="page-title">Painel de cancelamentos</h2>
            </div>
            <TabsList variant="line" className="public-tabs">
              <TabsTrigger value="painel">Painel</TabsTrigger>
              <TabsTrigger value="mes-filial">Mês x Filial</TabsTrigger>
              <TabsTrigger value="consulta">Consulta</TabsTrigger>
            </TabsList>
          </div>

          {activeTab !== "consulta" && <section className="filter-panel" aria-label="Filtros do painel">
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
          </section>}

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
          <TabsContent value="consulta" className="space-y-5">
            {isOwner && exclusionError && <p className="upload-error" role="alert">{exclusionError}</p>}
            <section className="surface-card">
              <div className="surface-heading">
                <div><p className="section-eyebrow">PESQUISA DE CANCELAMENTOS</p><h3>Filtre as notas fiscais</h3></div>
              </div>
              <div className="query-filters">
                <div><label className="filter-label" htmlFor="query-branch">Filial</label><select id="query-branch" value={queryBranch} onChange={(event) => { setQueryBranch(event.target.value); setQueryPage(0); }}><option value="all">Todas as filiais</option>{data.branches.map((item) => <option key={item.code} value={item.code}>{item.code} · {item.name}</option>)}</select></div>
                <div><label className="filter-label" htmlFor="query-start">Cancelamento de</label><input id="query-start" type="date" value={startDate} onChange={(event) => { setStartDate(event.target.value); setQueryPage(0); }} /></div>
                <div><label className="filter-label" htmlFor="query-end">Até</label><input id="query-end" type="date" value={endDate} onChange={(event) => { setEndDate(event.target.value); setQueryPage(0); }} /></div>
                <div><label className="filter-label" htmlFor="query-item">Item / código do produto</label><input id="query-item" type="search" value={itemSearch} onChange={(event) => { setItemSearch(event.target.value); setQueryPage(0); }} placeholder="Ex.: DIVS.00.0029" /></div>
                <div><label className="filter-label" htmlFor="query-nf">Nota fiscal</label><input id="query-nf" type="search" value={nfSearch} onChange={(event) => { setNfSearch(event.target.value); setQueryPage(0); }} placeholder="Número da NF" /></div>
              </div>
              {invalidRange && <p className="upload-error mt-4" role="alert">A data inicial deve ser anterior à data final.</p>}
              <p className="query-note">Uma linha por item. O valor total da NF aparece só na primeira linha, sem duplicar a soma. A chave NF-e aparece quando está preenchida na SFT; reenvie os arquivos antigos para completar a chave e a ordem original dos itens.</p>
            </section>
            <section className="surface-card">
              <div className="query-results-heading">
                <div><p className="section-eyebrow">RESULTADOS</p><h3>{integer.format(invalidRange ? 0 : queryResults.length)} NFs · {integer.format(invalidRange ? 0 : queryRowCount)} linhas de item · {brl.format(invalidRange ? 0 : queryTotal)}</h3></div>
                <button type="button" className="primary-button query-export" onClick={exportResults} disabled={invalidRange || !queryResults.length}><Download size={16} /> Exportar resultado</button>
              </div>
              <div className="admin-table-scroll">
                <Table>
                  <TableHeader><TableRow><TableHead>Filial</TableHead><TableHead>NF / Série</TableHead><TableHead>Emissão</TableHead><TableHead>Cancelamento</TableHead><TableHead>Chave NF-e</TableHead><TableHead className="text-right">Item nº</TableHead><TableHead>Item (código)</TableHead><TableHead className="text-right">Valor da NF</TableHead>{isOwner && <TableHead>Ação</TableHead>}</TableRow></TableHeader>
                  <TableBody>
                    {!invalidRange && queryVisible.flatMap(({ record, rows }) => rows.map((row, index) => (
                      <TableRow key={row.key}>
                        <TableCell>{record.nomeFilial}</TableCell>
                        <TableCell className="font-semibold">{record.documento} / {record.serie}</TableCell>
                        <TableCell>{dateLabel(record.dataEmissao)}</TableCell>
                        <TableCell>{dateLabel(record.dataCancelamento)}</TableCell>
                        <TableCell className="query-nfe-key" title={record.chaveNfe || undefined}>{record.chaveNfe || "—"}</TableCell>
                        <TableCell className="text-right">{row.numero ?? "—"}</TableCell>
                        <TableCell className="query-item-cell">{row.codigo ?? "Não disponível"}</TableCell>
                        <TableCell className="text-right">{index === 0 ? brl.format(record.valorCancelado) : "—"}</TableCell>
                        {isOwner && <TableCell>{index === 0 && <button type="button" className="inline-flex items-center gap-1 text-red-600 hover:underline" onClick={() => setExclusionTarget({ action: "exclude", key: record.chave, label: `${record.nomeFilial} · NF ${record.documento} / ${record.serie}` })}><Trash2 size={14} /> Excluir NF</button>}</TableCell>}
                      </TableRow>
                    )))}
                  </TableBody>
                </Table>
              </div>
              {!invalidRange && !queryResults.length && <p className="empty-note mt-4"><Search size={16} className="inline-block mr-1" /> Nenhuma NF encontrada para estes filtros.</p>}
              {!invalidRange && queryResults.length > queryPageSize && <div className="pagination"><span>Página {effectiveQueryPage + 1} de {Math.ceil(queryResults.length / queryPageSize)}</span><div><button disabled={effectiveQueryPage === 0} onClick={() => setQueryPage(effectiveQueryPage - 1)}>Anterior</button><button disabled={(effectiveQueryPage + 1) * queryPageSize >= queryResults.length} onClick={() => setQueryPage(effectiveQueryPage + 1)}>Próxima</button></div></div>}
            </section>
            {isOwner && exclusions.length > 0 && <section className="surface-card"><details><summary className="cursor-pointer font-semibold">Documentos excluídos ({exclusions.length})</summary><p className="query-note">Esses documentos ficam fora do painel, da consulta e da exportação, inclusive após novo envio da SFT.</p><div className="mt-3 space-y-2">{exclusions.map((item) => <div key={item.key} className="flex flex-wrap items-center justify-between gap-3 border-b py-2"><span>{item.record.nomeFilial} · NF {item.record.documento} / {item.record.serie} · {dateLabel(item.record.dataCancelamento)}</span><button type="button" className="admin-link" onClick={() => setExclusionTarget({ action: "restore", key: item.key, label: `${item.record.nomeFilial} · NF ${item.record.documento} / ${item.record.serie}` })}>Restaurar</button></div>)}</div></details></section>}
          </TabsContent>
        </Tabs>
        {isOwner && <AlertDialog open={Boolean(exclusionTarget)} onOpenChange={(open) => { if (!open && !exclusionBusy) setExclusionTarget(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{exclusionTarget?.action === "restore" ? "Restaurar documento?" : "Excluir documento dos Cancelamentos?"}</AlertDialogTitle><AlertDialogDescription>{exclusionTarget?.label}. {exclusionTarget?.action === "restore" ? "Ele voltará ao painel, à consulta e à exportação se ainda estiver na base." : "Todos os itens desta NF sairão do painel, da consulta e da exportação. A SFT e as demais funções do site continuarão intactas. Você poderá restaurar este documento aqui depois."}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={exclusionBusy}>Cancelar</AlertDialogCancel><AlertDialogAction variant={exclusionTarget?.action === "exclude" ? "destructive" : "default"} disabled={exclusionBusy} onClick={() => void changeCancellationExclusion()}>{exclusionBusy ? "Salvando…" : exclusionTarget?.action === "restore" ? "Restaurar" : "Excluir NF"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>}
      </main>
    </div>
  );
}

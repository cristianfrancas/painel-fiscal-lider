"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, LockKeyhole, Search } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { canFetchTransferDanfe, reconcileTransfers, transferExclusionKey, type TransferBranch, type TransferResult, type TransferStatus } from "@/lib/transfers";
import type { TransferData, TransferExclusion } from "@/lib/transfer-store";
import type { InvoiceHeader, InvoiceKind } from "@/lib/invoice-api";
import { createTransferWorkbook } from "@/lib/transfer-xlsx";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";

type Props = { data: TransferData; precomputedResults: TransferResult[] | null; allowedBranchCodes: string[] | null; exclusions: TransferExclusion[]; isOwner: boolean; canAccessFiscal: boolean; canAccessToolbox: boolean; canAccessCrm: boolean; canAccessOrderInvoice: boolean; canAccessXml: boolean; userEmail: string; signOutPath: string };
type Filters = { from: string; to: string; origin: string; destination: string; uf: string; nf: string; key: string; cfop: string; status: string; days: string };
type DanfePreview = { id: string; file: Blob };
const initialFilters: Filters = { from: "", to: "", origin: "", destination: "", uf: "", nf: "", key: "", cfop: "", status: "", days: "" };
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateLabel = (value: string | null) => value ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : "—";
const branchLabel = (branch: TransferBranch | undefined) => branch ? `${branch.code} · ${branch.code === "0101" ? "Matriz" : branch.city}/${branch.uf}` : "Não identificado";
function downloadDanfeFile(file: Blob, invoice: string) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = `DANFE_${invoice}.pdf`; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function openDanfeInNewTab(file: Blob) {
  const url = URL.createObjectURL(file);
  const tab = window.open(url, "_blank");
  if (!tab) {
    URL.revokeObjectURL(url);
    return false;
  }
  tab.opener = null;
  window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
  return true;
}
function todayBrazil(): string {
  const values = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function TransfersDashboard({ data, precomputedResults, allowedBranchCodes, exclusions, isOwner, canAccessFiscal, canAccessToolbox, canAccessCrm, canAccessOrderInvoice, canAccessXml, userEmail, signOutPath }: Props) {
  const router = useRouter();
  const [day, setDay] = useState(todayBrazil);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [tab, setTab] = useState<"completed" | "open">("open");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [toExclude, setToExclude] = useState<TransferResult | null>(null);
  const [exclusionBusy, setExclusionBusy] = useState(false);
  const [exclusionMessage, setExclusionMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [danfeBusy, setDanfeBusy] = useState("");
  const [danfeMessage, setDanfeMessage] = useState<{ id: string; text: string; error: boolean } | null>(null);
  const [danfePreview, setDanfePreview] = useState<DanfePreview | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [outgoingText, setOutgoingText] = useState(data.cfops.outgoing.join(", "));
  const [incomingText, setIncomingText] = useState(data.cfops.incoming.join(", "));
  const [branchForm, setBranchForm] = useState<TransferBranch>({ code: "", cnpj: "", city: "", uf: "", ie: "", active: true });
  useEffect(() => {
    const timer = window.setInterval(() => { const next = todayBrazil(); setDay((previous) => previous === next ? previous : next); }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!data.remainingMonths) return;
    const timer = window.setTimeout(() => router.refresh(), 900);
    return () => window.clearTimeout(timer);
  }, [data.remainingMonths, data.documents.length, router]);

  const branches = useMemo(() => new Map(data.branches.map((branch) => [branch.code, branch])), [data.branches]);
  const results = useMemo(() => (precomputedResults ?? reconcileTransfers(data.documents, data.branches, data.canceledKeys, data.canceledDocuments, day))
    .filter((item) => allowedBranchCodes === null || allowedBranchCodes.includes(item.origin)),
    [data.documents, data.branches, data.canceledKeys, data.canceledDocuments, day, allowedBranchCodes, precomputedResults]);
  const filtered = useMemo(() => results.filter((item) => {
    const destinationCodes = item.destination?.split(", ") ?? [];
    return (!filters.from || (item.dataEmissao ?? "") >= filters.from) && (!filters.to || (item.dataEmissao ?? "") <= filters.to) &&
      (!filters.origin || item.origin === filters.origin) && (!filters.destination || destinationCodes.includes(filters.destination)) &&
      (!filters.uf || item.originUf === filters.uf || item.destinationUf === filters.uf) &&
      (!filters.nf || item.documento.includes(filters.nf.trim())) && (!filters.key || item.chaveNfe.includes(filters.key.trim())) &&
      (!filters.cfop || [...item.cfopsOut, ...item.cfopsIn].includes(filters.cfop)) &&
      (!filters.status || item.status === filters.status) &&
      (!filters.days || item.daysElapsed !== null && item.daysElapsed >= Number(filters.days));
  }), [results, filters]);
  const totals = useMemo(() => ({
    all: filtered.length,
    completed: filtered.filter((item) => item.status === "Concluída").length,
    transit: filtered.filter((item) => item.status === "Em trânsito").length,
    overdue: filtered.filter((item) => item.status === "Pendente").length,
    divergent: filtered.filter((item) => item.status === "Divergente").length,
    overdueValue: filtered.filter((item) => item.status === "Pendente").reduce((sum, item) => sum + item.amount, 0),
  }), [filtered]);
  const visible = useMemo(() => filtered.filter((item) => tab === "completed" ? item.status === "Concluída" : item.status !== "Concluída"), [filtered, tab]);
  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const pageRows = visible.slice(Math.min(page, pageCount - 1) * pageSize, (Math.min(page, pageCount - 1) + 1) * pageSize);
  const selected = visible.find((item) => item.id === selectedId);
  const ufs = [...new Set(data.branches.map((branch) => branch.uf))].sort();
  const cfops = [...new Set([...data.cfops.outgoing, ...data.cfops.incoming])].sort();
  const coverageMonth = filters.from && filters.to && filters.from.slice(0, 7) === filters.to.slice(0, 7) ? filters.from.slice(0, 7) : data.months[0];
  const missingBranches = coverageMonth && data.coverage[coverageMonth] ? data.branches.filter((branch) => branch.active && (allowedBranchCodes === null || allowedBranchCodes.includes(branch.code)) && !data.coverage[coverageMonth].includes(branch.code)) : [];
  const updateFilter = (name: keyof Filters, value: string) => { setFilters((old) => ({ ...old, [name]: value })); setPage(0); setSelectedId(""); };

  function downloadExcel() {
    const header = ["NF", "Série", "Chave NF-e", "Origem da chave", "Emissão", "Saída", "Origem", "CNPJ origem", "UF origem", "Destino", "CNPJ destino", "UF destino", "Valor saída", "Valor entrada", "Data entrada", "Dias decorridos", "Situação", "CFOP saída", "CFOP entrada", "Motivo", "Linhas da saída", "Linhas de entrada"];
    const rows = visible.map((item) => {
      const origin = branches.get(item.origin); const destination = item.destination ? branches.get(item.destination) : undefined;
      const destinationLabel = item.destination ? item.destination.split(", ").map((code) => branchLabel(branches.get(code))).join("; ") : "Não identificado";
      return [item.documento, item.serie, item.chaveNfe, item.keyRecoveredFromEntry ? "Entrada da SFT; saída sem chave" : "Saída da SFT", dateLabel(item.dataEmissao), dateLabel(item.dataSaida), branchLabel(origin), origin?.cnpj ?? "", item.originUf,
        destinationLabel, destination?.cnpj ?? "", item.destinationUf ?? "", item.amount / 100,
        item.entryAmount === null ? null : item.entryAmount / 100, dateLabel(item.dataEntrada),
        item.daysElapsed, item.status, item.cfopsOut.join(", "), item.cfopsIn.join(", "), item.reason,
        item.output.items.map((part) => `${part.sourceRow}: item ${part.item}, CFOP ${part.cfop}, ${money(part.amount)}`).join(" | "),
        item.matches.flatMap((match) => match.items.map((part) => `${match.filial}/${part.sourceRow}: item ${part.item}, CFOP ${part.cfop}, ${money(part.amount)}`)).join(" | ")];
    });
    const workbook = createTransferWorkbook([header, ...rows]);
    const url = URL.createObjectURL(new Blob([new Uint8Array(workbook)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `Transferencias_${tab === "completed" ? "concluidas" : "pendentes"}_${day}.xlsx`;
    anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function saveConfig(action: "cfops" | "branch") {
    setBusy(true); setMessage(null);
    try {
      const payload = action === "cfops" ? { action, cfops: { outgoing: outgoingText.split(/[\s,;]+/).filter(Boolean), incoming: incomingText.split(/[\s,;]+/).filter(Boolean) } } : { action, branch: branchForm };
      const response = await fetch("/api/transfers/config", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(payload) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível salvar.");
      setMessage({ ok: true, text: action === "cfops" ? "CFOPs atualizados. O histórico será recalculado automaticamente." : "Cadastro da filial atualizado." });
      if (action === "branch") setBranchForm({ code: "", cnpj: "", city: "", uf: "", ie: "", active: true });
      router.refresh();
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Não foi possível salvar." }); }
    finally { setBusy(false); }
  }

  async function changeExclusion(action: "exclude" | "restore", key: string) {
    setExclusionBusy(true); setExclusionMessage(null);
    try {
      const response = await fetch("/api/transfers/exclusions", { method: "POST", headers: { "content-type": "application/json" },
        credentials: "same-origin", body: JSON.stringify({ action, key }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível atualizar a transferência.");
      setToExclude(null); setSelectedId("");
      setExclusionMessage({ ok: true, text: action === "exclude" ? "Registro excluído apenas de Transferências. Você pode restaurá-lo abaixo." : "Registro restaurado em Transferências." });
      router.refresh();
    } catch (error) { setExclusionMessage({ ok: false, text: error instanceof Error ? error.message : "Não foi possível atualizar a transferência." }); }
    finally { setExclusionBusy(false); }
  }

  async function openDanfe(item: TransferResult, mode: "view" | "download") {
    if (!canFetchTransferDanfe(item) || danfeBusy) return;
    setDanfeBusy(item.id); setDanfeMessage({ id: item.id, text: "Consultando NF-e pelo Meu Danfe…", error: false });
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const response = await fetch("/api/transfers/danfe", { method: "POST", headers: { "content-type": "application/json" },
          credentials: "same-origin", body: JSON.stringify({ id: item.id }) });
        if (response.status === 202) {
          if (attempt === 9) break;
          const pending = await response.json() as { retryAfterMs?: number };
          await new Promise((resolve) => window.setTimeout(resolve, Math.max(2000, Math.min(pending.retryAfterMs ?? 2500, 5000))));
          continue;
        }
        if (!response.ok) {
          const failure = await response.json() as { error?: string };
          throw new Error(failure.error ?? "Não foi possível consultar o DANFE.");
        }
        if (!response.headers.get("content-type")?.includes("application/pdf")) throw new Error("O serviço não retornou um PDF.");
        const file = await response.blob();
        if (mode === "view") setDanfePreview({ id: item.id, file });
        else downloadDanfeFile(file, item.documento);
        setDanfeMessage(null);
        return;
      }
      setDanfeMessage({ id: item.id, text: "A busca ainda está em andamento. Clique novamente em instantes.", error: false });
    } catch (error) {
      setDanfeMessage({ id: item.id, text: error instanceof Error ? error.message : "Não foi possível consultar o DANFE.", error: true });
    } finally { setDanfeBusy(""); }
  }

  async function signOutViewer() {
    setSigningOut(true);
    try { const response = await fetch("/api/viewer/logout", { method: "POST", credentials: "same-origin" }); if (!response.ok) throw new Error(); window.location.assign("/entrar"); }
    catch { setMessage({ ok: false, text: "Não foi possível sair. Tente novamente." }); setSigningOut(false); }
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">TRANSFERÊNCIAS</h1></div>
      <nav className="flex flex-wrap items-center gap-3" aria-label="Menu principal"><span className="header-date">{userEmail}</span><a href="/" className="admin-link">Painel</a>{canAccessFiscal && <a href="/fiscal" className="admin-link">Apuração Fiscal</a>}<a href="/transferencias" className="admin-link" aria-current="page">Transferências</a>{canAccessToolbox && <a href="/toolbox" className="admin-link">TOOLBOX</a>}{canAccessCrm && <a href="/crm" className="admin-link">CRM</a>}{canAccessOrderInvoice && <a href="/pedido-nf" className="admin-link">Pedido ↔ NF</a>}{canAccessXml && <a href="/xml-recebidos" className="admin-link">XML Recebidos</a>}{isOwner && <a href="/difal" className="admin-link">Simular DIFAL</a>}{isOwner && <a href="/admin" className="admin-link"><LockKeyhole size={15} /> Administração</a>}{isOwner ? <a href={signOutPath} target="_top" className="admin-link">Sair</a> : <button type="button" className="admin-link" disabled={signingOut} onClick={() => void signOutViewer()}>{signingOut ? "Saindo…" : "Sair"}</button>}</nav>
    </div></header>
    <main className="site-container space-y-5 pb-16 pt-7">
      <div><p className="section-eyebrow">CONTROLE ENTRE FILIAIS</p><h2 className="page-title">Transferências</h2><p className="toolbox-muted mt-1">Saídas e entradas conciliadas pela chave da NF-e na SFT já importada pelo ADM. Prazo: 5 dias corridos após a saída; quando essa data não existe na SFT, usamos a emissão.</p></div>
      {!data.storageAvailable && <p className="storage-warning" role="alert">Não foi possível carregar a base de transferências. Tente novamente mais tarde.</p>}
      {data.storageAvailable && <>
        {data.remainingMonths > 0 && <p className="storage-warning" role="status">Carregando histórico: faltam {data.remainingMonths} competência(s). Os indicadores abaixo serão atualizados automaticamente.</p>}
        <p className="toolbox-muted">Base disponível: {data.months.length ? `${data.months.at(-1)} a ${data.months[0]}` : "sem linhas fiscais armazenadas"}. {data.history ? `Histórico isolado: ${data.history.filename}, ${data.history.months.length} mês(es). ` : ""}Entradas não encontradas são classificadas apenas com os dados disponíveis; a SFT mensal continua sendo atualizada no ADM. O valor é a soma do Vlr Contábil dos itens com CFOP de transferência.</p>
        {missingBranches.length > 0 && <p className="storage-warning" role="status">Sem linhas da SFT para {coverageMonth}: {missingBranches.map(branchLabel).join("; ")}. A ausência de entrada dessas filiais ainda não pode ser verificada nessa competência.</p>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[ ["Transferências emitidas", totals.all], ["Concluídas", totals.completed], ["Em trânsito", totals.transit], ["Pendentes vencidas", totals.overdue], ["Divergentes", totals.divergent], ["Valor pendente vencido", money(totals.overdueValue)] ].map(([label, value]) => <div className="metric-card" key={label}><p className="metric-label">{label}</p><p className="metric-value">{value}</p></div>)}
        </div>
        {totals.overdue > 0 && <section className="surface-card border-red-400/40"><p className="section-eyebrow">ALERTAS · {totals.overdue} PENDÊNCIA(S) VENCIDA(S)</p><div className="mt-3 grid gap-2 lg:grid-cols-2">{filtered.filter((item) => item.status === "Pendente").slice(0, 6).map((item) => <button type="button" className="text-left toolbox-alert" key={item.id} onClick={() => { setTab("open"); setSelectedId(item.id); }}>NF {item.documento} · {branchLabel(branches.get(item.origin))} · {money(item.amount)} · {item.daysElapsed} dias — entrada não localizada na base disponível.</button>)}</div></section>}
        <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">PESQUISA</p><h3>Filtrar transferências</h3></div><Search size={19} /></div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="filter-label">Emissão de<input className="clear-input mt-1 w-full" type="date" value={filters.from} onChange={(event) => updateFilter("from", event.target.value)} /></label>
            <label className="filter-label">Emissão até<input className="clear-input mt-1 w-full" type="date" value={filters.to} onChange={(event) => updateFilter("to", event.target.value)} /></label>
            <label className="filter-label">Origem<select className="clear-input mt-1 w-full" value={filters.origin} onChange={(event) => updateFilter("origin", event.target.value)}><option value="">Todas</option>{data.branches.filter((branch) => branch.active).map((branch) => <option key={branch.code} value={branch.code}>{branchLabel(branch)}</option>)}</select></label>
            <label className="filter-label">Destino<select className="clear-input mt-1 w-full" value={filters.destination} onChange={(event) => updateFilter("destination", event.target.value)}><option value="">Todos</option>{data.branches.filter((branch) => branch.active).map((branch) => <option key={branch.code} value={branch.code}>{branchLabel(branch)}</option>)}</select></label>
            <label className="filter-label">UF origem/destino<select className="clear-input mt-1 w-full" value={filters.uf} onChange={(event) => updateFilter("uf", event.target.value)}><option value="">Todas</option>{ufs.map((uf) => <option key={uf} value={uf}>{uf}</option>)}</select></label>
            <label className="filter-label">Número da NF<input className="clear-input mt-1 w-full" value={filters.nf} onChange={(event) => updateFilter("nf", event.target.value)} placeholder="Ex.: 22509" /></label>
            <label className="filter-label">Chave NF-e<input className="clear-input mt-1 w-full" value={filters.key} onChange={(event) => updateFilter("key", event.target.value)} placeholder="44 dígitos ou parte" /></label>
            <label className="filter-label">CFOP<select className="clear-input mt-1 w-full" value={filters.cfop} onChange={(event) => updateFilter("cfop", event.target.value)}><option value="">Todos</option>{cfops.map((cfop) => <option key={cfop} value={cfop}>{cfop}</option>)}</select></label>
            <label className="filter-label">Situação<select className="clear-input mt-1 w-full" value={filters.status} onChange={(event) => updateFilter("status", event.target.value)}><option value="">Todas</option>{(["Concluída", "Em trânsito", "Pendente", "Divergente"] as TransferStatus[]).map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
            <label className="filter-label">Dias decorridos (mín.)<input className="clear-input mt-1 w-full" type="number" min="0" value={filters.days} onChange={(event) => updateFilter("days", event.target.value)} placeholder="Ex.: 6" /></label>
          </div><button type="button" className="toolbox-action mt-4" onClick={() => { setFilters(initialFilters); setPage(0); setSelectedId(""); }}>Limpar filtros</button>
        </section>
        <section id="transfer-results" className="surface-card"><div className="surface-heading flex-wrap gap-3"><div><p className="section-eyebrow">RESULTADOS</p><h3>Notas por situação</h3></div><button type="button" className="primary-button inline-flex items-center gap-2" disabled={!visible.length} onClick={downloadExcel}><Download size={16} /> Exportar Excel</button></div>
          {exclusionMessage && <p className={`${exclusionMessage.ok ? "upload-success" : "upload-error"} mt-4`} role={exclusionMessage.ok ? "status" : "alert"}>{exclusionMessage.text}</p>}
          <div className="public-tabs mt-4 flex flex-wrap gap-2"><button type="button" className={tab === "open" ? "primary-button" : "toolbox-action"} onClick={() => { setTab("open"); setPage(0); setSelectedId(""); }}>Pendentes · {filtered.filter((item) => item.status !== "Concluída").length}</button><button type="button" className={tab === "completed" ? "primary-button" : "toolbox-action"} onClick={() => { setTab("completed"); setPage(0); setSelectedId(""); }}>Concluídas · {totals.completed}</button></div>
          {!visible.length ? <p className="toolbox-muted mt-5">Nenhuma transferência encontrada com os filtros atuais.</p> : <><div className="admin-table-scroll mt-4"><table className="toolbox-table"><thead><tr><th>NF / Série</th><th>Chave NF-e</th><th>Emissão</th><th>Origem</th><th>Destino</th><th>Valor</th><th>Entrada</th><th>Dias</th><th>Situação</th><th>{isOwner ? "Ações" : "Detalhes"}</th></tr></thead><tbody>{pageRows.map((item) => <tr key={item.id}><td><strong>{item.documento}</strong><small>Série {item.serie}</small></td><td className="font-mono text-xs">{item.chaveNfe || "Ausente"}{item.keyRecoveredFromEntry && <small className="block font-sans">Localizada na entrada</small>}</td><td>{dateLabel(item.dataEmissao)}</td><td>{branchLabel(branches.get(item.origin))}</td><td>{item.destination ? item.destination.split(", ").map((code) => branchLabel(branches.get(code))).join("; ") : "Não identificado"}</td><td>{money(item.amount)}</td><td>{dateLabel(item.dataEntrada)}</td><td>{item.daysElapsed ?? "—"}</td><td><span className={`transfer-status transfer-status-${item.status === "Concluída" ? "done" : item.status === "Em trânsito" ? "transit" : item.status === "Pendente" ? "overdue" : "divergent"}`}>{item.status}</span></td><td><button type="button" className="toolbox-action" onClick={() => setSelectedId(selectedId === item.id ? "" : item.id)} aria-expanded={selectedId === item.id}>Ver</button>{isOwner && <button type="button" className="toolbox-action ml-2" disabled={exclusionBusy} onClick={() => setToExclude(item)}>Excluir</button>}</td></tr>)}</tbody></table></div><div className="mt-4 flex flex-wrap items-center justify-between gap-3"><span className="toolbox-muted">{visible.length.toLocaleString("pt-BR")} nota(s) · página {Math.min(page, pageCount - 1) + 1} de {pageCount}</span><div className="flex gap-2"><button type="button" className="toolbox-action" disabled={page <= 0} onClick={() => setPage(page - 1)}>Anterior</button><button type="button" className="toolbox-action" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>Próxima</button></div></div></>}
        </section>
        <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) { setSelectedId(""); setDanfePreview(null); setDanfeMessage(null); } }}>
          {selected && <DialogContent showCloseButton={false} style={{ width: "min(96vw, 1600px)", maxWidth: "min(96vw, 1600px)" }} className={`bg-[var(--background)] text-[var(--foreground)] ${danfePreview?.id === selected.id ? "flex h-[96dvh] flex-col overflow-hidden p-3 sm:p-5" : "max-h-[94dvh] overflow-y-auto p-4 sm:p-6"}`}>
            {danfePreview?.id === selected.id ? <>
              <DialogHeader className="text-left"><div className="flex flex-wrap items-center justify-between gap-3"><div><DialogTitle>DANFE · NF {selected.documento}</DialogTitle><DialogDescription className="mt-1">Série {selected.serie} · visualização ampliada</DialogDescription></div><div className="flex flex-wrap gap-2"><button type="button" className="toolbox-action" onClick={() => setDanfePreview(null)}>Voltar aos detalhes</button><button type="button" className="toolbox-action" onClick={() => { if (!openDanfeInNewTab(danfePreview.file)) setDanfeMessage({ id: selected.id, text: "O navegador bloqueou a nova aba. Use Baixar PDF.", error: true }); }}>Abrir em outra aba</button><button type="button" className="toolbox-action" onClick={() => downloadDanfeFile(danfePreview.file, selected.documento)}>Baixar PDF</button><button type="button" className="toolbox-action" onClick={() => { setSelectedId(""); setDanfePreview(null); setDanfeMessage(null); }}>Fechar</button></div></div></DialogHeader>
              {danfeMessage?.id === selected.id && <p className={danfeMessage.error ? "upload-error" : "upload-success"} role="alert">{danfeMessage.text}</p>}
              <DanfePdfPreview file={danfePreview.file} />
            </> : <>
              <DialogHeader className="pr-2 text-left"><div className="flex flex-wrap items-start justify-between gap-3"><div><DialogTitle>Detalhes da transferência</DialogTitle><DialogDescription className="mt-2">Situação: {selected.status} · {branchLabel(branches.get(selected.origin))}</DialogDescription></div><button type="button" className="toolbox-action" onClick={() => { setSelectedId(""); setDanfePreview(null); setDanfeMessage(null); }}>Fechar</button></div></DialogHeader>
              <TransferDetails item={selected} branches={branches} onDanfe={openDanfe}
                danfeBusy={danfeBusy === selected.id} danfeMessage={danfeMessage?.id === selected.id ? danfeMessage : null} />
              {isOwner && <InvoiceApiCheck key={selected.id} item={selected} branches={data.branches} />}
            </>}
          </DialogContent>}
        </Dialog>
        {isOwner && <AlertDialog open={Boolean(toExclude)} onOpenChange={(open) => { if (!open) setToExclude(null); }}>
          <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir esta NF de Transferências?</AlertDialogTitle><AlertDialogDescription>NF {toExclude?.documento} · série {toExclude?.serie} · {branchLabel(branches.get(toExclude?.origin ?? ""))}. Ela sairá da lista, dos indicadores e da exportação de Transferências. A SFT, a Apuração Fiscal e os Cancelamentos não serão alterados. Você poderá restaurar o registro.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={exclusionBusy}>Cancelar</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={exclusionBusy || !toExclude} onClick={() => { if (toExclude) void changeExclusion("exclude", transferExclusionKey(toExclude.output)); }}>Excluir de Transferências</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
        </AlertDialog>}
        {isOwner && <section className="surface-card"><details><summary className="cursor-pointer font-semibold">Registros excluídos · {exclusions.length} · administrador</summary><p className="toolbox-muted mt-3">Estes registros estão ocultos apenas em Transferências. Restaure uma NF para voltar a mostrá-la nos resultados e na exportação.</p>{exclusions.length ? <div className="admin-table-scroll mt-4 max-h-72 overflow-y-auto"><table className="toolbox-table"><thead><tr><th>NF / Série</th><th>Origem</th><th>Emissão</th><th>Excluído em</th><th>Ação</th></tr></thead><tbody>{exclusions.map((item) => <tr key={item.key}><td><strong>{item.documento} / {item.serie}</strong></td><td>{branchLabel(branches.get(item.filial))}</td><td>{dateLabel(item.dataEmissao)}</td><td>{new Date(item.excludedAt).toLocaleString("pt-BR")}</td><td><button type="button" className="toolbox-action" disabled={exclusionBusy} onClick={() => void changeExclusion("restore", item.key)}>Restaurar</button></td></tr>)}</tbody></table></div> : <p className="toolbox-muted mt-3">Nenhum registro excluído.</p>}</details></section>}
        {isOwner && <section className="surface-card"><details><summary className="cursor-pointer font-semibold">Configuração de CFOPs e filiais · administrador</summary><p className="toolbox-muted mt-3">As mudanças de CFOP recalculam automaticamente os meses disponíveis. Filiais desativadas deixam de participar da conciliação, sem apagar seus dados.</p>
          {message && <p className={message.ok ? "upload-success mt-3" : "upload-error mt-3"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
          <div className="mt-4 grid gap-4 lg:grid-cols-2"><div><label className="filter-label" htmlFor="transfer-outgoing">CFOPs de saída</label><textarea id="transfer-outgoing" className="clear-input mt-1 min-h-24 w-full" value={outgoingText} onChange={(event) => setOutgoingText(event.target.value)} /><label className="filter-label mt-3 block" htmlFor="transfer-incoming">CFOPs de entrada</label><textarea id="transfer-incoming" className="clear-input mt-1 min-h-24 w-full" value={incomingText} onChange={(event) => setIncomingText(event.target.value)} /><button type="button" className="primary-button mt-3" disabled={busy} onClick={() => void saveConfig("cfops")}>Salvar CFOPs</button></div>
          <div><p className="filter-label">Cadastro de filiais</p><div className="max-h-44 overflow-y-auto rounded-lg border border-white/15 p-2">{data.branches.map((branch) => <div className="flex items-center justify-between gap-2 py-1" key={branch.code}><span>{branchLabel(branch)} · {branch.active ? "Ativa" : "Inativa"}</span><button type="button" className="toolbox-action" onClick={() => setBranchForm(branch)}>Editar</button></div>)}</div><div className="mt-3 grid grid-cols-2 gap-2"><input className="clear-input" aria-label="Código da filial" placeholder="Código SFT (0106)" value={branchForm.code} onChange={(event) => setBranchForm({ ...branchForm, code: event.target.value })} /><input className="clear-input" aria-label="CNPJ da filial" placeholder="CNPJ" value={branchForm.cnpj} onChange={(event) => setBranchForm({ ...branchForm, cnpj: event.target.value })} /><input className="clear-input" aria-label="Cidade da filial" placeholder="Cidade" value={branchForm.city} onChange={(event) => setBranchForm({ ...branchForm, city: event.target.value })} /><input className="clear-input" aria-label="UF da filial" placeholder="UF" value={branchForm.uf} onChange={(event) => setBranchForm({ ...branchForm, uf: event.target.value })} /><input className="clear-input col-span-2" aria-label="Inscrição estadual da filial" placeholder="Inscrição estadual" value={branchForm.ie} onChange={(event) => setBranchForm({ ...branchForm, ie: event.target.value })} /></div><label className="filter-label mt-2 flex items-center gap-2"><input type="checkbox" checked={branchForm.active} onChange={(event) => setBranchForm({ ...branchForm, active: event.target.checked })} /> Filial ativa</label><button type="button" className="primary-button mt-3" disabled={busy} onClick={() => void saveConfig("branch")}>Salvar filial</button></div></div>
        </details></section>}
        {!isOwner && message && <p className={message.ok ? "upload-success" : "upload-error"} role="alert">{message.text}</p>}
      </>}
    </main>
  </div>;
}

function TransferDetails({ item, branches, onDanfe, danfeBusy, danfeMessage }: {
  item: TransferResult; branches: Map<string, TransferBranch>;
  onDanfe: (item: TransferResult, mode: "view" | "download") => Promise<void>;
  danfeBusy: boolean; danfeMessage: { text: string; error: boolean } | null;
}) {
  return <div className="mt-3 rounded-xl border border-white/15 p-4">
    <p className="section-eyebrow">DETALHES DA CONCILIAÇÃO</p>
    <h4 className="mt-1 text-lg font-semibold">NF {item.documento} · Série {item.serie}</h4>
    <p className="toolbox-muted mt-2">{item.reason}</p>
    <p className="mt-3 break-all font-mono text-xs">Chave: {item.chaveNfe || "Ausente"}</p>
    {item.status !== "Concluída" && (canFetchTransferDanfe(item)
      ? <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="primary-button" disabled={danfeBusy} onClick={() => void onDanfe(item, "view")}>{danfeBusy ? "Consultando…" : "Visualizar DANFE"}</button>
          <button type="button" className="toolbox-action" disabled={danfeBusy} onClick={() => void onDanfe(item, "download")}>Baixar PDF</button>
          <small className="toolbox-muted">A primeira busca por chave pode consumir créditos do Meu Danfe.</small>
        </div>
      : <p className="toolbox-muted mt-3">DANFE indisponível: chave NF-e ausente ou inválida.</p>)}
    {item.status !== "Concluída" && danfeMessage && <p className={danfeMessage.error ? "upload-error mt-3" : "upload-success mt-3"} role={danfeMessage.error ? "alert" : "status"}>{danfeMessage.text}</p>}
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      {([item.output, ...(item.matches.length ? item.matches : [null])] as const).map((doc, index) =>
        <div className="rounded-lg border border-white/10 p-3" key={index}>
          <strong>{index === 0 ? "Saída" : "Entrada"}</strong>
          {doc ? <>
            <p className="toolbox-muted mt-1">{branchLabel(branches.get(doc.filial))} · {money(doc.amount)} · CFOP {doc.transferCfops.join(", ")}</p>
            <p className="toolbox-muted">Emissão: {dateLabel(doc.dataEmissao)}{index === 0 ? ` · Saída: ${dateLabel(doc.dataSaida ?? doc.dataEmissao)}` : ""} · Escriturado: {dateLabel(doc.dataEntrada)}</p>
            <div className="admin-table-scroll mt-2 max-h-52 overflow-y-auto">
              <table className="toolbox-table"><thead><tr><th>Linha SFT</th><th>Item</th><th>CFOP</th><th>Vlr Contábil</th></tr></thead>
                <tbody>{doc.items.map((part) => <tr key={part.id}><td>{part.sourceRow}</td><td>{part.item}</td><td>{part.cfop}</td><td>{money(part.amount)}</td></tr>)}</tbody>
              </table>
            </div>
          </> : <p className="toolbox-muted mt-2">Nenhum registro de entrada localizado na base disponível.</p>}
        </div>)}
    </div>
  </div>;
}

type InvoiceLookup = { kind: InvoiceKind; branch: string; data: InvoiceHeader[]; error?: string };

function InvoiceApiCheck({ item, branches }: { item: TransferResult; branches: TransferBranch[] }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<InvoiceLookup[] | null>(null);
  const origin = branches.find((branch) => branch.code === item.origin);
  const branchName = (code: string) => branchLabel(branches.find((branch) => branch.code === code));
  const normalized = (value: string | undefined) => (value ?? "").replace(/\D/g, "");

  async function lookup(kind: InvoiceKind, branch: string): Promise<InvoiceLookup> {
    try {
      const response = await fetch("/api/invoices/lookup", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, branch, invoice: item.documento, series: item.serie }), credentials: "same-origin" });
      const body = await response.json() as { ok?: boolean; data?: InvoiceHeader[]; error?: string };
      if (!response.ok || !body.ok || !Array.isArray(body.data)) throw new Error(body.error ?? "Consulta indisponível.");
      return { kind, branch, data: body.data };
    } catch (error) { return { kind, branch, data: [], error: error instanceof Error ? error.message : "Consulta indisponível." }; }
  }

  async function check() {
    setBusy(true); setProgress(0); setResults(null);
    try {
      const jobs: { kind: InvoiceKind; branch: string }[] = [
        { kind: "sf2", branch: item.origin },
        ...branches.filter((branch) => branch.active && branch.code !== item.origin).map((branch) => ({ kind: "sf1" as const, branch: branch.code })),
      ];
      const found: InvoiceLookup[] = [];
      for (let index = 0; index < jobs.length; index += 3) {
        const batch = await Promise.all(jobs.slice(index, index + 3).map((job) => lookup(job.kind, job.branch)));
        found.push(...batch); setProgress(found.length);
      }
      setResults(found);
    } finally { setBusy(false); }
  }

  const sf2 = results?.find((result) => result.kind === "sf2");
  const outgoing = sf2?.data.filter((row) => !row.deleted && !row.cancelDate) ?? [];
  const sf2Key = outgoing.find((row) => row.accessKey && row.accessKey === item.chaveNfe)?.accessKey ||
    outgoing.find((row) => row.accessKey && normalized(row.accessKey.slice(6, 20)) === normalized(origin?.cnpj))?.accessKey || "";
  const referenceKey = sf2Key || item.chaveNfe;
  const sf2IssuerMatches = Boolean(sf2Key && normalized(sf2Key.slice(6, 20)) === normalized(origin?.cnpj));
  const inbound = results?.filter((result) => result.kind === "sf1").flatMap((result) => result.data.filter((row) => !row.deleted).map((row) => ({ branch: result.branch, row }))) ?? [];
  const confirmed = inbound.filter(({ row }) => Boolean(referenceKey && row.accessKey === referenceKey && normalized(row.supplierTaxId) === normalized(origin?.cnpj)));
  const errors = results?.filter((result) => result.error) ?? [];

  return <section className="mt-4 rounded-xl border border-white/15 p-4" aria-label="Conferência SF1 e SF2">
    <p className="section-eyebrow">PROTHEUS · SF1 E SF2</p><h4 className="mt-1 text-lg font-semibold">Conferir a transferência na API</h4>
    <p className="toolbox-muted mt-2">Consulta a saída na filial de origem e procura a entrada nas demais filiais. Esta conferência não altera a situação calculada pela SFT.</p>
    <button type="button" className="toolbox-action mt-3" disabled={busy} onClick={() => void check()}>{busy ? `Consultando ${progress} filiais…` : "Conferir SF1/SF2"}</button>
    {results && <div className="mt-4 space-y-2">
      <p><strong>Saída SF2:</strong> {sf2?.error ? sf2.error : outgoing.length ? `${outgoing.length} nota(s) em ${branchName(item.origin)} · chave ${referenceKey || "ausente"} · CNPJ do emitente na chave ${sf2IssuerMatches ? "confere" : "não confirmado"}` : "não localizada na origem"}</p>
      <p><strong>Entrada SF1:</strong> {confirmed.length ? `${confirmed.length} registro(s) com a mesma chave e o CNPJ da origem` : inbound.length ? `${inbound.length} registro(s) com este número e série, mas chave ou CNPJ diferente/ausente; revisar` : "não localizada nas filiais consultadas"}</p>
      {inbound.length > 0 && <div className="admin-table-scroll"><table className="toolbox-table"><thead><tr><th>Filial de entrada</th><th>Escrituração</th><th>Chave</th><th>CNPJ fornecedor</th><th>Valor da NF</th><th>Conferência</th></tr></thead><tbody>{inbound.map(({ branch, row }, index) => {
        const keyMatches = Boolean(referenceKey && row.accessKey && row.accessKey === referenceKey);
        const issuerMatches = Boolean(normalized(origin?.cnpj) && normalized(row.supplierTaxId) === normalized(origin?.cnpj));
        return <tr key={`${branch}-${index}`}><td>{branchName(branch)}</td><td>{row.entryDate || "—"}</td><td className="break-all font-mono text-xs">{row.accessKey || "Ausente"}</td><td>{row.supplierTaxId || "Ausente"}</td><td>{row.totalValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td><td>{keyMatches && issuerMatches ? "Chave e origem conferem" : !keyMatches ? "Chave não confere" : "CNPJ da origem não confere"}</td></tr>;
      })}</tbody></table></div>}
      {errors.length > 0 && <p className="upload-error" role="alert">{errors.length} filial(is) não responderam: {errors.map((result) => `${result.branch}: ${result.error}`).join(" · ")}. A busca pode estar incompleta.</p>}
    </div>}
  </section>;
}

function DanfePdfPreview({ file }: { file: Blob }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState("");

  useEffect(() => {
    let disposed = false;
    let renderTask: RenderTask | null = null;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
        const pdf = await loadingTask.promise;
        if (disposed) return;
        setPageCount(pdf.numPages);
        const pdfPage = await pdf.getPage(page);
        if (disposed || !canvasRef.current) return;
        const naturalWidth = pdfPage.getViewport({ scale: 1 }).width;
        const fitScale = Math.max(0.45, Math.min(2, (window.innerWidth - 150) / naturalWidth));
        const viewport = pdfPage.getViewport({ scale: fitScale * zoom });
        const canvas = canvasRef.current;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas indisponível.");
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.ceil(viewport.width * ratio);
        canvas.height = Math.ceil(viewport.height * ratio);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        renderTask = pdfPage.render({ canvas, canvasContext: context, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
        await renderTask.promise;
        if (!disposed) setError("");
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : "Não foi possível mostrar a prévia do PDF.");
      }
    })();
    return () => { disposed = true; renderTask?.cancel(); void loadingTask?.destroy(); };
  }, [file, page, zoom]);

  return <div className="mt-1 flex min-h-0 flex-1 flex-col rounded-lg border border-white/15 p-2 sm:p-3" aria-label="Visualização do DANFE">
    {error ? <p className="upload-error" role="alert">Prévia indisponível: {error}. Use Baixar PDF.</p> : !pageCount && <p className="toolbox-muted">Carregando prévia do DANFE…</p>}
    <div className="mb-2 flex flex-wrap items-center gap-2">
      {pageCount > 1 && <><button type="button" className="toolbox-action" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page} de {pageCount}</span><button type="button" className="toolbox-action" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>Próxima</button></>}
      <button type="button" className="toolbox-action" disabled={zoom <= 0.75} onClick={() => setZoom((value) => Math.max(0.75, value - 0.25))} aria-label="Diminuir DANFE">−</button>
      <span>{Math.round(zoom * 100)}%</span>
      <button type="button" className="toolbox-action" disabled={zoom >= 1.5} onClick={() => setZoom((value) => Math.min(1.5, value + 0.25))} aria-label="Ampliar DANFE">+</button>
    </div>
    <div className="min-h-0 flex-1 overflow-auto rounded bg-white"><canvas ref={canvasRef} className="mx-auto block max-w-none bg-white" aria-label={`Página ${page} do DANFE`} /></div>
  </div>;
}

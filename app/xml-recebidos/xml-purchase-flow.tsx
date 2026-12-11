"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BRANCH_NAMES, type XmlFlowRole } from "@/lib/portal-access";
import { XML_FLOW_START } from "@/lib/xml-flow-period";

type Order = { number: string; supplierName: string; supplierCnpj: string; approvalStatus: string; status: string; total: number | null;
  openValue?: number | null; issueDate?: string; checkedAt?: string; linkedBy?: string; lastCheckError?: string };
type Link = Order & { orders?: Order[]; observation?: string };
type AvailableOrders = { orders: Order[]; page: number; totalPages: number; totalItems: number };
type Row = { id: string; kind: "nfe" | "nfse" | "fatura"; branch: string; accessKey: string; supplierName: string | null; supplierCnpj: string | null;
  invoiceNumber: string | null; issueDate: string | null; dueDate?: string | null; fileName?: string | null; amountCents: number | null; hasFullXml: number;
  purchase: string | null; bookkeeping: string | null; refusal: string | null; nonRealized: string | null; stage: "awaiting" | "fiscal" | "completed" | "rejected" };
type FaturaSupplier = { name: string; cnpj: string; code?: string; store?: string };
type Bookkeeping = { status?: string; entryDate?: string; checkedAt?: string; detail?: string };
type Refusal = { reason: string; rejectedBy: string; rejectedAt: string; orderNumbers: string[] };
type NonRealized = { protocol: string; at: string; justification: string; registeredBy?: string };

const money = (value: number | null | undefined) => value == null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const approval = (value: string) => value === "L" ? "Aprovado" : value === "B" ? "Em aprovação" : value === "R" ? "Reprovado" : "Aprovação não informada";
const stageLabel = { awaiting: "Aguardando pedido", fiscal: "Aguardando escrituração", completed: "Concluídas", rejected: "Operação não realizada" };
const branchLabel = (code: string) => {
  const name = code === "0101" ? "Matriz (Curitiba)" : BRANCH_NAMES[code];
  return name ? `${code} · ${name}` : code;
};
const checkedTime = (value?: string) => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—";
function brazilDate(value?: string | null): string {
  if (!value) return "—";
  const match = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(value);
  if (!match) return value;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
    ? `${match[3]}/${match[2]}/${match[1]}` : value;
}
function nfeSeries(accessKey: string): string | null {
  if (!/^\d{44}$/.test(accessKey) || accessKey.slice(20, 22) !== "55") return null;
  return String(Number(accessKey.slice(22, 25)));
}
function parse<T>(value: string | null): T | null { try { return value ? JSON.parse(value) as T : null; } catch { return null; } }
const ordersFromLink = (link: Link | null): Order[] => link ? (link.orders?.length ? link.orders : [link]) : [];
const availableCents = (orders: Order[]): number | null => orders.some((order) => order.openValue == null || !Number.isFinite(order.openValue))
  ? null : orders.reduce((sum, order) => sum + Math.round((order.openValue ?? 0) * 100), 0);
const selectable = (order: Order) => (order.status === "OPEN" || order.status === "PARTIAL") && (order.approvalStatus === "L" || order.approvalStatus === "B") && order.openValue != null;
const exactBalanceMatch = (order: Order, invoiceCents: number | null | undefined) =>
  invoiceCents != null && invoiceCents > 0 && selectable(order) && Number.isFinite(order.openValue) &&
  Math.round(order.openValue! * 100) === invoiceCents;
function currencyCents(input: string): number | null {
  const raw = input.trim().replace(/\s/g, "");
  const decimal = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw) ? raw.replace(/\./g, "").replace(",", ".")
    : /^\d+(?:[.,]\d{1,2})?$/.test(raw) ? raw.replace(",", ".") : null;
  if (decimal === null) return null;
  const [whole, fraction = ""] = decimal.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function XmlPurchaseFlow({ role, owner = false, allowedBranches = null }: { role: XmlFlowRole; owner?: boolean; allowedBranches?: string[] | null }) {
  const [stage, setStage] = useState<Row["stage"]>(role === "fiscal" ? "fiscal" : "awaiting");
  const [bookkeepingView, setBookkeepingView] = useState<"booked" | "review">("booked");
  const [branch, setBranch] = useState("");
  const [search, setSearch] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [xmlType, setXmlType] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [approvalFilter, setApprovalFilter] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadedQuery, setLoadedQuery] = useState("");
  const loadedQueryRef = useRef("");
  const [selected, setSelected] = useState<Row | null>(null);
  const [number, setNumber] = useState("");
  const [observation, setObservation] = useState("");
  const [preview, setPreview] = useState<Order | null>(null);
  const [selectedOrders, setSelectedOrders] = useState<Order[]>([]);
  const [available, setAvailable] = useState<AvailableOrders | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [successProofId, setSuccessProofId] = useState("");
  const [copyNotice, setCopyNotice] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [manifestRow, setManifestRow] = useState<Row | null>(null);
  const [manifestReason, setManifestReason] = useState("");
  const [manifestConfirmed, setManifestConfirmed] = useState(false);
  const [faturaOpen, setFaturaOpen] = useState(false);
  const [faturaBranch, setFaturaBranch] = useState("");
  const [faturaCnpj, setFaturaCnpj] = useState("");
  const [faturaNumber, setFaturaNumber] = useState("");
  const [faturaAmount, setFaturaAmount] = useState("");
  const [faturaIssueDate, setFaturaIssueDate] = useState("");
  const [faturaDueDate, setFaturaDueDate] = useState("");
  const [faturaFile, setFaturaFile] = useState<File | null>(null);
  const [faturaObservation, setFaturaObservation] = useState("");
  const [faturaSupplier, setFaturaSupplier] = useState<FaturaSupplier | null>(null);
  const [faturaSupplierBusy, setFaturaSupplierBusy] = useState(false);
  const [faturaSupplierError, setFaturaSupplierError] = useState("");
  const [faturaBusy, setFaturaBusy] = useState(false);
  const [faturaError, setFaturaError] = useState("");
  const [lastLoaded, setLastLoaded] = useState("");
  const [syncError, setSyncError] = useState(false);
  const branchOptions = useMemo(() => Object.keys(BRANCH_NAMES).filter((code) => allowedBranches === null || allowedBranches.includes(code)), [allowedBranches]);
  const selectedId = selected?.id;
  const requestRef = useRef<{ key: string; controller: AbortController } | null>(null);
  const requestTokenRef = useRef(0);
  const queryString = useMemo(() => {
    const query = new URLSearchParams({ stage, page: String(page) });
    if (stage === "completed") query.set("bookkeeping", bookkeepingView);
    if (branch) query.set("branch", branch);
    if (submitted) query.set("search", submitted);
    if (dateFrom) query.set("from", dateFrom);
    if (dateTo) query.set("to", dateTo);
    if (xmlType) query.set("xml", xmlType);
    if (documentType) query.set("type", documentType);
    if (approvalFilter && (stage === "fiscal" || stage === "completed")) query.set("approval", approvalFilter);
    return query.toString();
  }, [branch, submitted, dateFrom, dateTo, xmlType, documentType, approvalFilter, bookkeepingView, stage, page]);

  const load = useCallback(async (silent = false, force = false) => {
    if (!force && requestRef.current?.key === queryString) return;
    requestRef.current?.controller.abort();
    const controller = new AbortController();
    requestRef.current = { key: queryString, controller };
    const token = ++requestTokenRef.current;
    if (!silent) { setLoading(true); setError(""); }
    try {
      const response = await fetch(`/api/xml-recebidos/fluxo?${queryString}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json() as { records: Row[]; hasMore: boolean; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar as notas.");
      if (token !== requestTokenRef.current) return;
      setRows(data.records); setHasMore(data.hasMore); loadedQueryRef.current = queryString; setLoadedQuery(queryString);
      setLastLoaded(new Date().toISOString()); setSyncError(false); setError("");
    } catch (cause) {
      if (token !== requestTokenRef.current || controller.signal.aborted) return;
      setSyncError(true);
      if (!silent || loadedQueryRef.current !== queryString) setError(cause instanceof Error ? cause.message : "Falha na consulta.");
    } finally {
      if (token === requestTokenRef.current) { requestRef.current = null; setLoading(false); }
    }
  }, [queryString]);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); }, [load]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(true); }, 60_000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!selectedId) return;
    let inFlight = false;
    let canceled = false;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible" || inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`/api/xml-recebidos/fluxo?id=${encodeURIComponent(selectedId)}`, { cache: "no-store" });
        if (!response.ok || canceled) return;
        const data = await response.json() as { record: Row };
        setSelected((current) => current?.id === data.record.id ? data.record : current);
      } catch { /* A próxima consulta tentará novamente. */ }
      finally { inFlight = false; }
    }, 60_000);
    return () => { canceled = true; clearInterval(timer); };
  }, [selectedId]);
  useEffect(() => {
    if (!faturaOpen || !faturaBranch || faturaCnpj.length !== 14) {
      setFaturaSupplierBusy(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setFaturaSupplierBusy(true);
      setFaturaSupplierError("");
      try {
        const query = new URLSearchParams({ branch: faturaBranch, cnpj: faturaCnpj });
        const response = await fetch(`/api/central-de-notas/faturas/supplier?${query}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json() as { supplier?: FaturaSupplier; error?: string };
        if (!response.ok || !data.supplier) throw new Error(data.error ?? "Fornecedor não encontrado nesta filial.");
        if (data.supplier.cnpj.replace(/\D/g, "") !== faturaCnpj) throw new Error("A API retornou outro fornecedor. Confira o CNPJ.");
        setFaturaSupplier(data.supplier);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setFaturaSupplier(null);
        setFaturaSupplierError(cause instanceof Error ? cause.message : "Falha na consulta ao fornecedor.");
      } finally { if (!controller.signal.aborted) setFaturaSupplierBusy(false); }
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [faturaOpen, faturaBranch, faturaCnpj]);
  const visibleRows = loadedQuery === queryString ? rows : [];
  const visibleHasMore = loadedQuery === queryString && hasMore;

  function choose(row: Row) { const link = parse<Link>(row.purchase); setSelected(row); setSelectedOrders(ordersFromLink(link)); setNumber(""); setObservation(link?.observation ?? ""); setPreview(null); setAvailable(null); setRejectOpen(false); setRejectReason(""); setError(""); setMessage(""); setCopyNotice(""); }
  function openFatura() {
    setFaturaBranch(branchOptions.includes(branch) ? branch : branchOptions.length === 1 ? branchOptions[0] : "");
    setFaturaCnpj(""); setFaturaNumber(""); setFaturaAmount(""); setFaturaIssueDate(""); setFaturaDueDate("");
    setFaturaFile(null); setFaturaObservation(""); setFaturaSupplier(null); setFaturaSupplierError(""); setFaturaError("");
    setFaturaOpen(true);
  }
  async function createFatura(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (faturaBusy) return;
    const amountCents = currencyCents(faturaAmount);
    const supplierMatchesInput = faturaSupplier?.cnpj.replace(/\D/g, "") === faturaCnpj;
    if (!faturaBranch || !branchOptions.includes(faturaBranch) || !supplierMatchesInput || !/^[A-Za-z0-9._/-]{1,20}$/.test(faturaNumber.trim()) || !amountCents ||
      !faturaIssueDate || !faturaDueDate || !faturaFile) {
      setFaturaError("Preencha filial, número, fornecedor confirmado, valor, datas e anexo da fatura."); return;
    }
    if (faturaDueDate < faturaIssueDate) { setFaturaError("O vencimento deve ser igual ou posterior à emissão."); return; }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(faturaFile.type) || faturaFile.size > 10 * 1024 * 1024) {
      setFaturaError("Anexe um PDF, JPG, PNG ou WebP de até 10 MB."); return;
    }
    setFaturaBusy(true); setFaturaError("");
    try {
      const body = new FormData();
      body.set("branch", faturaBranch); body.set("cnpj", faturaCnpj); body.set("invoiceNumber", faturaNumber.trim());
      body.set("amountCents", String(amountCents)); body.set("issueDate", faturaIssueDate); body.set("dueDate", faturaDueDate);
      body.set("observation", faturaObservation.trim()); body.set("file", faturaFile);
      const response = await fetch("/api/central-de-notas/faturas", { method: "POST", body });
      const data = await response.json() as { fatura?: { id?: string }; error?: string };
      if (!response.ok || !data.fatura?.id) throw new Error(data.error ?? "Não foi possível cadastrar a fatura.");
      let record: Row | undefined;
      const detail = await fetch(`/api/xml-recebidos/fluxo?id=${encodeURIComponent(data.fatura.id)}`, { cache: "no-store" });
      if (detail.ok) record = (await detail.json() as { record?: Row }).record;
      setFaturaOpen(false); setStage("awaiting"); setPage(1); setDocumentType("fatura"); setBranch(faturaBranch);
      setSearch(""); setSubmitted(""); setDateFrom(""); setDateTo(""); setXmlType("");
      if (record) { choose(record); setObservation(faturaObservation.trim()); }
      setMessage(role === "fiscal" && !owner ? "Fatura cadastrada. Ela aguarda o vínculo do pedido pelo setor responsável." :
        "Fatura cadastrada. Confira e vincule os pedidos para enviar ao fiscal.");
    } catch (cause) { setFaturaError(cause instanceof Error ? cause.message : "Falha ao cadastrar a fatura."); }
    finally { setFaturaBusy(false); }
  }
  async function registerManifest() {
    if (!manifestRow || busy || !manifestConfirmed || Array.from(manifestReason.trim()).length < 15) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/central-de-notas/operacao-nao-realizada", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: manifestRow.id, justification: manifestReason.trim(), confirmed: true }),
      });
      const data = await response.json() as { protocol?: string; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Não foi possível registrar a manifestação.");
      setMessage(`Operação não realizada registrada na SEFAZ. Protocolo ${data.protocol}. Consulte a etapa “Operação não realizada” para baixar o comprovante.`);
      setSuccessProofId(manifestRow.id);
      setManifestRow(null); setManifestReason(""); setManifestConfirmed(false); setSelected(null);
      await load(false, true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha no registro da manifestação."); }
    finally { setBusy(false); }
  }
  function addOrder(order: Order) {
    if (!selectable(order)) { setError("Este pedido não tem saldo disponível ou sua situação não permite vínculo."); return; }
    setSelectedOrders((current) => current.some((item) => Number(item.number) === Number(order.number)) ? current : [...current, order]);
    setPreview(null); setError("");
  }
  async function copyValue(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      const notice = `${label} copiado.`;
      setCopyNotice(notice);
      window.setTimeout(() => setCopyNotice((current) => current === notice ? "" : current), 2500);
    } catch { setCopyNotice(`Não foi possível copiar ${label.toLowerCase()}.`); }
  }
  async function searchAvailable(page = 1) {
    if (!selected || busy) return;
    setBusy(true); setError(""); setPreview(null);
    try {
      const response = await fetch(selected.kind === "fatura" ? "/api/central-de-notas/faturas/pedidos" : "/api/xml-recebidos/fluxo", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selected.id, action: "list", page }) });
      const data = await response.json() as AvailableOrders & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Não foi possível buscar os pedidos.");
      setAvailable((current) => page === 1 ? data : { ...data, orders: [...(current?.orders ?? []), ...data.orders] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na busca de pedidos."); }
    finally { setBusy(false); }
  }
  async function act(action: "preview" | "link" | "refresh" | "reject", chosenNumber?: string) {
    if (!selected) return;
    if (chosenNumber) setNumber(chosenNumber);
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(selected.kind === "fatura" ? "/api/central-de-notas/faturas/pedidos" : "/api/xml-recebidos/fluxo", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selected.id, number: chosenNumber ?? number, numbers: action === "link" ? selectedOrders.map((order) => order.number) : undefined, observation: action === "link" ? observation.trim() : undefined, reason: action === "reject" ? rejectReason.trim() : undefined, action }) });
      const data = await response.json() as { order: Order | Link; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Não foi possível consultar o pedido.");
      if (action === "preview") setPreview(data.order as Order);
      else if (action === "refresh") { setSelected((current) => current ? { ...current, purchase: JSON.stringify(data.order) } : current); setSelectedOrders(ordersFromLink(data.order as Link)); setMessage("Pedidos conferidos no Protheus."); await load(false, true); }
      else { setPreview(null); setSelected(null); setRejectOpen(false); setRejectReason(""); setMessage(action === "reject" ? `Recusa registrada. A ${selected.kind === "fatura" ? "fatura" : "nota"} voltou para Aguardando pedido com a justificativa em destaque.` : `Pedidos vinculados. A ${selected.kind === "fatura" ? "fatura" : "nota"} está aguardando escrituração.`); await load(false, true); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na operação."); }
    finally { setBusy(false); }
  }
  const linked = selected ? parse<Link>(selected.purchase) : null;
  const selectedBalance = availableCents(selectedOrders);
  const invoiceCents = selected?.amountCents;
  const matchingAvailableCount = available?.orders.filter((order) => exactBalanceMatch(order, invoiceCents)).length ?? 0;
  const displayedAvailableOrders = available ? [...available.orders].sort((left, right) =>
    Number(exactBalanceMatch(right, invoiceCents)) - Number(exactBalanceMatch(left, invoiceCents))) : [];
  const canLink = selectedOrders.length > 0 && selectedOrders.length <= 10 && selectedOrders.every(selectable) && selectedBalance != null &&
    invoiceCents != null && invoiceCents > 0 && selectedBalance >= invoiceCents;
  const booked = selected ? parse<Bookkeeping>(selected.bookkeeping) : null;
  const refusal = selected ? parse<Refusal>(selected.refusal) : null;
  const nonRealized = selected ? parse<NonRealized>(selected.nonRealized) : null;
  const selectedSeries = selected?.kind === "nfe" ? nfeSeries(selected.accessKey) : null;
  const supplierCnpj = selected?.supplierCnpj || (selected?.kind === "nfe" ? selected.accessKey.slice(6, 20) : null);
  const documentLabel = selected?.kind === "fatura" ? "fatura" : "nota";
  return <div className="xml-flow">
    <header className="xml-flow-hero"><div><span className="xml-flow-kicker">CENTRAL DE NOTAS</span><h2>Documentos recebidos</h2>
      <p>Acompanhe NF-e, NFS-e e faturas desde o vínculo com o pedido até o lançamento no Protheus.</p></div>
      <div className="xml-flow-info"><strong>Desde 15/11/2026</strong><span>NF-e, NFS-e e faturas</span></div></header>
    <div className="xml-flow-stages" role="tablist" aria-label="Etapas do fluxo">{(["awaiting", "fiscal", "completed", "rejected"] as const).map((item) =>
      <button type="button" key={item} role="tab" aria-selected={stage === item} onClick={() => { setStage(item); setPage(1); }}><strong>{stageLabel[item]}</strong><small>{item === "awaiting" ? "Vincular pedido" : item === "fiscal" ? "Com o fiscal" : item === "completed" ? "Escrituradas" : "Manifestadas na SEFAZ"}</small></button>)}</div>
    <form className="xml-flow-filters" onSubmit={(event) => { event.preventDefault(); setSubmitted(search.trim()); setPage(1); }}>
      <div className="xml-flow-filter-heading"><h3>Filtrar documentos</h3><span>Somente emissões desde 15/11/2026</span></div>
      <label>Documento<select value={documentType} onChange={(event) => { setDocumentType(event.target.value); if (event.target.value === "fatura") setXmlType(""); setPage(1); }}><option value="">Todos os documentos</option><option value="nfe">NF-e</option><option value="nfse">NFS-e</option><option value="fatura">Fatura</option></select></label>
      <label>Filial<select value={branch} onChange={(event) => { setBranch(event.target.value); setPage(1); }}><option value="">Todas</option>{Object.keys(BRANCH_NAMES).map((code) => <option key={code} value={code}>{branchLabel(code)}</option>)}</select></label>
      <label>Buscar documento, chave, fornecedor ou pedido<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Digite para localizar" maxLength={80} /></label>
      <label>Emissão de<input type="date" value={dateFrom} min={XML_FLOW_START} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} /></label>
      <label>Emissão até<input type="date" value={dateTo} min={dateFrom || XML_FLOW_START} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} /></label>
      {documentType !== "fatura" && <label>XML<select value={xmlType} onChange={(event) => { setXmlType(event.target.value); setPage(1); }}><option value="">Todos</option><option value="full">Completo</option><option value="summary">Somente resumo</option></select></label>}
      {(stage === "fiscal" || stage === "completed") && <label>Aprovação<select value={approvalFilter} onChange={(event) => { setApprovalFilter(event.target.value); setPage(1); }}><option value="">Todas</option><option value="L">Aprovado</option><option value="B">Em aprovação</option><option value="R">Reprovado</option><option value="unknown">Não informada</option></select></label>}
      <div className="xml-flow-filter-actions"><button type="submit">Pesquisar</button><button type="button" className="xml-flow-clear" onClick={() => { setBranch(""); setSearch(""); setSubmitted(""); setDateFrom(""); setDateTo(""); setXmlType(""); setDocumentType(""); setApprovalFilter(""); setPage(1); }}>Limpar</button>{stage === "awaiting" && <button type="button" className="xml-flow-insert-fatura" disabled={!branchOptions.length} onClick={openFatura}>Inserir fatura</button>}</div></form>
    {message && <p className="xml-flow-success" role="status">{message} {successProofId && <a href={`/api/central-de-notas/comprovante?id=${encodeURIComponent(successProofId)}`}>Baixar comprovante em PDF</a>}</p>}
    {error && <p className="xml-flow-error" role="alert">{error} <button type="button" onClick={() => void load()}>Tentar novamente</button></p>}
    <section className="xml-flow-panel"><div className="xml-flow-panel-head"><h3>{stage === "completed" && bookkeepingView === "review" ? "Pendências SF1" : stageLabel[stage]}</h3><span>{loadedQuery !== queryString ? "Carregando esta fila" : `${visibleRows.length} nesta página${visibleHasMore ? " · há mais notas" : ""}`} · {syncError ? "Atualização temporariamente indisponível" : `Tela atualizada ${checkedTime(lastLoaded)}`}</span></div>
      {stage === "completed" && <div className="xml-flow-bookkeeping-tabs" role="group" aria-label="Situação da escrituração"><button type="button" aria-pressed={bookkeepingView === "booked"} onClick={() => { setBookkeepingView("booked"); setPage(1); }}>Escrituradas</button><button type="button" aria-pressed={bookkeepingView === "review"} onClick={() => { setBookkeepingView("review"); setPage(1); }}>Pendências SF1</button>{bookkeepingView === "review" && <span>Documentos com divergência na conferência; cada nota permanece na sua etapa de trabalho.</span>}</div>}
      <div className="xml-flow-overflow"><table><thead><tr><th>Documento / filial</th><th>Fornecedor</th><th>Emissão</th><th>Valor</th><th>Pedido de compra</th><th>Aprovação</th><th>Situação</th><th>Ação</th></tr></thead><tbody>
        {visibleRows.map((row) => { const order = parse<Link>(row.purchase); const check = parse<Bookkeeping>(row.bookkeeping); const returned = parse<Refusal>(row.refusal); const manifestation = parse<NonRealized>(row.nonRealized);
          return <tr key={row.id} className={`xml-flow-row-${row.kind}`} onClick={() => choose(row)}><td><button type="button" className="xml-flow-note-trigger" onClick={(event) => { event.stopPropagation(); choose(row); }} aria-label={`Abrir ${row.kind === "fatura" ? "fatura" : row.kind === "nfse" ? "NFS-e" : "NF-e"} ${row.invoiceNumber ?? "sem número"}`}><span className={`xml-flow-kind xml-flow-kind-${row.kind}`}>{row.kind === "fatura" ? "Fatura" : row.kind === "nfse" ? "NFS-e" : "NF-e"}</span> <strong>{row.invoiceNumber ?? "—"}</strong><small>{branchLabel(row.branch)} · {row.kind === "fatura" ? "Fatura anexada" : row.hasFullXml ? "XML completo" : "Resumo"}</small></button></td>
            <td>{row.supplierName ?? row.supplierCnpj ?? "Não identificado"}</td><td>{brazilDate(row.issueDate)}</td><td>{money(row.amountCents == null ? null : row.amountCents / 100)}</td>
            <td>{order ? ordersFromLink(order).map((item) => item.number).join(", ") : "Não vinculado"}{order?.observation && <small className="xml-flow-observation-indicator">Com observações</small>}</td><td><span className={`xml-flow-badge xml-flow-signal approval-${order?.approvalStatus ?? "none"}`}>{order ? approval(order.approvalStatus) : "—"}</span></td>
            <td>{manifestation ? <span className="xml-flow-badge pending">Operação não realizada</span> : returned && !order ? <span className="xml-flow-badge pending">Devolvida pelo fiscal</span> : check?.status === "booked" ? <span className="xml-flow-badge done">Escriturada{check.entryDate ? ` · ${brazilDate(check.entryDate)}` : ""}</span> : check?.status === "review" ? <span className="xml-flow-badge review">Conferir SF1</span> : check?.status === "unbooked" ? <span className="xml-flow-badge pending">Não escriturada</span> : <span className="xml-flow-badge approval-none">Aguardando conferência</span>}{check?.status === "review" && <><small className="xml-flow-review-detail">{check.detail?.trim() || "Confira os dados da nota no Protheus."}</small>{stage === "completed" && bookkeepingView === "review" && <small className="xml-flow-review-detail">Etapa: {stageLabel[row.stage]}</small>}</>}</td>
            <td>{manifestation ? <a className="xml-flow-open" href={`/api/central-de-notas/comprovante?id=${encodeURIComponent(row.id)}`} onClick={(event) => event.stopPropagation()}>Comprovante</a> : row.stage === "awaiting" && row.kind === "nfe" && (owner || role !== "fiscal") ? <button type="button" className="xml-flow-line-refuse" title="Recusar NF-e ao fornecedor" onClick={(event) => { event.stopPropagation(); setManifestRow(row); setManifestReason(""); setManifestConfirmed(false); setError(""); }}><span aria-hidden="true">×</span> Recusar NF-e</button> : null}</td></tr>; })}
        {!loading && loadedQuery === queryString && !visibleRows.length && <tr><td colSpan={8} className="xml-flow-empty">{stage === "completed" && bookkeepingView === "review" ? "Nenhuma pendência SF1 para os filtros escolhidos." : "Nenhum documento nesta etapa para os filtros escolhidos."}</td></tr>}
      </tbody></table></div>{loading && <p className="xml-flow-loading">Consultando documentos…</p>}
      <div className="xml-flow-pages"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page}</span><button type="button" disabled={!visibleHasMore} onClick={() => setPage(page + 1)}>Próxima</button></div>
    </section>
    {faturaOpen && <div className="xml-flow-overlay" role="presentation"><div className="xml-flow-dialog xml-flow-fatura-dialog" role="dialog" aria-modal="true" aria-labelledby="xml-flow-fatura-title">
      <div className="xml-flow-dialog-head"><div><span className="xml-flow-kind xml-flow-kind-fatura">Fatura</span><h3 id="xml-flow-fatura-title">Inserir fatura</h3><p>Cadastre o documento e anexe a fatura para acompanhar o lançamento.</p></div><button type="button" disabled={faturaBusy} onClick={() => setFaturaOpen(false)}>Fechar</button></div>
      <form className="xml-flow-fatura-form" onSubmit={(event) => void createFatura(event)}>
        <div className="xml-flow-fatura-grid">
          <label>Filial <span aria-hidden="true">*</span><select required value={faturaBranch} onChange={(event) => { setFaturaBranch(event.target.value); setFaturaSupplier(null); setFaturaSupplierError(""); }}><option value="">Selecione a filial</option>{branchOptions.map((code) => <option key={code} value={code}>{branchLabel(code)}</option>)}</select></label>
          <label>Número da fatura <span aria-hidden="true">*</span><input required value={faturaNumber} onChange={(event) => setFaturaNumber(event.target.value)} maxLength={20} pattern="[A-Za-z0-9._/\-]{1,20}" placeholder="Ex.: FAT-001234" autoComplete="off" /></label>
          <label className="xml-flow-fatura-cnpj">CNPJ do fornecedor <span aria-hidden="true">*</span><input required inputMode="numeric" value={faturaCnpj} onChange={(event) => { setFaturaCnpj(event.target.value.replace(/\D/g, "").slice(0, 14)); setFaturaSupplier(null); setFaturaSupplierError(""); }} minLength={14} maxLength={14} placeholder="Digite os 14 números" autoComplete="off" />
            {faturaSupplierBusy ? <small role="status">Consultando fornecedor no Protheus…</small> : faturaSupplier ? <small className="xml-flow-fatura-found" role="status">Fornecedor encontrado: <strong>{faturaSupplier.name}</strong></small> : faturaSupplierError ? <small className="xml-flow-fatura-not-found" role="alert">{faturaSupplierError}</small> : <small>O fornecedor será identificado automaticamente pelo CNPJ e filial.</small>}
          </label>
          <label>Valor da fatura (R$) <span aria-hidden="true">*</span><input required inputMode="decimal" value={faturaAmount} onChange={(event) => setFaturaAmount(event.target.value)} placeholder="Ex.: 1.250,00" autoComplete="off" /></label>
          <label>Emissão <span aria-hidden="true">*</span><input required type="date" min={XML_FLOW_START} value={faturaIssueDate} max={faturaDueDate || undefined} onChange={(event) => setFaturaIssueDate(event.target.value)} /></label>
          <label>Vencimento <span aria-hidden="true">*</span><input required type="date" min={faturaIssueDate || XML_FLOW_START} value={faturaDueDate} onChange={(event) => setFaturaDueDate(event.target.value)} /></label>
          <label className="xml-flow-fatura-full">Anexo da fatura <span aria-hidden="true">*</span><input required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => setFaturaFile(event.target.files?.[0] ?? null)} /><small>PDF ou imagem (JPG, PNG ou WebP), até 10 MB.</small></label>
          <label className="xml-flow-fatura-full">Observações <small>(opcional)</small><textarea value={faturaObservation} onChange={(event) => setFaturaObservation(event.target.value)} maxLength={1000} rows={3} placeholder="Informações úteis para o vínculo do pedido e o fiscal" /></label>
        </div>
        {faturaError && <p className="xml-flow-error" role="alert">{faturaError}</p>}
        <div className="xml-flow-fatura-actions"><button type="button" disabled={faturaBusy} onClick={() => setFaturaOpen(false)}>Cancelar</button><button type="submit" disabled={faturaBusy || !faturaSupplier || faturaSupplierBusy || faturaSupplier.cnpj.replace(/\D/g, "") !== faturaCnpj}>{faturaBusy ? "Cadastrando fatura…" : role === "fiscal" && !owner ? "Cadastrar fatura" : "Cadastrar e escolher pedidos"}</button></div>
        <p className="xml-flow-fatura-help">{role === "fiscal" && !owner ? "A fatura ficará em Aguardando pedido para o setor responsável vinculá-la." : "Após o cadastro, selecione os pedidos disponíveis. A fatura permanece em Aguardando pedido até o envio ao fiscal."}</p>
      </form>
    </div></div>}
    {selected && <div className="xml-flow-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><div className="xml-flow-dialog" role="dialog" aria-modal="true" aria-label="Vínculo do pedido de compra">
      <div className="xml-flow-dialog-head"><div><span className={`xml-flow-kind xml-flow-kind-${selected.kind}`}>{selected.kind === "fatura" ? "Fatura" : selected.kind === "nfse" ? "NFS-e" : "NF-e"}</span><h3>{selected.kind === "fatura" ? "Fatura" : "Nota"} {selected.invoiceNumber}{selectedSeries !== null ? ` · Série ${selectedSeries}` : ""}</h3><p>Filial {branchLabel(selected.branch)} · Emissão {brazilDate(selected.issueDate)}{selected.kind === "fatura" && selected.dueDate ? ` · Vencimento ${brazilDate(selected.dueDate)}` : ""}</p></div><button type="button" onClick={() => setSelected(null)}>Fechar</button></div>
      <div className="xml-flow-invoice-summary">
        <div><span>Fornecedor</span><strong>{selected.supplierName ?? "Não identificado"}</strong><div className="xml-flow-copy-row"><small><b>CNPJ:</b> {supplierCnpj ?? "Não informado"}</small>{supplierCnpj && <button type="button" className="xml-flow-copy-button" onClick={() => void copyValue(supplierCnpj, "CNPJ")}>Copiar CNPJ</button>}</div></div>
        <div><span>Valor da {selected.kind === "fatura" ? "fatura" : "nota"}</span><strong>{money(selected.amountCents == null ? null : selected.amountCents / 100)}</strong></div>
        <div><span>{selected.kind === "fatura" ? "Lançamento" : "Escrituração"}</span><strong>{booked?.status === "booked" ? "Escriturada" : booked?.status === "review" ? "Conferir na SF1" : booked?.status === "unbooked" ? "Não escriturada" : "Aguardando conferência"}</strong>{booked?.entryDate && <small>Entrada {brazilDate(booked.entryDate)}</small>}</div>
      </div>
      {booked?.status === "review" && <div className="xml-flow-bookkeeping-review" role="note"><strong>Pendência na conferência SF1</strong><p>{booked.detail?.trim() || "Confira os dados da nota no Protheus."}</p></div>}
      {selected.kind !== "fatura" && <div className="xml-flow-key xml-flow-copy-row"><strong>Chave:</strong> <code>{selected.accessKey}</code><button type="button" className="xml-flow-copy-button" onClick={() => void copyValue(selected.accessKey, "Chave")}>Copiar chave</button></div>}
      {copyNotice && <p className="xml-flow-copy-notice" role="status" aria-live="polite">{copyNotice}</p>}
      {linked && <p className="xml-flow-linked"><strong>{ordersFromLink(linked).length} pedido(s) vinculado(s): {ordersFromLink(linked).map((order) => order.number).join(", ")}</strong> · <span className={`xml-flow-badge xml-flow-signal approval-${linked.approvalStatus}`}>{approval(linked.approvalStatus)}</span> · conferidos {checkedTime(linked.checkedAt)}</p>}
      {linked?.observation && <div className="xml-flow-observation" role="note"><strong>Observações para o fiscal</strong><p>{linked.observation}</p><small>Informadas por {linked.linkedBy} ao vincular os pedidos.</small></div>}
      {nonRealized && <div className="xml-flow-refusal-alert" role="status"><strong>Operação não realizada · protocolo {nonRealized.protocol}</strong><p>{nonRealized.justification}</p><small>Registrada {checkedTime(nonRealized.at)}{nonRealized.registeredBy ? ` por ${nonRealized.registeredBy}` : ""}. Esta NF-e não pode ser enviada ao fiscal por esta Central.</small><p><a href={`/api/central-de-notas/comprovante?id=${encodeURIComponent(selected.id)}`}>Baixar comprovante em PDF</a></p></div>}
      {selected.stage === "awaiting" && refusal && <div className="xml-flow-refusal-alert" role="alert"><strong>Devolvida pelo fiscal · {checkedTime(refusal.rejectedAt)}</strong><p>{refusal.reason}</p><small>Registrada por {refusal.rejectedBy}. Revise a justificativa antes de vincular novos pedidos.</small></div>}
      {booked?.checkedAt && <p className="xml-flow-check-time">SF1 conferida {checkedTime(booked.checkedAt)}</p>}
      {linked?.lastCheckError && <p className="xml-flow-error">Última consulta do pedido: {linked.lastCheckError}</p>}
      <div className="xml-flow-docs">{selected.kind === "fatura" ? <a href={`/api/central-de-notas/faturas/anexo?id=${encodeURIComponent(selected.id)}`} target="_blank" rel="noreferrer">Abrir fatura anexada{selected.fileName ? ` · ${selected.fileName}` : ""}</a> : selected.hasFullXml === 1 && <><a href={`${selected.kind === "nfse" ? "/api/xml-recebidos/nfse/download" : "/api/xml-recebidos/download"}?id=${encodeURIComponent(selected.id)}`} target="_blank" rel="noreferrer">Baixar XML</a><a href={`${selected.kind === "nfse" ? "/api/xml-recebidos/nfse/danfse" : "/api/xml-recebidos/danfe"}?id=${encodeURIComponent(selected.id)}`} target="_blank" rel="noreferrer">Visualizar {selected.kind === "nfse" ? "DANFSE" : "DANFE"}</a></>}</div>
      {selected.stage === "awaiting" && (owner || role !== "fiscal") && <section className="xml-flow-order-search"><h4>Vincular pedidos de compra</h4><p>Escolha um ou mais pedidos da mesma filial e fornecedor. A soma dos saldos deve cobrir o valor {selected.kind === "fatura" ? "da fatura" : "da nota"}.</p>
      <label className="xml-flow-order-label">Número do pedido de compra<input value={number} onChange={(event) => { setNumber(event.target.value.replace(/\D/g, "")); setPreview(null); }} maxLength={12} placeholder="Ex.: 001234" /></label>
      <div className="xml-flow-actions"><button type="button" disabled={busy || !number} onClick={() => void act("preview")}>Consultar pedido</button><button type="button" disabled={busy} onClick={() => void searchAvailable()}>Buscar pedidos disponíveis</button></div>
      </section>}
      {selected.stage === "fiscal" && <section className="xml-flow-fiscal"><h4>Consulta do fiscal</h4><p>Os pedidos deste documento são somente para leitura. Confira o saldo no Protheus antes de escriturar.</p>
        {linked && <div className="xml-flow-fiscal-orders">{ordersFromLink(linked).map((order) => <div key={order.number}><strong>Pedido {order.number}</strong><span>Saldo na última conferência: {money(order.openValue)}</span><span className={`xml-flow-badge xml-flow-signal approval-${order.approvalStatus}`}>{approval(order.approvalStatus)}</span></div>)}</div>}
        <button type="button" className="xml-flow-view-orders" disabled={busy} onClick={() => void searchAvailable()}>Listar pedidos de compra disponíveis</button>
      </section>}
      {available && selected.stage !== "completed" && <section className="xml-flow-available"><div className="xml-flow-available-head"><div><h4>Pedidos disponíveis</h4><p>Fornecedor da {documentLabel} · filial {branchLabel(selected.branch)} · pedidos abertos ou parciais{selected.stage === "fiscal" ? " · somente consulta" : ""}</p><p>O destaque compara o saldo disponível com o valor da {documentLabel}, não o total original do pedido.</p></div><strong>{available.orders.length} carregado(s)</strong></div>
        {matchingAvailableCount > 0 && <div className="xml-flow-match-notice" role="status"><strong>{matchingAvailableCount === 1 ? `1 pedido com saldo igual ao valor da ${documentLabel}` : `${matchingAvailableCount} pedidos com saldo igual ao valor da ${documentLabel}`}</strong><span>Sugestão por valor entre os pedidos carregados. Confira os itens e a aprovação antes de prosseguir.</span></div>}
        {available.orders.length ? <div className="xml-flow-available-list"><table className={`xml-flow-order-table ${selected.stage === "fiscal" ? "xml-flow-fiscal-table" : ""}`}><colgroup>{selected.stage === "awaiting" ? <><col className="xml-flow-col-number" /><col className="xml-flow-col-date" /><col className="xml-flow-col-status" /><col className="xml-flow-col-total" /><col className="xml-flow-col-balance" /><col className="xml-flow-col-approval" /><col className="xml-flow-col-action" /></> : <><col style={{ width: "50%" }} /><col style={{ width: "50%" }} /></>}</colgroup><thead><tr><th scope="col">Pedido</th>{selected.stage === "awaiting" && <><th scope="col">Emissão</th><th scope="col">Situação</th><th scope="col">Valor total</th></>}<th scope="col">Saldo disponível</th>{selected.stage === "awaiting" && <><th scope="col">Aprovação</th><th scope="col">Ação</th></>}</tr></thead><tbody>{displayedAvailableOrders.map((order) => <tr key={order.number} className={exactBalanceMatch(order, invoiceCents) ? "xml-flow-order-match" : undefined}>
          <td><strong>{order.number}</strong>{exactBalanceMatch(order, invoiceCents) && <small className="xml-flow-match-badge">Saldo igual à {documentLabel}</small>}</td>{selected.stage === "awaiting" && <><td>{brazilDate(order.issueDate)}</td><td>{order.status === "PARTIAL" ? "Parcial" : "Em aberto"}</td><td>{money(order.total)}</td></>}<td>{money(order.openValue)}</td>
          {selected.stage === "awaiting" && <td><span className={`xml-flow-badge xml-flow-signal approval-${order.approvalStatus}`}>{approval(order.approvalStatus)}</span></td>}
          {selected.stage === "awaiting" && <td><button type="button" className="xml-flow-select-order" disabled={busy || !selectable(order) || selectedOrders.some((item) => Number(item.number) === Number(order.number)) || selectedOrders.length >= 10} onClick={() => addOrder(order)} aria-label={`Adicionar pedido ${order.number}`}>{selectedOrders.some((item) => Number(item.number) === Number(order.number)) ? "Adicionado" : "Adicionar"}</button></td>}
        </tr>)}</tbody></table></div> : <p className="xml-flow-no-orders" role="status">Nenhum pedido disponível encontrado para este fornecedor nesta filial.</p>}
        {available.page < available.totalPages && available.page < 100 && <button type="button" disabled={busy} onClick={() => void searchAvailable(available.page + 1)}>Mostrar mais pedidos</button>}
      </section>}
      {selected.stage === "awaiting" && (owner || role !== "fiscal") && preview && <div className="xml-flow-preview"><h4>Pedido {preview.number}</h4><p>{preview.supplierName} · Emissão {brazilDate(preview.issueDate)} · Saldo {money(preview.openValue)}</p>{exactBalanceMatch(preview, invoiceCents) && <p className="xml-flow-preview-match">Saldo igual ao valor da {documentLabel} · confira os itens antes de vincular.</p>}<span className={`xml-flow-badge xml-flow-signal approval-${preview.approvalStatus}`}>{approval(preview.approvalStatus)}</span>{" "}
        <button type="button" disabled={busy || !selectable(preview) || selectedOrders.length >= 10 || selectedOrders.some((item) => Number(item.number) === Number(preview.number))} onClick={() => addOrder(preview)}>Adicionar pedido</button></div>}
      {selected.stage === "awaiting" && (owner || role !== "fiscal") && <section className="xml-flow-selection"><h4>Pedidos selecionados</h4>
        {selectedOrders.length ? <div className="xml-flow-selected-list">{selectedOrders.map((order) => <div key={order.number} className="xml-flow-selected-row"><strong>{order.number}</strong><span>Saldo {money(order.openValue)}</span><span className={`xml-flow-badge xml-flow-signal approval-${order.approvalStatus}`}>{approval(order.approvalStatus)}</span><button type="button" disabled={busy} onClick={() => setSelectedOrders((current) => current.filter((item) => item.number !== order.number))}>Retirar</button></div>)}</div>
          : <p>Nenhum pedido selecionado.</p>}
        <div className="xml-flow-balance"><span>Valor da {documentLabel} <strong>{money(invoiceCents == null ? null : invoiceCents / 100)}</strong></span><span>Saldo dos pedidos <strong>{money(selectedBalance == null ? null : selectedBalance / 100)}</strong></span>
          <span className={canLink ? "xml-flow-enough" : "xml-flow-short"}>{selectedBalance != null && invoiceCents != null ? (canLink ? "Saldo suficiente" : `Faltam ${money(Math.max(0, invoiceCents - selectedBalance) / 100)}`) : "Saldo a conferir"}</span></div>
        <label className="xml-flow-observation-input" htmlFor="xml-flow-observation"><strong>Observações para o fiscal <span>(opcional)</span></strong><textarea id="xml-flow-observation" value={observation} onChange={(event) => setObservation(event.target.value)} maxLength={1000} rows={3} placeholder={`Informe algo que ajude o fiscal a conferir esta ${documentLabel}`} /><small>{observation.length}/1.000 caracteres</small></label>
        <p>Ao confirmar, os saldos e a aprovação são conferidos novamente no Protheus. Pedidos em aprovação são aceitos.</p>
        <button type="button" className="xml-flow-confirm" disabled={busy || !canLink} onClick={() => void act("link")}>Vincular e enviar ao fiscal</button>
      </section>}
      {selected.stage === "fiscal" && linked && (owner || role === "fiscal") && <section className="xml-flow-refuse"><button type="button" className="xml-flow-reject-button" disabled={busy} onClick={() => setRejectOpen(true)}>Recusar escrituração</button>
        {rejectOpen && <div className="xml-flow-reject-form"><label htmlFor="xml-flow-reason">Justificativa obrigatória da recusa</label><textarea id="xml-flow-reason" value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} maxLength={500} rows={3} placeholder="Descreva o que precisa ser corrigido antes de enviar novamente ao fiscal" />
          <p>A {documentLabel} e a justificativa voltarão para Aguardando pedido. O vínculo atual será desfeito.</p><div><button type="button" className="xml-flow-reject-button" disabled={busy || rejectReason.trim().length < 5} onClick={() => void act("reject")}>Confirmar recusa</button><button type="button" disabled={busy} onClick={() => { setRejectOpen(false); setRejectReason(""); }}>Cancelar</button></div></div>}
      </section>}
      {error && <p className="xml-flow-error" role="alert">{error}</p>}</div></div>}
    {manifestRow && <div className="xml-flow-overlay" role="presentation"><div className="xml-flow-dialog xml-flow-manifest-dialog" role="dialog" aria-modal="true" aria-label="Registrar operação não realizada">
      <div className="xml-flow-dialog-head"><div><span className="xml-flow-kicker">MANIFESTAÇÃO À SEFAZ</span><h3>Recusar NF-e ao fornecedor</h3></div><button type="button" disabled={busy} onClick={() => setManifestRow(null)}>Fechar</button></div>
      <p><strong>NF-e {manifestRow.invoiceNumber} · filial {branchLabel(manifestRow.branch)}</strong><br />{manifestRow.supplierName ?? manifestRow.supplierCnpj ?? "Fornecedor não identificado"}</p>
      <p>Esta recusa registra o evento <strong>Operação não Realizada</strong> na SEFAZ. Use quando a mercadoria não foi recebida ou a operação não se concretizou. A justificativa será enviada com o evento.</p>
      <p className="xml-flow-manifest-warning">Após o registro, esta NF-e não poderá seguir para escrituração pela Central. O evento não cancela automaticamente a nota; solicite ao fornecedor o cancelamento ou a regularização fiscal cabível.</p>
      <label htmlFor="xml-flow-manifest-reason"><strong>Justificativa obrigatória (15 a 255 caracteres)</strong></label>
      <textarea id="xml-flow-manifest-reason" value={manifestReason} onChange={(event) => setManifestReason(event.target.value)} maxLength={255} rows={4} placeholder="Descreva por que a operação não foi realizada" />
      <small>{Array.from(manifestReason.trim()).length}/255 caracteres</small>
      <label className="xml-flow-manifest-check"><input type="checkbox" checked={manifestConfirmed} onChange={(event) => setManifestConfirmed(event.target.checked)} /> Confirmo que a operação desta NF-e não foi realizada e autorizo o envio da manifestação à SEFAZ.</label>
      {error && <p className="xml-flow-error" role="alert">{error}</p>}
      <div className="xml-flow-manifest-actions"><button type="button" className="xml-flow-reject-button" disabled={busy || !manifestConfirmed || Array.from(manifestReason.trim()).length < 15} onClick={() => void registerManifest()}>{busy ? "Registrando na SEFAZ…" : "Confirmar e registrar na SEFAZ"}</button><button type="button" disabled={busy} onClick={() => setManifestRow(null)}>Cancelar</button></div>
    </div></div>}
    <style jsx>{`.xml-flow{max-width:1440px;margin:20px auto;padding:0 22px 50px;color:var(--foreground)}.xml-flow-hero,.xml-flow-panel,.xml-flow-filters{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px}.xml-flow-hero{display:flex;justify-content:space-between;gap:20px;align-items:center}.xml-flow-hero h2{font-size:27px;margin:6px 0}.xml-flow-hero p{margin:0;line-height:1.5;color:var(--muted-foreground)}.xml-flow-kicker{color:#25805a;font-weight:800;letter-spacing:.1em;font-size:11px}.xml-flow-info{white-space:nowrap;background:#e0f0e8;color:#17563d;border-radius:20px;padding:9px 13px;font-weight:700}.xml-flow-stages{display:flex;gap:8px;margin:18px 0}.xml-flow-stages button,.xml-flow-pages button,.xml-flow-open,.xml-flow-actions button,.xml-flow-preview button,.xml-flow-remove,.xml-flow-panel-head button{cursor:pointer;border:1px solid var(--border);background:var(--card);color:var(--foreground);border-radius:8px;padding:9px 13px;font-weight:700}.xml-flow-stages button[aria-selected=true]{background:#226b4a;color:#fff}.xml-flow-filters{display:flex;align-items:end;gap:12px;margin-bottom:16px}.xml-flow-filters label,.xml-flow-order-label{display:flex;flex-direction:column;gap:6px;font-weight:700;font-size:13px}.xml-flow-filters label:nth-child(2){flex:1}.xml-flow-filters input,.xml-flow-filters select,.xml-flow-order-label input{min-height:40px;border:1px solid var(--border);border-radius:7px;padding:8px;background:var(--background);color:var(--foreground)}.xml-flow-filters button,.xml-flow-preview button{border:0;border-radius:8px;padding:12px 18px;background:#236747;color:#fff;font-weight:750;cursor:pointer}.xml-flow-panel-head{display:flex;justify-content:space-between;align-items:center;gap:16px}.xml-flow-panel h3{margin:0 0 15px}.xml-flow-overflow{overflow:auto}.xml-flow table{width:100%;border-collapse:collapse;min-width:900px}.xml-flow th,.xml-flow td{text-align:left;padding:12px;border-bottom:1px solid var(--border);vertical-align:middle}.xml-flow th{background:var(--background);font-size:12px}.xml-flow td small{display:block;color:var(--muted-foreground);margin-top:3px}.xml-flow-badge{display:inline-block;padding:5px 8px;border-radius:20px;font-weight:700;font-size:12px;white-space:nowrap}.approval-L,.done{background:#d8efe1;color:#145c38}.approval-B,.review{background:#fff0c5;color:#755106}.approval-R,.pending{background:#fbe2e0;color:#8c2525}.approval-unknown,.approval-none{background:#e8eceb;color:#46514e}.xml-flow-empty{text-align:center!important;padding:30px!important;color:var(--muted-foreground)}.xml-flow-pages{display:flex;justify-content:flex-end;align-items:center;gap:12px;margin-top:15px}.xml-flow-pages button:disabled,.xml-flow-actions button:disabled{opacity:.5;cursor:default}.xml-flow-error,.xml-flow-success{padding:11px;border-radius:8px}.xml-flow-error{background:#fbe2e0;color:#8c2525}.xml-flow-success{background:#d8efe1;color:#145c38}.xml-flow-overlay{position:fixed;inset:0;background:#0009;z-index:1000;display:grid;place-items:center;padding:18px}.xml-flow-dialog{background:var(--card);color:var(--foreground);width:min(680px,100%);max-height:92vh;overflow:auto;border-radius:15px;padding:24px;box-shadow:0 16px 60px #0005}.xml-flow-dialog code{overflow-wrap:anywhere;font-size:12px}.xml-flow-docs,.xml-flow-actions{display:flex;gap:9px;margin:16px 0}.xml-flow-docs a{color:#176949;font-weight:750}.xml-flow-order-label input{font-size:17px}.xml-flow-preview{background:var(--background);border:1px solid var(--border);border-radius:10px;padding:17px;margin-top:15px}.xml-flow-preview p{margin:8px 0}.xml-flow-linked{color:var(--muted-foreground)}.xml-flow-remove{color:#9d3434}@media(max-width:700px){.xml-flow-hero,.xml-flow-filters{flex-direction:column;align-items:stretch}.xml-flow-info{white-space:normal}.xml-flow-stages{overflow:auto}.xml-flow-stages button{white-space:nowrap}}`}</style>
    <style jsx>{`.xml-flow-dialog{width:min(860px,100%)}.xml-flow-signal::before{content:"";display:inline-block;width:10px;height:10px;border-radius:50%;background:#6d7773;margin-right:7px;vertical-align:middle}.approval-L.xml-flow-signal::before{background:#168b50}.approval-B.xml-flow-signal::before{background:#e5ae23}.approval-R.xml-flow-signal::before{background:#d33636}.approval-none.xml-flow-signal::before{display:none}.xml-flow-actions{flex-wrap:wrap}.xml-flow-available{border:1px solid var(--border);border-radius:10px;padding:16px;margin-top:14px}.xml-flow-available h4{font-size:17px;margin:0 0 4px}.xml-flow-available>p{color:var(--muted-foreground);margin:0 0 12px}.xml-flow-available-list{max-height:290px;overflow:auto}.xml-flow-order{display:grid;grid-template-columns:minmax(130px,1fr) minmax(125px,1fr) minmax(145px,auto) auto;align-items:center;gap:14px;border-top:1px solid var(--border);padding:11px 0}.xml-flow-order small{display:block;color:var(--muted-foreground);margin-top:4px}.xml-flow-order button,.xml-flow-available>button{border:1px solid var(--border);border-radius:8px;padding:8px 11px;background:var(--card);color:var(--foreground);font-weight:700;cursor:pointer}.xml-flow-available>button{margin-top:12px}.xml-flow-order button:disabled,.xml-flow-available>button:disabled{opacity:.5;cursor:default}@media(max-width:650px){.xml-flow-order{grid-template-columns:1fr 1fr}.xml-flow-order .xml-flow-badge{justify-self:start}}`}</style>
    <style jsx>{`.xml-flow-available .xml-flow-no-orders{margin:12px 0 0;padding:14px 16px;border:1px solid #e9a8a8;border-radius:9px;background:#fce7e7;color:#9b1c1c;font-size:15px;font-weight:750}`}</style>
    <style jsx>{`
      .xml-flow-filters{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));align-items:end;gap:12px}
      .xml-flow-filters label:nth-child(3){grid-column:span 2}
      .xml-flow-filters input,.xml-flow-filters select{width:100%;min-width:0;font-size:14px}
      .xml-flow-filter-actions{display:flex;gap:8px;grid-column:span 2}
      .xml-flow-filter-actions .xml-flow-clear{background:var(--card);border:1px solid var(--border);color:var(--foreground)}
      .xml-flow-kind{display:inline-block;padding:3px 6px;margin-right:4px;border-radius:5px;background:#e1eef8;color:#1c5279;font-size:12px;font-weight:800}
      .xml-flow-dialog{width:min(840px,100%);padding:18px 22px;max-height:90vh}
      .xml-flow-dialog-head{display:flex;justify-content:space-between;align-items:start;gap:16px;margin-bottom:10px}
      .xml-flow-dialog-head h3{margin:5px 0 3px;font-size:23px}
      .xml-flow-dialog-head p{margin:0;color:var(--muted-foreground)}
      .xml-flow-dialog-head button{cursor:pointer;border:1px solid var(--border);background:var(--card);color:var(--foreground);border-radius:8px;padding:9px 13px;font-weight:700}
      .xml-flow-invoice-summary{display:grid;grid-template-columns:2fr 1fr 1fr;gap:8px;margin-bottom:8px}
      .xml-flow-invoice-summary>div{display:flex;flex-direction:column;gap:3px;min-width:0;padding:10px 12px;border:1px solid var(--border);border-radius:9px;background:var(--background)}
      .xml-flow-invoice-summary span,.xml-flow-invoice-summary small{font-size:13px;color:var(--muted-foreground)}
      .xml-flow-invoice-summary strong{font-size:16px;overflow-wrap:anywhere}
      .xml-flow-key{margin:6px 0;font-size:13px;overflow-wrap:anywhere}
      .xml-flow-copy-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
      .xml-flow-copy-row small{font-size:13px;color:var(--foreground);font-variant-numeric:tabular-nums}
      .xml-flow-copy-row code{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
      .xml-flow-copy-button{min-height:30px;padding:5px 9px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--foreground);font:inherit;font-size:12px;font-weight:750;white-space:nowrap;cursor:pointer}
      .xml-flow-copy-button:hover{background:var(--background);border-color:#2e7754}
      .xml-flow-copy-button:focus-visible{outline:3px solid #f0b323;outline-offset:2px}
      .xml-flow-copy-notice{margin:4px 0 10px;color:var(--foreground);font-size:13px;font-weight:700}
      .xml-flow-check-time{color:var(--muted-foreground);font-size:13px}
      .xml-flow-order-search{border-top:1px solid var(--border);padding-top:12px;margin-top:8px}
      .xml-flow-order-search h4,.xml-flow-preview h4{font-size:18px;margin:0 0 5px}
      .xml-flow-order-search p{margin:0 0 9px;color:var(--muted-foreground);font-size:14px}
      .xml-flow-order-label{max-width:320px}
      .xml-flow-available{padding:0;overflow:hidden}
      .xml-flow-available-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px}
      .xml-flow-available-head p{margin:4px 0 0;color:var(--muted-foreground);font-size:13px}
      .xml-flow-available-head>strong{white-space:nowrap;font-size:13px;color:var(--muted-foreground)}
      .xml-flow-available-list{max-height:250px;overflow:auto}
      .xml-flow-order-table{width:100%;min-width:770px!important;table-layout:fixed;border-collapse:collapse}
      .xml-flow-order-table.xml-flow-fiscal-table{min-width:360px!important}
      .xml-flow-fiscal-table th:nth-child(2),.xml-flow-fiscal-table td:nth-child(2){text-align:right}
      .xml-flow-col-number{width:11%}.xml-flow-col-date{width:14%}.xml-flow-col-status{width:13%}
      .xml-flow-col-total{width:16%}.xml-flow-col-balance{width:16%}.xml-flow-col-approval{width:17%}.xml-flow-col-action{width:13%}
      .xml-flow-order-table th{position:sticky;top:0;z-index:1;white-space:nowrap;background:var(--background);font-weight:750}
      .xml-flow-order-table td,.xml-flow-order-table th{padding:9px 7px;font-size:13px;vertical-align:middle}
      .xml-flow-order-table td:first-child strong{font-size:15px;font-variant-numeric:tabular-nums}
      .xml-flow-order-table td:nth-child(2),.xml-flow-order-table td:nth-child(4),.xml-flow-order-table td:nth-child(5){font-variant-numeric:tabular-nums;white-space:nowrap}
      .xml-flow-order-table th:nth-child(4),.xml-flow-order-table th:nth-child(5),.xml-flow-order-table td:nth-child(4),.xml-flow-order-table td:nth-child(5){text-align:right}
      .xml-flow-order-table th:nth-child(6),.xml-flow-order-table th:nth-child(7),.xml-flow-order-table td:nth-child(6),.xml-flow-order-table td:nth-child(7){text-align:center}
      .xml-flow-order-table tr:hover td{background:var(--background)}
      .xml-flow-select-order{display:inline-flex;align-items:center;justify-content:center;min-width:102px;min-height:36px;padding:8px 12px;border:1px solid #1d6241;border-radius:8px;background:#246c48;color:#fff;font:inherit;font-size:13px;font-weight:750;line-height:1;cursor:pointer;box-shadow:0 1px 2px #0002}
      .xml-flow-select-order:hover:not(:disabled){background:#175538;box-shadow:0 2px 6px #0002}
      .xml-flow-select-order:focus-visible{outline:3px solid #f0b323;outline-offset:2px}
      .xml-flow-select-order:disabled{opacity:.55;cursor:default}
      .xml-flow-available>button{margin:12px 16px 16px}
      .xml-flow-available .xml-flow-no-orders{margin:0 16px 16px}
      .xml-flow-preview{border-color:#98c8ad;background:var(--card)}
      .xml-flow-docs,.xml-flow-actions{margin:10px 0;flex-wrap:wrap}
      .xml-flow-linked{margin:8px 0;font-size:13px}
      .xml-flow-check-time{margin:5px 0}
      .xml-flow-selection{border:1px solid var(--border);border-radius:10px;padding:13px;margin-top:12px;background:var(--background)}
      .xml-flow-selection h4{font-size:16px;margin:0 0 8px}
      .xml-flow-selection p{margin:9px 0;color:var(--muted-foreground);font-size:13px}
      .xml-flow-observation-input{display:flex;flex-direction:column;gap:6px;margin-top:14px;font-size:14px}
      .xml-flow-observation-input strong span{font-weight:500;color:var(--muted-foreground)}
      .xml-flow-observation-input textarea{width:100%;resize:vertical;min-height:82px;padding:10px;border:1px solid var(--border);border-radius:7px;background:var(--card);color:var(--foreground);font:inherit;line-height:1.4}
      .xml-flow-observation-input small{align-self:flex-end;color:var(--muted-foreground);font-size:12px}
      .xml-flow-observation{margin:10px 0;padding:12px 14px;border:1px solid var(--border);border-left:4px solid #2a7653;border-radius:8px;background:var(--background)}
      .xml-flow-observation strong{font-size:14px}.xml-flow-observation p{margin:7px 0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}.xml-flow-observation small{color:var(--muted-foreground);font-size:12px}
      .xml-flow-observation-indicator{color:#21724d!important;font-weight:750}
      .xml-flow-selected-list{display:grid;gap:5px}
      .xml-flow-selected-row{display:grid;grid-template-columns:1fr 1fr 1fr auto;align-items:center;gap:8px;padding:6px 8px;background:var(--card);border:1px solid var(--border);border-radius:7px;font-size:13px}
      .xml-flow-selected-row button,.xml-flow-remove{border:1px solid var(--border);background:var(--card);color:var(--foreground);border-radius:7px;padding:7px 9px;font-weight:700;cursor:pointer}
      .xml-flow-balance{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:10px;padding:10px 0;border-top:1px solid var(--border);font-size:13px}
      .xml-flow-balance strong{margin-left:4px;font-size:15px;font-variant-numeric:tabular-nums}
      .xml-flow-enough{color:#126b3d;font-weight:800}.xml-flow-short{color:#a12d2d;font-weight:800}
      .xml-flow-confirm{background:#236747;color:white;border:0;border-radius:8px;padding:10px 14px;font-weight:800;cursor:pointer}
      .xml-flow-confirm:disabled{opacity:.5;cursor:default}
      .xml-flow-refusal-alert{margin:10px 0;padding:12px 14px;border:1px solid #dc8585;border-left:5px solid #bd3030;border-radius:8px;background:#fff0ee;color:#822020;line-height:1.4}
      .xml-flow-refusal-alert p{margin:5px 0;font-size:15px;font-weight:750;white-space:pre-wrap}
      .xml-flow-refusal-alert small{font-size:12px}
      .xml-flow-fiscal{margin-top:12px;padding:14px;border:1px solid var(--border);border-radius:9px;background:var(--background)}
      .xml-flow-fiscal h4{margin:0 0 4px;font-size:16px}.xml-flow-fiscal p{margin:0 0 10px;color:var(--muted-foreground);font-size:13px}
      .xml-flow-fiscal-orders{display:grid;gap:5px;margin-bottom:12px}
      .xml-flow-fiscal-orders>div{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--border);border-radius:7px;background:var(--card);font-size:13px}
      .xml-flow-view-orders{padding:9px 12px;border:1px solid var(--border);border-radius:7px;background:var(--card);color:var(--foreground);font-weight:750;cursor:pointer}
      .xml-flow-refuse{margin-top:14px;padding-top:14px;border-top:1px solid var(--border)}
      .xml-flow-reject-button{padding:10px 14px;border:1px solid #a92323;border-radius:8px;background:#bb3030;color:#fff;font-weight:800;cursor:pointer}
      .xml-flow-reject-button:disabled{opacity:.5;cursor:default}
      .xml-flow-reject-form{margin-top:12px;padding:14px;border:1px solid #dc8585;border-radius:9px;background:var(--background)}
      .xml-flow-reject-form label{display:block;margin-bottom:7px;font-size:14px;font-weight:800}
      .xml-flow-reject-form textarea{width:100%;resize:vertical;padding:10px;border:1px solid var(--border);border-radius:7px;background:var(--card);color:var(--foreground);font:inherit}
      .xml-flow-reject-form p{font-size:13px;color:var(--muted-foreground)}
      .xml-flow-reject-form>div{display:flex;gap:8px}.xml-flow-reject-form>div button:last-child{padding:9px 12px;border:1px solid var(--border);border-radius:7px;background:var(--card);color:var(--foreground);font-weight:700;cursor:pointer}
      @media(max-width:1000px){.xml-flow-filters{grid-template-columns:repeat(3,minmax(0,1fr))}.xml-flow-filters label:nth-child(3){grid-column:span 1}.xml-flow-filter-actions{grid-column:span 2}}
      @media(max-width:650px){.xml-flow-filters{grid-template-columns:1fr 1fr}.xml-flow-filters label:nth-child(3){grid-column:span 2}.xml-flow-filter-actions{grid-column:span 2}.xml-flow-dialog{padding:14px}.xml-flow-invoice-summary{grid-template-columns:1fr}.xml-flow-available-head{align-items:start;flex-direction:column}.xml-flow-selected-row{grid-template-columns:1fr 1fr}.xml-flow-selected-row button{justify-self:start}}
    `}</style>
    <style jsx>{`
      .xml-flow-hero{padding:18px 22px;align-items:center}
      .xml-flow-hero h2{margin:4px 0 5px;font-size:26px}
      .xml-flow-hero p{max-width:760px;font-size:15px}
      .xml-flow-info{display:flex;flex-direction:column;gap:2px;min-width:210px;padding:10px 15px;border-radius:10px;background:var(--background);border:1px solid var(--border);color:var(--foreground);white-space:normal}
      .xml-flow-info strong{font-size:15px}.xml-flow-info span{font-size:13px;color:var(--muted-foreground)}
      .xml-flow-stages{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}
      .xml-flow-stages button{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:4px;min-height:66px;padding:11px 16px;text-align:left;border-radius:11px}
      .xml-flow-stages button strong{font-size:15px}.xml-flow-stages button small{font-size:13px;color:var(--muted-foreground);font-weight:500}
      .xml-flow-stages button[aria-selected=true] small{color:#e6f3e9}
      .xml-flow-filters{padding:17px 20px;margin-bottom:12px}
      .xml-flow-filter-heading{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:2px}
      .xml-flow-filter-heading h3{margin:0;font-size:17px}.xml-flow-filter-heading span{font-size:13px;color:var(--muted-foreground)}
      .xml-flow-filters label{font-size:14px}
      .xml-flow-panel{padding:0;overflow:hidden}
      .xml-flow-panel-head{padding:16px 19px;border-bottom:1px solid var(--border)}
      .xml-flow-panel-head h3{margin:0;font-size:19px}.xml-flow-panel-head span{font-size:13px;color:var(--muted-foreground)}
      .xml-flow-bookkeeping-tabs{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px 19px;border-bottom:1px solid var(--border)}
      .xml-flow-bookkeeping-tabs button{padding:8px 13px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--foreground);font:inherit;font-size:13px;font-weight:750;cursor:pointer}
      .xml-flow-bookkeeping-tabs button[aria-pressed=true]{border-color:#a46b13;background:#fff0c5;color:#684707}
      .xml-flow-bookkeeping-tabs button:first-child[aria-pressed=true]{border-color:#2c8658;background:#d8efe1;color:#145c38}
      .xml-flow-bookkeeping-tabs button:focus-visible{outline:3px solid #e6a828;outline-offset:2px}
      .xml-flow-bookkeeping-tabs>span{color:var(--muted-foreground);font-size:13px}
      .xml-flow td small.xml-flow-review-detail{max-width:330px;color:#755106;font-size:12px;font-weight:650;line-height:1.4;overflow-wrap:anywhere;white-space:normal}
      .xml-flow-bookkeeping-review{margin:8px 0;padding:11px 13px;border:1px solid #dfc17d;border-left:4px solid #ba8528;border-radius:8px;background:#fff8e6;color:#5c410c}
      .xml-flow-bookkeeping-review p{margin:4px 0 0;font-size:14px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
      .xml-flow table{min-width:1080px}.xml-flow th{font-size:13px;white-space:nowrap}.xml-flow td{font-size:14px;line-height:1.4}
      .xml-flow tbody tr:hover td{background:var(--background)}
      .xml-flow tbody tr td:first-child{border-left:4px solid transparent}.xml-flow-row-nfe td:first-child{border-left-color:#2d75b6!important}.xml-flow-row-nfse td:first-child{border-left-color:#249565!important}
      .xml-flow th:nth-child(4),.xml-flow td:nth-child(4){text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      .xml-flow td:first-child strong{font-size:15px;font-variant-numeric:tabular-nums}
      .xml-flow-kind{padding:4px 8px;border-radius:7px;font-size:12px;white-space:nowrap}
      .xml-flow-kind-nfe{background:#e1eefc;color:#174f84}.xml-flow-kind-nfse{background:#ddf2e5;color:#145b38}
      .xml-flow-pages{margin:0;padding:13px 18px;background:var(--card)}
      .xml-flow-dialog-head{padding-bottom:12px;border-bottom:1px solid var(--border)}
      .xml-flow-dialog-head h3{margin:7px 0 2px;font-size:22px}
      @media(max-width:700px){.xml-flow-hero{align-items:stretch}.xml-flow-info{min-width:0}.xml-flow-stages{grid-template-columns:1fr 1fr;overflow:visible}.xml-flow-stages button{min-height:58px}.xml-flow-filter-heading{align-items:flex-start;flex-direction:column;gap:3px}}
      @media(max-width:480px){.xml-flow-stages{grid-template-columns:1fr}.xml-flow-filters{grid-template-columns:1fr}.xml-flow-filters label:nth-child(3),.xml-flow-filter-actions{grid-column:1}}
    `}</style>
    <style jsx>{`
      .xml-flow tbody tr:not(.xml-flow-empty){cursor:pointer}
      .xml-flow-note-trigger{display:block;text-align:left;background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer}
      .xml-flow-note-trigger:focus-visible,.xml-flow-open:focus-visible,.xml-flow-reject-button:focus-visible{outline:3px solid #e6a828;outline-offset:3px}
      .xml-flow td:last-child{min-width:145px}
      .xml-flow-line-refuse{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;padding:5px 8px;border:1px solid #cf7777;border-radius:6px;background:#fff4f3;color:#9b2424;font:inherit;font-size:12px;font-weight:750;cursor:pointer}
      .xml-flow-line-refuse span{font-size:18px;line-height:12px;font-weight:800}
      .xml-flow-line-refuse:hover{background:#fbe2e0}
      .xml-flow-line-refuse:focus-visible{outline:3px solid #e6a828;outline-offset:3px}
      .xml-flow td:last-child a.xml-flow-open{display:inline-block;text-decoration:none}
      .xml-flow-manifest-dialog{width:min(620px,100%)}
      .xml-flow-manifest-dialog>p{line-height:1.5}
      .xml-flow-manifest-warning{padding:12px;border-left:4px solid #b83333;background:#fff0ee;color:#782525;border-radius:5px}
      .xml-flow-manifest-dialog textarea{display:block;width:100%;margin-top:8px;padding:10px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground);font:inherit;resize:vertical}
      .xml-flow-manifest-dialog>small{display:block;text-align:right;color:var(--muted-foreground);margin-top:3px}
      .xml-flow-manifest-check{display:flex;gap:10px;align-items:flex-start;margin:16px 0;font-weight:650;line-height:1.4}
      .xml-flow-manifest-check input{width:18px;height:18px;flex:none}
      .xml-flow-manifest-actions{display:flex;gap:9px;flex-wrap:wrap}
      .xml-flow-manifest-actions button:last-child{padding:10px 14px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--foreground);font-weight:700;cursor:pointer}
      .xml-flow-match-notice{display:flex;flex-direction:column;gap:3px;padding:10px 12px;border-top:1px solid var(--border);background:color-mix(in srgb,#268557 12%,var(--card));color:var(--foreground);font-size:13px}
      .xml-flow-match-notice strong{color:#12643e;font-size:14px}
      .xml-flow-match-notice span{color:var(--muted-foreground)}
      .xml-flow-order-table tbody tr.xml-flow-order-match td{background:color-mix(in srgb,#268557 10%,var(--card))}
      .xml-flow-order-table tbody tr.xml-flow-order-match td:first-child{border-left:4px solid #258557}
      .xml-flow-order-table tbody tr.xml-flow-order-match:hover td{background:color-mix(in srgb,#268557 17%,var(--card))}
      .xml-flow-order-table .xml-flow-match-badge{display:block;width:max-content;max-width:100%;margin-top:5px;padding:3px 7px;border-radius:5px;background:#d8efe1;color:#145c38;font-size:11px;font-weight:800;line-height:1.2}
      .xml-flow-preview .xml-flow-preview-match{margin:5px 0 10px;color:#14653e;font-weight:750}
    `}</style>
    <style jsx>{`
      .xml-flow-row-fatura td:first-child{border-left-color:#d49b17!important}
      .xml-flow-kind-fatura{background:#fff0bd;color:#704a00}
      .xml-flow-filter-actions .xml-flow-insert-fatura{background:#d79b16;color:#241b08;white-space:nowrap}
      .xml-flow-filter-actions .xml-flow-insert-fatura:hover:not(:disabled){background:#e9ae25}
      .xml-flow-fatura-dialog{width:min(780px,100%)}
      .xml-flow-fatura-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px}
      .xml-flow-fatura-grid label{display:flex;flex-direction:column;gap:5px;min-width:0;font-size:13px;font-weight:750}
      .xml-flow-fatura-grid label>span{color:#9a3e1b}
      .xml-flow-fatura-grid input,.xml-flow-fatura-grid select,.xml-flow-fatura-grid textarea{width:100%;min-height:40px;padding:9px 10px;border:1px solid var(--border);border-radius:8px;background:var(--background);color:var(--foreground);font:inherit;font-weight:500}
      .xml-flow-fatura-grid textarea{resize:vertical;line-height:1.45}
      .xml-flow-fatura-grid small{font-size:12px;line-height:1.4;font-weight:500;color:var(--muted-foreground)}
      .xml-flow-fatura-grid .xml-flow-fatura-found{color:#14693f;font-weight:700}
      .xml-flow-fatura-grid .xml-flow-fatura-not-found{color:#a22929;font-weight:700}
      .xml-flow-fatura-cnpj,.xml-flow-fatura-full{grid-column:1/-1}
      .xml-flow-fatura-actions{display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap;margin-top:16px}
      .xml-flow-fatura-actions button{padding:10px 14px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--foreground);font-weight:750;cursor:pointer}
      .xml-flow-fatura-actions button[type=submit]{background:#246c48;color:#fff;border-color:#246c48}
      .xml-flow-fatura-actions button:disabled{opacity:.55;cursor:default}
      .xml-flow-fatura-help{margin:8px 0 0;color:var(--muted-foreground);font-size:12px;line-height:1.45}
      @media(max-width:650px){.xml-flow-fatura-grid{grid-template-columns:1fr}.xml-flow-fatura-cnpj,.xml-flow-fatura-full{grid-column:1}.xml-flow-filter-actions{flex-wrap:wrap}}
    `}</style>
  </div>;
}

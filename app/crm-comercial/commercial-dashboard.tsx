"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CalendarDays, Check, ClipboardList, RefreshCw, Search, UsersRound } from "lucide-react";

type Customer = { code: string; store: string; name: string; shortName?: string; taxId?: string; city?: string; state?: string;
  areaCode?: string; phone?: string; email?: string; salesRep?: string; contact?: string;
  credit?: { lastPurchase?: string; largestPurchase?: number; purchaseCount?: number } };
type Order = { number: string; issueDate: string; status: string; customerCode: string; customerStore: string;
  customerName: string; sellerName?: string; total?: number; balanceValue?: number };
type Sale = { invoice: string; series: string; issueDate: string; description?: string; productGroupDescription?: string;
  netValue?: number; freight?: number; returnedValue?: number };
type Summary = { period: string; customerCode: string; customerStore: string; netSalesValue: number; lineCount?: number };
type Activity = { id: string; branch: string; customerCode: string; customerStore: string; customerName: string; kind: string;
  channel: string; note: string; nextDate: string | null; completedAt: string | null; createdAt: string };
type ApiPage<T> = { data: T[]; meta: { page: number; totalPages: number; totalItems: number }; error?: string };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const statuses = ["OPEN", "RELEASED", "BLOCKED", "PENDING"] as const;
const statusLabel: Record<string, string> = { OPEN: "Aberto", RELEASED: "Liberado", BLOCKED: "Bloqueado", PENDING: "Pendente" };
const keyOf = (code: string, store: string) => `${code.trim()}|${store.trim()}`;
const dateText = (value?: string | null) => {
  if (!value) return "—";
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 ? `${digits.slice(6, 8)}/${digits.slice(4, 6)}/${digits.slice(0, 4)}` : value;
};
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function pages<T>(params: Record<string, string>, progress: (page: number, total: number) => void): Promise<T[]> {
  const all: T[] = [];
  let total = 1;
  for (let page = 1; page <= total; page++) {
    const query = new URLSearchParams({ ...params, page: String(page) });
    const response = await fetch(`/api/crm-comercial/data?${query}`, { cache: "no-store", credentials: "same-origin" });
    const result = await response.json() as ApiPage<T>;
    if (!response.ok) throw new Error(result.error || "Não foi possível consultar o Protheus.");
    total = result.meta.totalPages;
    if (total > 1000) throw new Error("A consulta retornou páginas demais. Reduza o período.");
    all.push(...result.data);
    progress(page, total);
  }
  return all;
}

export function CommercialDashboard({ userEmail, branches }: { userEmail: string; branches: Record<string, string> }) {
  const codes = Object.keys(branches).sort();
  const [branch, setBranch] = useState(codes[0] ?? "0101");
  const [loadedBranch, setLoadedBranch] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [salesBusy, setSalesBusy] = useState(false);
  const [salesError, setSalesError] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const [feedback, setFeedback] = useState("");
  const [salesAvailable, setSalesAvailable] = useState(false);
  const [ordersAvailable, setOrdersAvailable] = useState(false);
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [channel, setChannel] = useState("telefone");
  const [saving, setSaving] = useState(false);

  async function refreshActivities() {
    const response = await fetch("/api/crm-comercial/activities", { cache: "no-store", credentials: "same-origin" });
    const result = await response.json() as { items?: Activity[]; error?: string };
    if (!response.ok) throw new Error(result.error || "Não foi possível carregar os acompanhamentos.");
    setActivities(result.items ?? []);
  }
  useEffect(() => { void refreshActivities().catch((error) => setFeedback(error instanceof Error ? error.message : "Falha ao carregar acompanhamentos.")); }, []);

  async function loadBranch() {
    setLoading(true); setFeedback(""); setProgress(""); setCustomers([]); setOrders([]); setSummaries([]);
    setSalesAvailable(false); setOrdersAvailable(false); setLoadedBranch(""); setSelected(null);
    try {
      const people = await pages<Customer>({ kind: "customers", branch }, (page, total) => setProgress(`Clientes: página ${page} de ${total}`));
      const unique = new Map(people.map((person) => [keyOf(person.code, person.store), person]));
      setCustomers([...unique.values()]); setLoadedBranch(branch);
      try {
        const history = await pages<Summary>({ kind: "summary", branch }, (page, total) => setProgress(`Vendas: página ${page} de ${total}`));
        setSummaries(history); setSalesAvailable(true);
      } catch (error) {
        setFeedback(`Clientes carregados. Histórico de vendas indisponível: ${error instanceof Error ? error.message : "erro na API"}`);
      }
      try {
        const result: Order[] = [];
        for (const status of statuses) {
          const list = await pages<Order>({ kind: "orders", branch, status }, (page, total) => setProgress(`Pedidos ${statusLabel[status]}: página ${page} de ${total}`));
          result.push(...list);
        }
        setOrders([...new Map(result.map((order) => [order.number, order])).values()]); setOrdersAvailable(true);
      } catch (error) {
        setFeedback((previous) => `${previous ? `${previous} ` : ""}Pedidos indisponíveis: ${error instanceof Error ? error.message : "erro na API"}`);
      }
      setProgress(`Consulta da filial ${branch} concluída.`);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Não foi possível carregar a filial.");
    } finally { setLoading(false); }
  }

  const purchases = useMemo(() => {
    const result = new Map<string, { latest: string; total: number; months: Set<string> }>();
    for (const row of summaries) {
      if (!row.period || !row.customerCode ||
        (Number(row.lineCount ?? 0) <= 0 && Number(row.netSalesValue) <= 0)) continue;
      const key = keyOf(row.customerCode, row.customerStore);
      const current = result.get(key) ?? { latest: "", total: 0, months: new Set<string>() };
      if (row.period > current.latest) current.latest = row.period;
      current.total += Number.isFinite(Number(row.netSalesValue)) ? Number(row.netSalesValue) : 0;
      current.months.add(row.period);
      result.set(key, current);
    }
    return result;
  }, [summaries]);
  const currentMonth = today().slice(0, 7).replace("-", "");
  const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(4, 6));
  const prospects = useMemo(() => customers.map((person) => {
    const purchase = purchases.get(keyOf(person.code, person.store));
    const age = purchase ? monthIndex(currentMonth) - monthIndex(purchase.latest) : null;
    const priority = age === null ? "Sem venda recente" : age >= 3 ? "Recuperar" : age >= 2 ? "Acompanhar" : "Em dia";
    return { person, purchase, priority, age };
  }).filter((item) => item.priority !== "Em dia")
    .filter(({ person }) => `${person.code} ${person.name} ${person.shortName ?? ""} ${person.taxId ?? ""}`.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")))
    .sort((a, b) => (a.priority === "Recuperar" ? -1 : a.priority === "Acompanhar" ? 0 : 1) -
      (b.priority === "Recuperar" ? -1 : b.priority === "Acompanhar" ? 0 : 1) ||
      (b.purchase?.total ?? 0) - (a.purchase?.total ?? 0) || a.person.name.localeCompare(b.person.name, "pt-BR")),
    [customers, purchases, currentMonth, search]);
  const openTasks = useMemo(() => activities.filter((item) => item.nextDate && !item.completedAt)
    .sort((a, b) => (a.nextDate ?? "").localeCompare(b.nextDate ?? "")), [activities]);
  const branchOrders = useMemo(() => orders.filter((item) => `${item.number} ${item.customerName} ${item.customerCode}`.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")))
    .sort((a, b) => a.issueDate.localeCompare(b.issueDate)), [orders, search]);
  const selectedHistory = activities.filter((item) => selected && item.branch === loadedBranch && item.customerCode === selected.code && item.customerStore === selected.store);

  async function chooseCustomer(person: Customer) {
    setSelected(person); setSales([]); setSalesError(""); setNote(""); setNextDate("");
    if (!salesAvailable) return;
    setSalesBusy(true);
    try {
      const result = await pages<Sale>({ kind: "sales", branch: loadedBranch, customer: person.code, store: person.store }, () => {});
      setSales(result);
    } catch (error) { setSalesError(error instanceof Error ? error.message : "Não foi possível carregar as compras."); }
    finally { setSalesBusy(false); }
  }

  async function saveActivity() {
    if (!selected || !note.trim()) return;
    setSaving(true); setFeedback("");
    try {
      const response = await fetch("/api/crm-comercial/activities", { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", branch: loadedBranch,
          customerCode: selected.code, customerStore: selected.store, customerName: selected.name,
          kind: "contact", channel, note, nextDate }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível salvar o contato.");
      setNote(""); setNextDate(""); await refreshActivities(); setFeedback("Contato registrado.");
    } catch (error) { setFeedback(error instanceof Error ? error.message : "Não foi possível salvar o contato."); }
    finally { setSaving(false); }
  }

  async function completeTask(id: string) {
    try {
      const response = await fetch("/api/crm-comercial/activities", { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete", id }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível concluir a tarefa.");
      await refreshActivities();
    } catch (error) { setFeedback(error instanceof Error ? error.message : "Não foi possível concluir a tarefa."); }
  }

  const invoiceRows = useMemo(() => {
    const grouped = new Map<string, { invoice: string; series: string; issueDate: string; value: number }>();
    for (const sale of sales) {
      const key = `${sale.invoice}|${sale.series}|${sale.issueDate}`;
      const row = grouped.get(key) ?? { invoice: sale.invoice, series: sale.series, issueDate: sale.issueDate, value: 0 };
      row.value += Number(sale.netValue ?? 0) + Number(sale.freight ?? 0);
      grouped.set(key, row);
    }
    return [...grouped.values()].sort((a, b) => b.issueDate.localeCompare(a.issueDate)).slice(0, 10);
  }, [sales]);

  return <div className="commercial-page">
    <header className="commercial-header"><div className="commercial-brand"><img src="/lider-logo.png" alt="Líder" /><div><small>RELACIONAMENTO E OPORTUNIDADES</small><h1>CRM Comercial</h1></div></div>
      <nav><a href="/"><ArrowLeft size={16} /> Painel</a><a href="/fiscal">Apuração Fiscal</a><a href="/transferencias">Transferências</a><a href="/toolbox">Toolbox</a><a href="/crm">CRM Gerencial</a><a href="/pedido-nf">Pedido ↔ NF</a><a href="/xml-recebidos">XML Recebidos</a><a href="/difal">Simular DIFAL</a><a href="/admin">Administração</a></nav></header>
    <main className="commercial-main">
      <section className="commercial-hero"><div><span className="commercial-kicker">ACESSO EXCLUSIVO · {userEmail}</span><h2>Oportunidades que merecem uma conversa.</h2>
        <p>Consulte o movimento de cada filial no Protheus e registre seus contatos e próximos passos. Esta área não altera pedidos, clientes ou o CRM Gerencial.</p></div>
        <div className="commercial-sync"><label htmlFor="commercial-branch">Filial</label><select id="commercial-branch" value={branch} disabled={loading} onChange={(event) => { setBranch(event.target.value); setSelected(null); setLoadedBranch(""); setCustomers([]); setOrders([]); setSummaries([]); }}>
          {codes.map((code) => <option key={code} value={code}>{code} · {branches[code]}</option>)}</select>
          <button type="button" disabled={loading} onClick={() => void loadBranch()}><RefreshCw size={16} className={loading ? "commercial-spin" : ""} /> {loading ? "Consultando…" : "Consultar filial"}</button>
          <span>{progress || "Os dados são consultados quando você clicar."}</span></div></section>
      {feedback && <p className="commercial-feedback" role="status">{feedback}</p>}
      <section className="commercial-stats" aria-label="Resumo comercial">
        <div><UsersRound size={18} /><small>Clientes consultados</small><strong>{loadedBranch ? integer.format(customers.length) : "—"}</strong></div>
        <div><Search size={18} /><small>Para recuperar ou acompanhar</small><strong>{salesAvailable ? integer.format(prospects.filter((item) => item.priority !== "Sem venda recente").length) : "—"}</strong></div>
        <div><ClipboardList size={18} /><small>Pedidos em atenção</small><strong>{ordersAvailable ? integer.format(orders.length) : "—"}</strong></div>
        <div><CalendarDays size={18} /><small>Próximas ações pendentes</small><strong>{integer.format(openTasks.length)}</strong></div>
      </section>
      <section className="commercial-panel"><div className="commercial-section-head"><div><small>PRIORIDADES</small><h3>Minha agenda</h3></div></div>
        {openTasks.length ? <div className="commercial-task-list">{openTasks.slice(0, 20).map((item) => <div key={item.id} className="commercial-task"><span className={item.nextDate! < today() ? "overdue" : ""}>{dateText(item.nextDate)}</span><div><strong>{item.customerName}</strong><small>{item.branch} · {item.note}</small></div><button type="button" onClick={() => void completeTask(item.id)}><Check size={15} /> Concluir</button></div>)}</div>
          : <p className="commercial-empty">Nenhum retorno pendente. Ao registrar um contato, defina a data do próximo passo para incluí-lo aqui.</p>}</section>
      <section className="commercial-panel"><div className="commercial-section-head"><div><small>PROTHEUS · {loadedBranch ? `${loadedBranch} ${branches[loadedBranch]}` : "ESCOLHA UMA FILIAL"}</small><h3>Clientes para recuperar</h3></div>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar cliente, código ou CPF/CNPJ" aria-label="Buscar clientes e pedidos" /></div>
        {!loadedBranch ? <p className="commercial-empty">Escolha a filial e clique em “Consultar filial” para carregar as oportunidades.</p> :
          !salesAvailable ? <p className="commercial-empty">A lista de clientes foi carregada, mas a API de vendas não respondeu. Não mostramos prioridades sem confirmar as compras desta filial. Você ainda pode buscar um cliente e registrar contatos.</p> :
          <><p className="commercial-caption">Prioridade calculada pelas vendas líquidas dos últimos seis meses nesta filial. “Sem venda recente” significa que o cliente não aparece nesse período; confira o histórico antes de contatá-lo.</p>
          <div className="commercial-table-wrap"><table><thead><tr><th>Cliente</th><th>Última venda nesta filial</th><th>Vendas na janela</th><th>Situação</th><th></th></tr></thead><tbody>
            {prospects.slice(0, 100).map(({ person, purchase, priority }) => <tr key={keyOf(person.code, person.store)}><td><strong>{person.name}</strong><small>{person.code}/{person.store} · {person.city || "Cidade não informada"}</small></td>
              <td>{purchase?.latest ? `${purchase.latest.slice(4)}/${purchase.latest.slice(0, 4)}` : "Não encontrada"}</td><td>{purchase ? money.format(purchase.total) : "—"}</td>
              <td><span className={`commercial-status ${priority === "Recuperar" ? "urgent" : ""}`}>{priority}</span></td><td><button type="button" onClick={() => void chooseCustomer(person)}>Abrir ficha</button></td></tr>)}</tbody></table></div>
          {prospects.length > 100 && <p className="commercial-caption">Mostrando 100 de {integer.format(prospects.length)} clientes. Use a busca para localizar os demais.</p>}
          {!prospects.length && <p className="commercial-empty">Nenhum cliente encontrado com esse filtro.</p>}</>}
        {loadedBranch && !salesAvailable && <div className="commercial-customer-search">{customers.filter((person) => `${person.code} ${person.name} ${person.taxId ?? ""}`.toLowerCase().includes(search.toLowerCase())).slice(0, 20).map((person) =>
          <button type="button" key={keyOf(person.code, person.store)} onClick={() => void chooseCustomer(person)}>{person.name} · {person.code}/{person.store}</button>)}</div>}
      </section>
      <section className="commercial-panel"><div className="commercial-section-head"><div><small>ACOMPANHAMENTO</small><h3>Pedidos que precisam de atenção</h3></div></div>
        {!loadedBranch ? <p className="commercial-empty">Consulte uma filial para ver os pedidos.</p> : !ordersAvailable ? <p className="commercial-empty">A API de pedidos não respondeu para esta filial.</p> :
          <><p className="commercial-caption">Pedidos abertos, liberados, bloqueados ou pendentes no Protheus. A situação exibida é a atual da API.</p>
          <div className="commercial-table-wrap"><table><thead><tr><th>Pedido</th><th>Cliente</th><th>Emissão</th><th>Situação</th><th>Saldo</th><th></th></tr></thead><tbody>
          {branchOrders.slice(0, 80).map((order) => <tr key={order.number}><td><strong>{order.number}</strong></td><td>{order.customerName || order.customerCode}</td><td>{dateText(order.issueDate)}</td>
            <td><span className={`commercial-status ${order.status === "BLOCKED" ? "urgent" : ""}`}>{statusLabel[order.status] || order.status}</span></td><td>{typeof order.balanceValue === "number" ? money.format(order.balanceValue) : "—"}</td>
            <td><button type="button" onClick={() => { const person = customers.find((item) => item.code === order.customerCode && item.store === order.customerStore); if (person) void chooseCustomer(person); else setFeedback("Cliente deste pedido não foi encontrado no cadastro retornado pela API."); }}>Abrir cliente</button></td></tr>)}</tbody></table></div>
          {branchOrders.length > 80 && <p className="commercial-caption">Mostrando 80 de {integer.format(branchOrders.length)} pedidos. Use a busca para localizar os demais.</p>}
          {!branchOrders.length && <p className="commercial-empty">Nenhum pedido com esse filtro.</p>}</>}
      </section>
    </main>
    {selected && <div className="commercial-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className="commercial-modal" role="dialog" aria-modal="true" aria-label={`Ficha de ${selected.name}`}>
      <div className="commercial-modal-head"><div><small>FICHA COMERCIAL · {loadedBranch} {branches[loadedBranch]}</small><h3>{selected.name}</h3><p>{selected.code}/{selected.store} · {selected.city || "Cidade não informada"}/{selected.state || "—"}</p></div><button type="button" onClick={() => setSelected(null)} aria-label="Fechar ficha">×</button></div>
      <div className="commercial-details"><div><small>Telefone</small><strong>{[selected.areaCode, selected.phone].filter(Boolean).join(" ") || "Não informado"}</strong></div><div><small>E-mail</small><strong>{selected.email || "Não informado"}</strong></div>
        <div><small>CPF/CNPJ</small><strong>{selected.taxId || "Não informado"}</strong></div><div><small>Última compra no cadastro</small><strong>{dateText(selected.credit?.lastPurchase)}</strong></div></div>
      <div className="commercial-modal-grid"><div><h4>Compras recentes nesta filial</h4>{salesBusy ? <p>Consultando vendas…</p> : salesError ? <p className="commercial-error">{salesError}</p> : invoiceRows.length ? <div className="commercial-mini-list">{invoiceRows.map((row) => <div key={`${row.invoice}|${row.series}|${row.issueDate}`}><span>NF {row.invoice} · {dateText(row.issueDate)}</span><strong>{money.format(row.value)}</strong></div>)}</div> : <p>Nenhuma venda encontrada nos últimos seis meses.</p>}</div>
        <div><h4>Registrar contato</h4><label>Canal<select value={channel} onChange={(event) => setChannel(event.target.value)}><option value="telefone">Telefone</option><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option><option value="visita">Visita</option><option value="outro">Outro</option></select></label>
          <label>O que foi tratado<textarea value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="Registre o contato ou a próxima ação combinada." rows={4} /></label>
          <label>Próximo retorno (opcional)<input type="date" value={nextDate} onChange={(event) => setNextDate(event.target.value)} /></label><button type="button" className="commercial-primary" disabled={saving || !note.trim()} onClick={() => void saveActivity()}>{saving ? "Salvando…" : "Salvar contato"}</button></div></div>
      <div className="commercial-history"><h4>Histórico de acompanhamento</h4>{selectedHistory.length ? selectedHistory.map((item) => <p key={item.id}><strong>{dateText(item.createdAt)} · {item.channel}</strong> {item.note}{item.nextDate && <small>Próximo retorno: {dateText(item.nextDate)}{item.completedAt ? " · concluído" : " · pendente"}</small>}</p>) : <p>Nenhum contato registrado para este cliente nesta filial.</p>}</div>
    </section></div>}
  </div>;
}

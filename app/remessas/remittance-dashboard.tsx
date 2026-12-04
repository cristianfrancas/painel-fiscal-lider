"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { StockBalance, TrackedRemittance } from "@/lib/remittance-api";
import { createWorkbook } from "@/lib/transfer-xlsx";

type Operator = { username: string; branchCodes: string[] | null };
type Reply = { error?: string; item?: TrackedRemittance; items?: TrackedRemittance[]; operators?: Operator[];
  stock?: Record<string, StockBalance>; checkedAt?: string };
type StockState = { key: string; balances: Record<string, StockBalance>; checkedAt: string; loading: boolean; error: string };
const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const quantity = (value: number | undefined) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(value ?? 0);
const date = (value: string | undefined) => {
  if (!value) return "—";
  const digits = value.replace(/\D/g, "");
  return digits.length === 8 ? `${digits.slice(6, 8)}/${digits.slice(4, 6)}/${digits.slice(0, 4)}` : value;
};
const status = (item: TrackedRemittance) => {
  const snapshot = item.snapshot;
  if (!snapshot) return "Aguardando consulta";
  if (snapshot.canceled) return "NF cancelada";
  if (snapshot.ambiguous) return "Conferir vínculo";
  if (snapshot.inconsistent) return "Conferir saldo";
  if (snapshot.items.length && snapshot.items.every((row) => (row.netBalance ?? 0) <= 0.0001)) return "Concluído";
  if (snapshot.items.some((row) => (row.shippedInvoicedQuantity ?? 0) > 0)) return "Parcial";
  return "Sem remessa";
};

async function callApi(method: "GET" | "POST" | "PATCH" | "DELETE", body?: Record<string, unknown>): Promise<Reply> {
  const response = await fetch("/api/remessas", { method, credentials: "same-origin", cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined });
  const data = await response.json() as Reply;
  if (!response.ok) throw new Error(data.error || "A consulta não foi concluída.");
  return data;
}

export function RemittanceDashboard({ owner, username, branches }: {
  owner: boolean; username: string; branches: [string, string][];
}) {
  const [items, setItems] = useState<TrackedRemittance[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [preview, setPreview] = useState<TrackedRemittance | null>(null);
  const [branch, setBranch] = useState(branches[0]?.[0] ?? "");
  const [mode, setMode] = useState<"order" | "invoice">("order");
  const [number, setNumber] = useState("");
  const [series, setSeries] = useState("2");
  const [assignee, setAssignee] = useState("");
  const [coAssignee, setCoAssignee] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [customerOrder, setCustomerOrder] = useState("");
  const [stockState, setStockState] = useState<StockState | null>(null);
  const selected = items.find((item) => item.key === selectedKey) ?? null;
  const visible = useMemo(() => items.filter((item) => {
    const search = filter.trim().toLocaleLowerCase("pt-BR");
    return !search || [item.invoice, item.customerName, item.customerCode, item.customerOrder ?? "", item.contract, item.branch, ...item.billingOrders]
      .some((value) => value.toLocaleLowerCase("pt-BR").includes(search));
  }), [items, filter]);
  const clients = new Set(items.map((item) => `${item.customerCode}|${item.customerStore}`)).size;
  const open = items.filter((item) => status(item) !== "Concluído").length;
  const balance = items.reduce((sum, item) => sum + (item.snapshot?.canceled || item.snapshot?.ambiguous ||
    item.snapshot?.inconsistent ? 0 : item.snapshot?.balanceValue ?? 0), 0);

  useEffect(() => {
    void callApi("GET").then((data) => { setItems(data.items ?? []); setOperators(data.operators ?? []); })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Não foi possível abrir a carteira."));
  }, []);
  useEffect(() => {
    setNote(selected?.note ?? "");
    setExpectedDate(selected?.expectedDate ?? "");
    setCustomerOrder(selected?.customerOrder ?? "");
  }, [selectedKey, selected?.note, selected?.expectedDate, selected?.customerOrder]);
  useEffect(() => {
    if (!selected || selected.snapshot && typeof selected.snapshot.inconsistent === "boolean" &&
      Date.now() - Date.parse(selected.snapshot.checkedAt) < 15 * 60_000) return;
    let active = true;
    void callApi("POST", { action: "refresh", key: selected.key }).then((result) => {
      if (active && result.item) replace(result.item);
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Não foi possível atualizar a nota."); });
    return () => { active = false; };
  // A seleção dispara uma única consulta; a atualização do registro não dispara outra.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);
  useEffect(() => {
    if (selected) void loadStock(selected);
  // A consulta de estoque é feita ao selecionar outra nota, sem alterar o saldo da remessa.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, selected?.key]);

  function replace(item: TrackedRemittance) {
    setItems((previous) => [item, ...previous.filter((old) => old.key !== item.key)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  async function run(task: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("");
    try { await task(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Operação não concluída."); }
    finally { setBusy(false); }
  }
  async function refresh(item: TrackedRemittance) {
    const result = await callApi("POST", { action: "refresh", key: item.key });
    if (result.item) {
      replace(result.item);
      await loadStock(result.item);
    }
  }
  async function loadStock(item: TrackedRemittance) {
    const products = [...new Set(item.snapshot?.items.map((row) => row.productCode?.trim()).filter((code): code is string => Boolean(code)) ?? [])];
    setStockState({ key: item.key, balances: {}, checkedAt: "", loading: Boolean(products.length), error: "" });
    if (!products.length) return;
    const balances: Record<string, StockBalance> = Object.create(null);
    let checkedAt = "";
    try {
      for (let index = 0; index < products.length; index += 15) {
        const data = await callApi("POST", { action: "stock", key: item.key, products: products.slice(index, index + 15) });
        for (const [code, balance] of Object.entries(data.stock ?? {})) balances[code] = balance;
        checkedAt = data.checkedAt ?? checkedAt;
      }
      const failures = Object.values(balances).filter((row) => row.error).length;
      setStockState((current) => current?.key === item.key ? { key: item.key, balances, checkedAt,
        loading: false, error: failures ? `Estoque indisponível para ${failures} produto(s).` : "" } : current);
    } catch (cause) {
      setStockState((current) => current?.key === item.key ? { key: item.key, balances, checkedAt, loading: false,
        error: cause instanceof Error ? cause.message : "Não foi possível consultar o estoque da filial." } : current);
    }
  }
  async function refreshAll() {
    await run(async () => {
      let failures = 0;
      for (let index = 0; index < items.length; index += 3) {
        const results = await Promise.allSettled(items.slice(index, index + 3).map((item) => callApi("POST", { action: "refresh", key: item.key })));
        for (const result of results) {
          if (result.status === "fulfilled" && result.value.item) replace(result.value.item);
          else failures++;
        }
      }
      if (selected) await loadStock(selected);
      setMessage(failures ? `Carteira atualizada com ${failures} nota(s) pendente(s) de nova consulta.` : "Carteira atualizada pelo Protheus.");
    });
  }
  async function lookup() {
    await run(async () => {
      setPreview(null);
      const data = await callApi("POST", { action: "lookup", branch, mode, number: number.trim(), series: mode === "invoice" ? series.trim() : "" });
      setPreview(data.item ?? null);
      setMessage("Confira a nota e o contrato antes de iniciar o acompanhamento.");
    });
  }
  async function add() {
    await run(async () => {
      const data = await callApi("POST", { action: "add", branch, mode, number: number.trim(),
        series: mode === "invoice" ? series.trim() : "", assignee: owner ? assignee : undefined,
        coAssignee: owner ? coAssignee : undefined });
      if (data.item) { replace(data.item); setSelectedKey(data.item.key); setPreview(null); setMessage("Nota adicionada à carteira compartilhada."); }
    });
  }
  async function save() {
    if (!selected) return;
    await run(async () => {
      const changes: Record<string, unknown> = { key: selected.key };
      if (note !== (selected.note ?? "")) changes.note = note;
      if (expectedDate !== (selected.expectedDate ?? "")) changes.expectedDate = expectedDate;
      if (customerOrder !== (selected.customerOrder ?? "")) changes.customerOrder = customerOrder;
      if (Object.keys(changes).length > 1) {
        const data = await callApi("PATCH", changes);
        if (data.item) replace(data.item);
      }
      setMessage("Acompanhamento salvo.");
    });
  }
  async function assign(field: "assignee" | "coAssignee", value: string) {
    if (!selected || !owner) return;
    await run(async () => {
      const data = await callApi("PATCH", { key: selected.key, [field]: value });
      if (data.item) replace(data.item);
      setMessage("Acesso ao acompanhamento atualizado.");
    });
  }
  async function remove() {
    if (!selected || !owner || !window.confirm("Retirar esta nota do acompanhamento?")) return;
    await run(async () => {
      await callApi("DELETE", { key: selected.key });
      setItems((previous) => previous.filter((item) => item.key !== selected.key));
      setSelectedKey("");
      setMessage("Nota retirada da carteira. Nenhum dado do Protheus foi alterado.");
    });
  }

  function downloadExcel() {
    if (!selected?.snapshot?.items.length) return;
    const header = ["Filial", "Cliente", "Pedido do cliente", "Pedido de venda", "NF principal", "Série", "Contrato",
      "Código do produto", "Descrição", "Unidade", "Contratado", "Faturado", "Remessa com NF", "Remessa sem NF",
      "Resíduo", "Devolvido", "Saldo líquido", "Valor do saldo (R$)", "Estoque atual na filial", "Unidade estoque", "Situação", "Consultado em", "Estoque consultado em"];
    const rows = selected.snapshot.items.map((item) => {
      const stock = stockState?.key === selected.key ? stockState.balances[item.productCode?.trim() ?? ""] : undefined;
      return [selected.branch, selected.customerName, customerOrder.trim(),
      selected.billingOrders.join(", "), selected.invoice, selected.series, selected.contract,
      item.productCode ?? "", item.description ?? "", item.unit ?? "", item.contractedQuantity ?? null,
      item.billedInvoicedQuantity ?? null, item.shippedInvoicedQuantity ?? null, item.awaitingInvoiceQuantity ?? null,
      item.residueQuantity ?? null, item.returnedQuantity ?? null, item.netBalance ?? null, item.netBalanceValue ?? null,
      stock?.error || !stock && stockState?.key === selected.key && stockState.error ? "Indisponível" :
        stock?.onHand ?? (stock ? "Sem registro" : "Não consultado"), stock?.unit ?? "",
      status(selected), new Date(selected.snapshot!.checkedAt).toLocaleString("pt-BR"),
      stockState?.key === selected.key && stockState.checkedAt ? new Date(stockState.checkedAt).toLocaleString("pt-BR") : ""]; });
    const workbook = createWorkbook([header, ...rows], "Saldo de Remessas");
    const url = URL.createObjectURL(new Blob([new Uint8Array(workbook)],
      { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `Saldo_Remessas_${selected.branch}_NF_${selected.invoice}.xlsx`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="min-h-screen bg-[var(--background)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Saldo de Remessas</h1></div>
      <Link href="/" className="admin-link">Voltar ao início</Link>
    </div></header>
    <main className="site-container space-y-5 pb-16 pt-7">
      <div><p className="section-eyebrow">CARTEIRA DE VENDAS FUTURAS</p><h2 className="page-title">Acompanhe as notas escolhidas</h2>
        <p className="toolbox-muted mt-1">Os saldos e vínculos vêm dos contratos, pedidos e notas do Protheus. Esta tela não altera documentos fiscais.</p></div>
      <div className="rem-stats"><div><span>Notas acompanhadas</span><strong>{items.length}</strong></div><div><span>Clientes</span><strong>{clients}</strong></div>
        <div><span>Em acompanhamento</span><strong>{open}</strong></div><div><span>Saldo líquido identificado</span><strong>{money(balance)}</strong></div></div>
      <section className="surface-card rem-section">
        <div className="rem-heading"><div><h3>Iniciar acompanhamento</h3><p>Busque a nota principal ou seu pedido de venda. As remessas do contrato serão vinculadas automaticamente.</p></div></div>
        <form className="rem-form" onSubmit={(event) => { event.preventDefault(); void lookup(); }}>
          <label>Filial<select value={branch} onChange={(event) => { setBranch(event.target.value); setPreview(null); }}>{branches.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></label>
          <label>Buscar por<select value={mode} onChange={(event) => { setMode(event.target.value as "order" | "invoice"); setPreview(null); }}><option value="order">Pedido de venda</option><option value="invoice">Nota fiscal</option></select></label>
          <label>Número<input value={number} onChange={(event) => setNumber(event.target.value.replace(/\D/g, ""))} placeholder={mode === "order" ? "Ex.: 078334" : "Número da NF"} inputMode="numeric" required /></label>
          {mode === "invoice" && <label>Série<input value={series} onChange={(event) => setSeries(event.target.value.toUpperCase())} maxLength={5} required /></label>}
          <button className="primary-button" type="submit" disabled={busy || !branch || !number}>Buscar no Protheus</button>
        </form>
        {preview && <div className="rem-preview"><div><strong>NF {preview.invoice} · Série {preview.series}</strong><p>{preview.customerName} · Contrato {preview.contract} · Pedido {preview.billingOrders.join(", ")}</p>
          <p>{preview.snapshot?.items.length ?? 0} item(ns) · Saldo líquido do contrato: {money(preview.snapshot?.balanceValue ?? 0)}</p>
          {preview.snapshot?.ambiguous && <p className="rem-warning">Há mais de uma nota principal ou item não localizado neste contrato. Confira antes de atribuir o saldo a uma NF específica.</p>}
          {preview.snapshot?.inconsistent && <p className="rem-warning">O saldo por item não fecha com as quantidades retornadas pelo Protheus. Confira antes de iniciar.</p>}</div>
          <div className="rem-preview-actions">{owner && <><label>Responsável principal<select value={assignee} onChange={(event) => setAssignee(event.target.value)}>
            <option value="">Minha carteira</option>{operators.filter((operator) => operator.branchCodes === null || operator.branchCodes.includes(branch))
              .map((operator) => <option key={operator.username} value={operator.username}>{operator.username}</option>)}</select></label>
            <label>Segundo usuário<select value={coAssignee} onChange={(event) => setCoAssignee(event.target.value)}>
              <option value="">Nenhum</option>{operators.filter((operator) => (operator.branchCodes === null || operator.branchCodes.includes(branch)) && operator.username !== assignee)
                .map((operator) => <option key={operator.username} value={operator.username}>{operator.username}</option>)}</select></label></>}
            <button className="primary-button" type="button" disabled={busy || Boolean(preview.snapshot?.ambiguous || preview.snapshot?.inconsistent)} onClick={() => void add()}>Iniciar acompanhamento</button></div></div>}
      </section>
      {error && <p role="alert" className="rem-error">{error}</p>}{message && <p role="status" className="rem-success">{message}</p>}
      <section className="surface-card rem-section">
        <div className="rem-heading"><div><h3>Minha carteira</h3><p>Selecione uma nota para ver itens, pedidos e remessas. Os dois acompanhantes compartilham o mesmo registro; atualize a carteira para ver alterações do outro usuário.</p></div>
          <div className="rem-preview-actions"><input aria-label="Filtrar carteira" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Buscar cliente, NF, contrato ou pedido" />
            <button className="primary-button" type="button" disabled={busy || !items.length} onClick={() => void refreshAll()}>Atualizar carteira</button></div></div>
        {!visible.length ? <p className="toolbox-muted">Nenhuma nota acompanhada para esses filtros.</p> :
          <div className="rem-list">{visible.map((item) => <button type="button" key={item.key}
            className={`rem-list-item ${selectedKey === item.key ? "is-selected" : ""}`} onClick={() => setSelectedKey(item.key)}>
            <span><strong>{item.customerName || item.customerCode || "Cliente"}</strong>{item.customerOrder && <small>Pedido do cliente: {item.customerOrder}</small>}<small>{item.branch} · NF {item.invoice}/{item.series} · Contrato {item.contract}</small></span>
            <span><strong>{item.snapshot?.ambiguous ? "Conferir" : money(item.snapshot?.balanceValue ?? 0)}</strong><small>{status(item)} · {item.snapshot ? `consultado em ${new Date(item.snapshot.checkedAt).toLocaleString("pt-BR")}` : "sem consulta"}</small></span>
          </button>)}</div>}
      </section>
      {selected && <section className="surface-card rem-section">
        <div className="rem-heading"><div className="rem-heading-details"><p className="section-eyebrow">{status(selected).toUpperCase()}</p><h3>NF {selected.invoice} · Série {selected.series}</h3>
          <div className="rem-customer-line"><strong className="rem-customer-name">{selected.customerName || selected.customerCode || "Cliente"}</strong>
            <label className="rem-customer-order">Pedido do cliente<input value={customerOrder} onChange={(event) => setCustomerOrder(event.target.value)} maxLength={100} placeholder="Informe o número ou referência" /></label>
            <button className="toolbox-action rem-save-order" type="button" disabled={busy} onClick={() => void save()}>Salvar pedido</button></div>
          <p>Filial {selected.branch} · Contrato {selected.contract} · Emissão {date(selected.issueDate)}</p></div>
          <button className="primary-button" type="button" disabled={busy} onClick={() => void run(() => refresh(selected))}>Atualizar saldo</button></div>
        {selected.snapshot?.canceled && <p className="rem-warning">A nota principal não aparece ativa na SF2. Confira o cancelamento no Protheus.</p>}
        {selected.snapshot?.ambiguous && <p className="rem-warning">O contrato possui outra nota principal para os mesmos itens, ou um item não foi encontrado. Os valores abaixo são do contrato e precisam de conferência antes de atribuir saldo a esta NF.</p>}
        {selected.snapshot?.inconsistent && <p className="rem-warning">Uma linha não fecha com as quantidades informadas pela API. Confira o contrato no Protheus antes de usar o saldo.</p>}
        <div className="rem-table-title"><h4 className="rem-subtitle">Itens e saldos</h4><div className="rem-table-actions"><button className="toolbox-action" type="button" disabled={stockState?.key === selected.key && stockState.loading} onClick={() => void loadStock(selected)}>Atualizar estoque</button><button className="toolbox-action" type="button" disabled={!selected.snapshot?.items.length || stockState?.key === selected.key && stockState.loading} onClick={downloadExcel}>Exportar Excel</button></div></div>
        <p className="rem-table-hint">Cada linha corresponde a um produto. Deslize a tabela para o lado para ver todas as colunas.</p>
        {stockState?.key === selected.key && <p className={stockState.error ? "rem-warning" : "rem-stock-status"} role="status">{stockState.loading ? "Consultando o estoque da filial…" : stockState.error || (stockState.checkedAt ? `Estoque consultado em ${new Date(stockState.checkedAt).toLocaleString("pt-BR")}.` : "Estoque ainda não consultado.")}</p>}
        <div className="rem-table-wrap"><table className="rem-table" aria-label="Itens e saldos da venda futura">
          <thead><tr><th scope="col">Produto</th><th scope="col">Contratado</th><th scope="col">Faturado</th><th scope="col">Remessa<br />com NF</th><th scope="col">Remessa<br />sem NF</th><th scope="col">Resíduo</th><th scope="col">Devolvido</th><th scope="col">Saldo<br />líquido</th><th scope="col">Valor do<br />saldo</th><th scope="col">Estoque atual<br />na filial</th></tr></thead>
          <tbody>{selected.snapshot?.items.map((item) => {
            const stock = stockState?.key === selected.key ? stockState.balances[item.productCode?.trim() ?? ""] : undefined;
            return <tr key={item.contractItem}>
            <td className="rem-product"><strong>{item.productCode || "Item " + item.contractItem}</strong><span className="rem-secondary">{item.description || ""}</span></td>
            <td>{quantity(item.contractedQuantity)} {item.unit}</td>
            <td>{quantity(item.billedInvoicedQuantity)} {item.unit}</td>
            <td>{quantity(item.shippedInvoicedQuantity)} {item.unit}</td>
            <td>{quantity(item.awaitingInvoiceQuantity)} {item.unit}</td>
            <td>{quantity(item.residueQuantity)} {item.unit}</td>
            <td>{quantity(item.returnedQuantity)} {item.unit}</td>
            <td className="rem-balance"><strong>{quantity(item.netBalance)} {item.unit}</strong></td>
            <td className="rem-balance"><strong>{typeof item.netBalanceValue === "number" ? money(item.netBalanceValue) : "—"}</strong></td>
            <td className="rem-stock" title={stock?.warehouses.map((entry) => `Armazém ${entry.code}: ${quantity(entry.onHand)} ${stock.unit}`).join(" · ")}>
              {stock?.error || !stock && stockState?.key === selected.key && stockState.error ? "Indisponível" :
                stock?.onHand !== null && stock?.onHand !== undefined ? `${quantity(stock.onHand)} ${stock.unit || item.unit || ""}` :
                  stock ? "Sem registro" : stockState?.key === selected.key && stockState.loading ? "Consultando…" : "—"}
            </td>
          </tr>; })}</tbody></table></div>
        <p className="rem-formula">Saldo líquido por item = contratado − remessa com NF − resíduo + devolvido. Uma devolução volta a compor o saldo a entregar.</p>
        <p className="rem-formula">Estoque atual na filial = soma do saldo físico (SB2) em todos os armazéns. Reservas e empenhos não são descontados.</p>
        <h4 className="rem-subtitle">Pedidos e notas vinculados</h4>
        <div className="rem-orders">{selected.snapshot?.orders.map((entry) => <div key={entry.number} className="rem-order"><div><strong>Pedido {entry.number}</strong><span>{entry.role === "BILLING" ? "Venda futura" : "Remessa"}</span></div>
          <p>Quantidade faturada: {quantity(entry.invoicedQuantity)}</p><p>{entry.invoices?.length ? entry.invoices.map((nf) => `NF ${nf.invoice}/${nf.series} · ${date(nf.issueDate)}`).join(" · ") : "Ainda sem NF"}</p></div>)}</div>
        <div className="rem-notes"><label>Previsão de entrega<input type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} /></label>
          <label>Observação da carteira<textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={2000} placeholder="Obra, contato, combinação de entrega…" /></label>
          <button className="primary-button" type="button" disabled={busy} onClick={() => void save()}>Salvar acompanhamento</button></div>
        <div className="rem-footer"><span>Acompanham: {[selected.assignee, selected.coAssignee].filter(Boolean).map((name) => name === username ? "você" : name).join(" e ")}</span>
          {owner && <><label>Responsável principal<select value={selected.assignee} onChange={(event) => void assign("assignee", event.target.value)}>
            <option value={username}>Minha carteira</option>{operators.filter((operator) => (operator.branchCodes === null || operator.branchCodes.includes(selected.branch)) && operator.username !== selected.coAssignee)
              .map((operator) => <option key={operator.username} value={operator.username}>{operator.username}</option>)}</select></label>
          <label>Segundo usuário<select value={selected.coAssignee ?? ""} onChange={(event) => void assign("coAssignee", event.target.value)}>
            <option value="">Nenhum</option>{operators.filter((operator) => (operator.branchCodes === null || operator.branchCodes.includes(selected.branch)) && operator.username !== selected.assignee)
              .map((operator) => <option key={operator.username} value={operator.username}>{operator.username}</option>)}</select></label>
          <button type="button" className="rem-remove" disabled={busy} onClick={() => void remove()}>Retirar da carteira</button></>}</div>
      </section>}
    </main>
    <style jsx>{`
      .rem-section{padding:22px}.rem-section h3{font-size:21px;font-weight:800}.rem-section p{color:var(--muted-foreground);margin-top:5px}
      .rem-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.rem-stats>div{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:18px}.rem-stats span{display:block;color:var(--muted-foreground);font-size:14px}.rem-stats strong{display:block;font-size:24px;margin-top:5px}
      .rem-heading{display:flex;justify-content:space-between;gap:18px;align-items:center;flex-wrap:wrap;margin-bottom:18px}.rem-heading input{width:min(100%,350px)}
      .rem-heading-details{min-width:0;flex:1 1 500px}.rem-customer-line{display:flex;align-items:end;gap:12px 16px;flex-wrap:wrap;margin-top:7px}.rem-customer-name{font-size:18px;line-height:1.3;align-self:center}.rem-customer-order{display:grid;gap:5px;font-size:13px;font-weight:650}.rem-customer-order input{width:min(260px,100%);min-height:40px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--background);color:var(--foreground)}.rem-save-order{min-height:40px}.rem-table-title,.rem-table-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.rem-table-title{justify-content:space-between;margin-top:20px}.rem-table-title .rem-subtitle{margin:0}.rem-stock-status{font-size:13px;margin:0 0 10px}
      .rem-form{display:flex;align-items:end;gap:12px;flex-wrap:wrap}.rem-form label,.rem-preview-actions label,.rem-notes label,.rem-footer label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:650}
      .rem-form input,.rem-form select,.rem-preview-actions select,.rem-heading input,.rem-notes input,.rem-notes textarea,.rem-footer select{border:1px solid var(--border);border-radius:8px;background:var(--background);color:var(--foreground);min-height:42px;padding:9px 11px}
      .rem-form input{width:170px}.rem-preview{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;border:1px solid var(--border);border-radius:10px;padding:16px;margin-top:18px}.rem-preview-actions{display:flex;align-items:end;gap:12px;flex-wrap:wrap}
      .rem-error,.rem-success,.rem-warning{padding:12px 15px;border-radius:9px;font-size:14px}.rem-error,.rem-warning{background:#fff0e9;color:#8d281f}.rem-success{background:#e9f7ee;color:#135c38}
      .rem-list{display:grid;gap:8px}.rem-list-item{display:flex;justify-content:space-between;text-align:left;gap:14px;padding:13px 15px;border:1px solid var(--border);border-radius:9px;background:var(--background);color:var(--foreground);cursor:pointer}.rem-list-item.is-selected{border-color:#277753;background:color-mix(in srgb,var(--background) 90%,#277753)}.rem-list-item span:last-child{text-align:right}.rem-list-item small,.rem-secondary{display:block;color:var(--muted-foreground);font-size:13px;margin-top:4px}
      .rem-table-hint{font-size:13px;margin:-4px 0 10px}.rem-table-wrap{max-width:100%;overflow-x:auto;border:1px solid var(--border);border-radius:9px}
      .rem-table{width:100%;min-width:1590px;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:14px}.rem-table th,.rem-table td{padding:12px 10px;vertical-align:middle;border-right:1px solid var(--border);border-bottom:1px solid var(--border)}
      .rem-table th{background:var(--secondary);font-weight:750;text-align:right;line-height:1.3}.rem-table th:first-child{position:sticky;left:0;z-index:2;width:370px;text-align:left;box-shadow:2px 0 0 var(--border)}.rem-table th:last-child{width:155px}.rem-table td{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;background:var(--card)}
      .rem-table tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--card) 94%,var(--secondary))}.rem-table th:last-child,.rem-table td:last-child{border-right:0}.rem-table tbody tr:last-child td{border-bottom:0}
      .rem-table .rem-product{position:sticky;left:0;z-index:1;text-align:left;white-space:normal;overflow-wrap:anywhere;box-shadow:2px 0 0 var(--border)}.rem-table .rem-product strong{display:block}.rem-table .rem-balance{font-weight:750;background:color-mix(in srgb,var(--card) 90%,#277753)}.rem-table tbody tr:nth-child(even) .rem-balance{background:color-mix(in srgb,var(--card) 85%,#277753)}.rem-table .rem-stock{font-weight:750}.rem-formula{font-size:13px;line-height:1.5}
      .rem-subtitle{font-size:17px;font-weight:800;margin:22px 0 10px}.rem-orders{display:grid;grid-template-columns:repeat(auto-fit,minmax(235px,1fr));gap:10px}.rem-order{border:1px solid var(--border);border-radius:9px;padding:13px}.rem-order>div{display:flex;justify-content:space-between;gap:8px}.rem-order span{font-size:13px;color:var(--muted-foreground)}
      .rem-notes{display:grid;gap:12px;margin-top:22px}.rem-notes textarea{width:100%;resize:vertical}.rem-notes input{width:200px}.rem-notes button{justify-self:start}
      .rem-footer{display:flex;gap:16px;align-items:end;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:16px;margin-top:20px;font-size:14px}.rem-remove{color:#a83226;border:0;background:none;text-decoration:underline;cursor:pointer}
      @media(max-width:850px){.rem-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.rem-list-item{flex-direction:column}.rem-list-item span:last-child{text-align:left}}
    `}</style>
  </div>;
}

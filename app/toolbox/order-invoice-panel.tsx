"use client";

import { useState } from "react";
import type { InvoiceOrders, OrderInvoice } from "@/lib/invoice-api";

type Mode = "order" | "invoice";
type Props = { branches: Record<string, string> };
const currentYear = new Date().getFullYear();
const dateLabel = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 ? `${digits.slice(6, 8)}/${digits.slice(4, 6)}/${digits.slice(0, 4)}` : value || "—";
};

export function OrderInvoicePanel({ branches }: Props) {
  const [mode, setMode] = useState<Mode>("order");
  const [branch, setBranch] = useState("0101");
  const [number, setNumber] = useState("");
  const [year, setYear] = useState(currentYear);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [orderInvoices, setOrderInvoices] = useState<OrderInvoice[] | null>(null);
  const [invoiceOrders, setInvoiceOrders] = useState<InvoiceOrders[] | null>(null);

  function clearResults() { setError(""); setOrderInvoices(null); setInvoiceOrders(null); }

  async function callApi(payload: Record<string, unknown>) {
    const response = await fetch("/api/toolbox/pedido-nf", { method: "POST", headers: { "content-type": "application/json" },
      credentials: "same-origin", body: JSON.stringify(payload) });
    const data = await response.json() as { ok?: boolean; error?: string; notes?: InvoiceOrders[];
      invoices?: OrderInvoice[]; totalPages?: number };
    if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível consultar o Protheus.");
    return data;
  }

  async function search(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); clearResults();
    if (!/^\d{1,12}$/.test(number)) { setError("Digite apenas o número, com até 12 dígitos."); return; }
    setBusy(true);
    try {
      if (mode === "invoice") {
        setProgress("Consultando a nota na filial…");
        const result = await callApi({ mode, branch, number });
        if (!Array.isArray(result.notes)) throw new Error("Resposta da consulta inválida.");
        setInvoiceOrders(result.notes);
      } else {
        const found = new Map<string, OrderInvoice>();
        for (const half of [1, 2] as const) {
          let totalPages = 1;
          for (let page = 1; page <= totalPages; page += 1) {
            setProgress(`Consultando ${half === 1 ? "janeiro a junho" : "julho a dezembro"} de ${year} · página ${page}…`);
            const result = await callApi({ mode, branch, number, year, half, page });
            if (!Array.isArray(result.invoices) || !Number.isSafeInteger(result.totalPages) ||
              result.totalPages! < 0 || result.totalPages! > 100) throw new Error("Paginação da consulta inválida.");
            totalPages = Math.max(1, result.totalPages!);
            for (const invoice of result.invoices) {
              const key = `${invoice.invoice}|${invoice.series}|${invoice.issueDate}`;
              const previous = found.get(key);
              if (previous) previous.items += invoice.items;
              else found.set(key, { ...invoice });
            }
          }
        }
        setOrderInvoices([...found.values()].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.invoice.localeCompare(a.invoice)));
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível consultar o Protheus."); }
    finally { setBusy(false); setProgress(""); }
  }

  return <div className="space-y-5">
    <section className="surface-card">
      <p className="section-eyebrow">PROTHEUS · CONSULTA POR FILIAL</p><h3>Pedido ↔ Nota fiscal</h3>
      <p className="toolbox-muted mt-2">Consulta somente de leitura pela SF2, usando o acesso do Protheus guardado em Administração.</p>
      <form className="mt-5 flex flex-wrap items-end gap-3" onSubmit={(event) => void search(event)}>
        <label className="filter-label">Buscar por<select className="clear-input mt-1 block min-w-44" value={mode} disabled={busy} onChange={(event) => { setMode(event.target.value as Mode); clearResults(); }}><option value="order">Número do pedido</option><option value="invoice">Número da NF</option></select></label>
        <label className="filter-label">Filial<select className="clear-input mt-1 block min-w-52" value={branch} disabled={busy} onChange={(event) => { setBranch(event.target.value); clearResults(); }}>{Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></label>
        <label className="filter-label">{mode === "order" ? "Pedido" : "Nota fiscal"}<input className="clear-input mt-1 block w-44" inputMode="numeric" autoComplete="off" value={number} disabled={busy} onChange={(event) => { setNumber(event.target.value.replace(/\D/g, "").slice(0, 12)); clearResults(); }} placeholder="Digite o número" required /></label>
        {mode === "order" && <label className="filter-label">Ano de emissão da NF<select className="clear-input mt-1 block min-w-28" value={year} disabled={busy} onChange={(event) => { setYear(Number(event.target.value)); clearResults(); }}>{Array.from({ length: currentYear - 2019 }, (_, index) => currentYear - index).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>}
        <button type="submit" className="primary-button" disabled={busy || !number}>{busy ? "Consultando…" : "Consultar"}</button>
      </form>
      {mode === "order" && <p className="toolbox-muted mt-3">O Protheus limita a consulta a seis meses. O site pesquisa as duas metades do ano escolhido; se houver notas em outro ano, consulte aquele ano também.</p>}
      {progress && <p className="toolbox-muted mt-3" role="status">{progress}</p>}
      {error && <p className="upload-error mt-3" role="alert">{error}</p>}
    </section>
    {orderInvoices && <section className="surface-card"><p className="section-eyebrow">RESULTADO · PEDIDO {number}</p><h3 className="mt-1">{orderInvoices.length} nota(s) em {year}</h3>
      {orderInvoices.length ? <div className="admin-table-scroll mt-4"><table className="toolbox-table"><thead><tr><th>Filial</th><th>NF</th><th>Série</th><th>Emissão</th><th>Cliente</th><th>Itens vinculados</th><th>Situação</th></tr></thead><tbody>{orderInvoices.map((row) => <tr key={`${row.invoice}|${row.series}|${row.issueDate}`}><td>{branch} · {branches[branch]}</td><td><strong>{row.invoice}</strong></td><td>{row.series}</td><td>{dateLabel(row.issueDate)}</td><td>{row.customerName || "—"}</td><td>{row.items}</td><td>{row.canceled ? "Cancelada" : "Válida"}</td></tr>)}</tbody></table></div>
        : <p className="toolbox-muted mt-3">Nenhuma nota encontrada para este pedido no ano escolhido. Confira a filial e tente outro ano.</p>}
    </section>}
    {invoiceOrders && <section className="surface-card"><p className="section-eyebrow">RESULTADO · NF {number}</p><h3 className="mt-1">{invoiceOrders.length} registro(s) na filial</h3>
      {invoiceOrders.length ? <div className="admin-table-scroll mt-4"><table className="toolbox-table"><thead><tr><th>Filial</th><th>NF / Série</th><th>Emissão</th><th>Pedidos vinculados</th><th>Cliente</th><th>Valor da NF</th><th>Situação</th></tr></thead><tbody>{invoiceOrders.map((row, index) => <tr key={`${row.invoice}|${row.series}|${index}`}><td>{branch} · {branches[branch]}</td><td><strong>{row.invoice} / {row.series}</strong></td><td>{dateLabel(row.issueDate)}</td><td>{row.orders.length ? row.orders.join(", ") : "Sem pedido informado nos itens"}</td><td>{row.customerName || "—"}</td><td>{row.totalValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td><td>{row.canceled ? "Cancelada" : "Válida"}</td></tr>)}</tbody></table></div>
        : <p className="toolbox-muted mt-3">NF não localizada nesta filial. Confira o número informado.</p>}
    </section>}
  </div>;
}

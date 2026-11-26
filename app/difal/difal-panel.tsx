"use client";

import { useState, type FormEvent } from "react";
import { Calculator, FileSearch2 } from "lucide-react";
import { branchStates } from "@/lib/fiscal-agenda";

type Line = { item: string; productCode: string; description: string; cfop: string; tes: string;
  total: number; origin: string | null; ncm: string | null; freight: number; base: number;
  interstateRate: number | null; destinationRate: number; difal: number | null; rateReason: string };
type Result = { branch: string; originState: string; destinationState: string;
  status: "contribuinte" | "sem-destino" | "interna" | "sem-aliquota" | "simulavel";
  order: { number: string; issueDate: string; status: string; freight: number; customerName: string; deliveryCity: string; items: number };
  customer: { code: string; store: string; taxId: string; stateRegistration: string; icmsTaxpayer: string };
  modalRate: { rate: number; source: string } | null;
  simulation: { lines: Line[]; totalBase: number; totalDifal: number | null; warnings: string[] } | null };

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const rate = (value: number | null) => value === null ? "Pendente" : `${value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

export function DifalPanel({ branches }: { branches: Record<string, string> }) {
  const [branch, setBranch] = useState("0101");
  const [number, setNumber] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null); setError(""); setLoading(true);
    try {
      const response = await fetch("/api/difal", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branch, number: number.trim() }), credentials: "same-origin" });
      const data = await response.json() as Result & { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível consultar o pedido.");
      setResult(data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível consultar o pedido."); }
    finally { setLoading(false); }
  }
  const statusMessage = result?.status === "contribuinte" ? "O cadastro identifica o cliente como contribuinte do ICMS. Esta simulação cobre apenas consumidor final não contribuinte." :
    result?.status === "interna" ? "A entrega está na mesma UF da filial. Não há DIFAL interestadual nesta simulação." :
    result?.status === "sem-destino" ? "A API não informou uma UF de entrega válida para simular o DIFAL." :
    result?.status === "sem-aliquota" ? "A alíquota modal desta UF ainda não está configurada nesta simulação." : "";

  return <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Simulador de DIFAL</h1></div>
      <nav className="flex flex-wrap items-center gap-3" aria-label="Menu principal"><a href="/" className="admin-link">Painel</a><a href="/fiscal" className="admin-link">Apuração Fiscal</a><a href="/transferencias" className="admin-link">Transferências</a><a href="/toolbox" className="admin-link">Toolbox</a><a href="/crm" className="admin-link">CRM Gerencial</a><a href="/crm-comercial" className="admin-link">CRM Comercial</a><a href="/pedido-nf" className="admin-link"><FileSearch2 size={15} /> Pedido ↔ NF</a><a href="/xml-recebidos" className="admin-link">XML Recebidos</a><a href="/admin" className="admin-link">Administração</a></nav>
    </div></header>
    <main className="site-container space-y-5 pb-16 pt-7">
      <div><p className="section-eyebrow">CONSULTA POR PEDIDO · SOMENTE ADMINISTRADOR</p><h2 className="page-title">Simulação de DIFAL</h2><p className="toolbox-muted mt-1">Venda interestadual para consumidor final não contribuinte. A consulta não altera o pedido, a nota ou a apuração.</p></div>
      <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">PROTHEUS</p><h3>Consultar pedido</h3></div></div>
        <form onSubmit={(event) => void submit(event)} className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-52 gap-1 text-sm font-medium">Filial<select value={branch} onChange={(event) => setBranch(event.target.value)} className="h-11 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3">
            {Object.keys(branchStates).map((code) => <option key={code} value={code}>{code} · {branches[code] || code}/{branchStates[code]}</option>)}
          </select></label>
          <label className="grid min-w-52 gap-1 text-sm font-medium">Número do pedido<input value={number} onChange={(event) => setNumber(event.target.value.replace(/\D/g, ""))} maxLength={12} required inputMode="numeric" placeholder="Ex.: 077401" className="h-11 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3" /></label>
          <button className="primary-button h-11" type="submit" disabled={loading || !number.trim()}><Calculator size={17} /> {loading ? "Consultando…" : "Simular DIFAL"}</button>
        </form>
        {error && <p role="alert" className="mt-4 rounded-lg bg-red-100 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      </section>
      {result && <>
        <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">PEDIDO {result.order.number}</p><h3>{result.order.customerName}</h3></div><span className="text-sm font-semibold">{result.originState} → {result.destinationState || "UF não informada"}</span></div>
          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><span className="toolbox-muted">Cliente</span><strong className="block">{result.customer.code}/{result.customer.store}</strong></div>
            <div><span className="toolbox-muted">Contribuinte ICMS</span><strong className="block">{result.customer.icmsTaxpayer === "2" ? "Não" : result.customer.icmsTaxpayer === "1" ? "Sim" : "Não identificado"}</strong></div>
            <div><span className="toolbox-muted">Inscrição estadual</span><strong className="block">{result.customer.stateRegistration || "Não informada"}</strong></div>
            <div><span className="toolbox-muted">Entrega</span><strong className="block">{result.order.deliveryCity || "Cidade não informada"}/{result.destinationState || "—"}</strong></div>
          </div>
          {statusMessage && <p className="mt-4 rounded-lg bg-amber-100 p-3 text-sm text-amber-950 dark:bg-amber-950/60 dark:text-amber-100">{statusMessage}</p>}
        </section>
        {result.simulation && <>
          <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">PRÉVIA · ALÍQUOTA MODAL</p><h3>Resultado estimado</h3></div><strong className="text-2xl text-emerald-700 dark:text-emerald-300">{result.simulation.totalDifal === null ? "Cálculo incompleto" : money(result.simulation.totalDifal)}</strong></div>
            <div className="grid gap-3 text-sm sm:grid-cols-3"><p><span className="toolbox-muted">Base estimada</span><strong className="block">{money(result.simulation.totalBase)}</strong></p><p><span className="toolbox-muted">Frete do pedido</span><strong className="block">{money(result.order.freight)}</strong></p><p><span className="toolbox-muted">Alíquota interna modal do destino</span><strong className="block">{rate(result.modalRate?.rate ?? null)}</strong></p></div>
            <p className="toolbox-muted mt-3 text-sm">Base estimada = valor dos itens + frete informado no pedido, rateado. DIFAL por item = base × (alíquota interna modal − alíquota interestadual). Fonte da alíquota: {result.modalRate?.source}.</p>
            <p className="toolbox-muted mt-2 text-sm">A origem de cada item vem do cadastro atual do produto no Protheus e pode diferir da origem informada na pré-nota ou NF-e. Prévia sem FCP, redução de base, benefícios ou regras especiais por NCM. Confira com a pré-nota ou XML antes de recolher.</p>
            {result.simulation.warnings.length > 0 && <ul className="mt-3 rounded-lg bg-amber-100 p-4 text-sm text-amber-950 dark:bg-amber-950/60 dark:text-amber-100">{result.simulation.warnings.map((warning, index) => <li key={index}>• {warning}</li>)}</ul>}
          </section>
          <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">ITENS</p><h3>Memória de cálculo</h3></div></div><div className="admin-table-scroll"><table className="w-full min-w-[1100px] text-sm"><thead><tr className="border-b text-left">{["Item / produto", "NCM", "Origem", "CFOP", "Mercadoria", "Frete", "Base", "Inter", "Destino", "DIFAL"].map((label) => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{result.simulation.lines.map((line) => <tr key={line.item} className="border-b"><td className="p-3"><strong>{line.item} · {line.productCode}</strong><small className="block toolbox-muted">{line.description}</small></td><td className="p-3">{line.ncm || "—"}</td><td className="p-3">{line.origin ?? "—"}</td><td className="p-3">{line.cfop || "—"}</td><td className="p-3 tabular-nums">{money(line.total)}</td><td className="p-3 tabular-nums">{money(line.freight)}</td><td className="p-3 tabular-nums">{money(line.base)}</td><td className="p-3">{rate(line.interstateRate)}</td><td className="p-3">{rate(line.destinationRate)}</td><td className="p-3 font-semibold tabular-nums">{line.difal === null ? "—" : money(line.difal)}</td></tr>)}</tbody></table></div></section>
        </>}
      </>}
    </main>
  </div>;
}

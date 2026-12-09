"use client";

import { useEffect, useState } from "react";

type Supplier = { cnpj: string; name: string };
const formatCnpj = (value: string) => value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

export function RhSuppliers() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [cnpj, setCnpj] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function reload() {
    const response = await fetch("/api/access/rh-suppliers", { cache: "no-store" });
    const data = await response.json() as { suppliers?: Supplier[]; error?: string };
    if (!response.ok || !data.suppliers) throw new Error(data.error ?? "Não foi possível carregar os fornecedores.");
    setSuppliers(data.suppliers);
  }
  useEffect(() => { void reload().catch((cause) => setError(String(cause))); }, []);
  async function change(value: string, active: boolean) {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/access/rh-suppliers", { method: active ? "POST" : "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cnpj: value }) });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Falha ao salvar.");
      await reload(); setCnpj(""); setMessage(active ? "Fornecedor incluído na restrição." : "Fornecedor retirado da restrição.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao salvar."); }
    finally { setBusy(false); }
  }
  const filtered = suppliers.filter((item) => `${item.cnpj} ${item.name}`.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")));
  return <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">FLUXO DE LANÇAMENTO</p><h3>Fornecedores restritos ao RH</h3></div><span className="surface-note">{suppliers.length} fornecedor(es)</span></div>
    <p className="access-description">Notas destes CNPJs ficam ocultas dos usuários comuns na etapa de vincular pedidos. RH e fiscal veem todas as notas, de todas as filiais. A lista inicial reúne os 79 fornecedores informados em 09/12/2026.</p>
    <form className="access-create-fields" onSubmit={(event) => { event.preventDefault(); void change(cnpj, true); }}><label>Novo CNPJ<input inputMode="numeric" value={cnpj} onChange={(event) => setCnpj(event.target.value)} placeholder="00.000.000/0000-00" /></label><button className="primary-button" type="submit" disabled={busy || cnpj.replace(/\D/g, "").length !== 14}>Adicionar fornecedor</button></form>
    <label className="filter-label">Pesquisar fornecedor<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome ou CNPJ" /></label>
    {message && <p role="status" className="upload-success">{message}</p>}{error && <p role="alert" className="upload-error">{error}</p>}
    <div className="access-account-list" style={{ maxHeight: 380, overflow: "auto" }}>{filtered.map((item) => <div key={item.cnpj} className="access-account-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: 12 }}><span><strong>{item.name || "Fornecedor"}</strong><br />{formatCnpj(item.cnpj)}</span><button type="button" className="text-button" disabled={busy} onClick={() => { if (window.confirm(`Retirar ${formatCnpj(item.cnpj)} da lista restrita?`)) void change(item.cnpj, false); }}>Retirar</button></div>)}</div>
  </section>;
}

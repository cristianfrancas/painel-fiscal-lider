"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { PricingProduct, PricingTablePrice } from "@/lib/pricing-protheus";

type Competitor = { id: string; name: string; website: string; city: string; state: string; region: string; segment: string;
  channel: "atacado" | "varejo" | "ambos"; zipCode: string; branchCodes: string[]; frequency: "manual" | "diaria" | "semanal" | "mensal"; active: number };
type Link = { id: string; competitorId: string; branch: string; productCode: string; productUrl: string; classification: string };
type Observation = { id: string; linkId: string; priceCents: number | null; ourBasePriceCents: number | null; status: string; message: string | null;
  productName: string | null; availability: string | null; observedAt: string; sourceUrl: string };
type Market = { competitors: Competitor[]; links: Link[]; observations: Observation[] };
type ProductList = { products: PricingProduct[]; page: number; total: number; totalPages: number; checkedAt: string };
type ProductDetail = { product: PricingProduct; prices: PricingTablePrice[];
  stock: { warehouse: string; onHand: number; available: number }[]; checkedAt: string; notices: string[] };
const money = (value: number | null) => value === null ? "Indisponível" :
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const stamp = (value: string) => new Date(value).toLocaleString("pt-BR");
const blankCompetitor: Omit<Competitor, "id" | "active"> & { active: boolean } = {
  name: "", website: "", city: "", state: "", region: "", segment: "", channel: "varejo",
  zipCode: "", branchCodes: [], frequency: "manual", active: true,
};

async function readJson<T>(url: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir a consulta.");
  return data;
}

export function PricingDashboard({ owner, branches }: { owner: boolean; branches: [string, string][] }) {
  const [tab, setTab] = useState<"overview" | "catalog" | "market">("overview");
  const [branch, setBranch] = useState(branches[0]?.[0] ?? "");
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<ProductList | null>(null);
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [market, setMarket] = useState<Market>({ competitors: [], links: [], observations: [] });
  const [competitor, setCompetitor] = useState({ ...blankCompetitor, branchCodes: branches.map(([code]) => code) });
  const [editId, setEditId] = useState("");
  const [link, setLink] = useState({ competitorId: "", branch: branches[0]?.[0] ?? "", productCode: "", productUrl: "", classification: "pendente" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadMarket = useCallback(async () => {
    const data = await readJson<Market>("/api/pricing/market");
    setMarket(data);
  }, []);
  useEffect(() => {
    void readJson<Market>("/api/pricing/market").then(setMarket).catch((err) => setError(err.message));
  }, []);

  async function run(label: string, task: () => Promise<void>) {
    setBusy(label); setError(""); setMessage("");
    try { await task(); } catch (err) { setError(err instanceof Error ? err.message : "Falha na consulta."); }
    finally { setBusy(""); }
  }
  async function search(page = 1) {
    await run("products", async () => {
      const params = new URLSearchParams({ branch, q: query.trim(), page: String(page) });
      setProducts(await readJson<ProductList>(`/api/pricing/products?${params}`)); setDetail(null);
      setTab("catalog");
    });
  }
  async function openProduct(code: string) {
    await run("detail", async () => {
      setDetail(await readJson<ProductDetail>(`/api/pricing/products?${new URLSearchParams({ branch, code })}`));
      setLink((current) => ({ ...current, branch, productCode: code }));
    });
  }
  async function saveCompetitor() {
    await run("competitor", async () => {
      await readJson("/api/pricing/market", { action: "save-competitor", ...competitor, id: editId || undefined });
      await loadMarket(); setEditId(""); setCompetitor({ ...blankCompetitor, branchCodes: branches.map(([code]) => code) });
      setMessage("Concorrente salvo. Cadastre uma página de produto para pesquisar um preço real.");
    });
  }
  async function saveLink() {
    await run("link", async () => {
      await readJson("/api/pricing/market", { action: "save-link", ...link });
      await loadMarket(); setLink({ ...link, productUrl: "" });
      setMessage("Página vinculada. Use Pesquisar preço para consultar os dados públicos.");
    });
  }
  function edit(row: Competitor) {
    setEditId(row.id);
    setCompetitor({ name: row.name, website: row.website, city: row.city, state: row.state,
      region: row.region, segment: row.segment, channel: row.channel, zipCode: row.zipCode,
      branchCodes: row.branchCodes, frequency: row.frequency, active: Boolean(row.active) });
    setTab("market");
  }
  const latest = (id: string) => market.observations.find((row) => row.linkId === id);
  const priced = market.links.filter((row) => latest(row.id)?.status === "encontrado").length;

  return <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder" /></div><strong className="brand-title">Pricing Intelligence</strong></div>
      <Link className="admin-link" href="/">Voltar ao início</Link>
    </div></header>
    <main className="site-container pricing-layout pb-16 pt-7">
      <section className="pricing-hero"><div><p className="section-eyebrow">LÍDER · INTELIGÊNCIA DE PREÇOS</p><h1>Preços com fonte e contexto</h1>
        <p>Consulte produtos do Protheus por filial, organize concorrentes e acompanhe preços públicos confirmados.</p></div>
        <span className="pricing-phase">Fase 1 em operação</span></section>
      <nav className="pricing-tabs" aria-label="Áreas do Pricing">
        {([ ["overview", "Visão geral"], ["catalog", "Produtos e preços"], ["market", "Concorrentes e pesquisa"] ] as const).map(([key, label]) =>
          <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>)}
      </nav>
      {error && <p className="pricing-error" role="alert">{error}</p>}
      {message && <p className="pricing-success" role="status">{message}</p>}
      {tab === "overview" && <>
        <div className="pricing-metrics"><article><span>Concorrentes ativos</span><strong>{market.competitors.filter((row) => row.active).length}</strong><small>cadastrados no painel</small></article>
          <article><span>Produtos vinculados</span><strong>{market.links.length}</strong><small>com endereço público</small></article>
          <article><span>Preços encontrados</span><strong>{priced}</strong><small>última consulta por vínculo</small></article></div>
        <section className="pricing-card"><h2>O que está disponível agora</h2><p>O catálogo consulta SB1 e as tabelas DA0/DA1 do Protheus, sem alterar o ERP. O estoque consulta SB2. Cada preço concorrente vem de uma página cadastrada e mantém data, fonte e histórico.</p>
          <p>O custo real por filial não está nesta API. Por isso, margem, rentabilidade e preço sugerido ainda não são calculados. O campo de referência B1_PRV1 é preço de venda, embora a API da tabela o chame de <code>costPrice</code>.</p>
          <div className="pricing-actions"><button className="primary-button" type="button" onClick={() => setTab("catalog")}>Consultar produtos</button>
            <button className="pricing-secondary" type="button" onClick={() => setTab("market")}>Cadastrar concorrentes</button></div></section>
      </>}
      {tab === "catalog" && <>
        <section className="pricing-card"><h2>Produtos e preços do Protheus</h2><p>Pesquisa ao vivo por código ou descrição. Valores da filial selecionada; custo real indisponível.</p>
          <form className="pricing-search" onSubmit={(event) => { event.preventDefault(); void search(); }}>
            <label>Filial<select value={branch} onChange={(event) => { setBranch(event.target.value); setProducts(null); setDetail(null); }}>{branches.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></label>
            <label>Produto<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Código ou descrição" maxLength={60} /></label>
            <button className="primary-button" disabled={!!busy || !branch}>Consultar</button></form></section>
        {products && <section className="pricing-card"><div className="pricing-section-head"><h2>Resultados</h2><small>{products.total} produto(s) · consulta em {stamp(products.checkedAt)}</small></div>
          <div className="pricing-scroll"><table className="pricing-table"><thead><tr><th>Código</th><th>Descrição</th><th>Grupo</th><th>Un.</th><th>NCM</th><th>Preço base</th><th></th></tr></thead>
            <tbody>{products.products.map((row) => <tr key={row.code}><td>{row.code}</td><td>{row.description}</td><td>{row.groupName || row.group}</td><td>{row.unit}</td><td>{row.ncm || "—"}</td><td>{money(row.salesPrice)}</td>
              <td><button className="pricing-link" type="button" disabled={!!busy} onClick={() => void openProduct(row.code)}>Detalhes</button></td></tr>)}</tbody></table></div>
          {products.products.length === 0 && <p>Nenhum produto encontrado nessa filial.</p>}
          <div className="pricing-actions"><button className="pricing-secondary" disabled={!!busy || products.page <= 1} onClick={() => void search(products.page - 1)}>Anterior</button>
            <span>Página {products.page} de {products.totalPages}</span><button className="pricing-secondary" disabled={!!busy || products.page >= products.totalPages} onClick={() => void search(products.page + 1)}>Próxima</button></div></section>}
        {detail && <section className="pricing-card"><div className="pricing-section-head"><div><small>PRODUTO · {branch}</small><h2>{detail.product.code} · {detail.product.description}</h2></div><small>Atualizado em {stamp(detail.checkedAt)}</small></div>
          <p>Grupo: {detail.product.groupName || detail.product.group || "—"} · NCM: {detail.product.ncm || "—"} · EAN: {detail.product.barcode || "—"}</p>
          <div className="pricing-metrics"><article><span>Preço base SB1</span><strong>{money(detail.product.salesPrice)}</strong><small>B1_PRV1 · preço de venda</small></article>
            <article><span>Tabelas de preço</span><strong>{detail.prices.length}</strong><small>linhas ativas retornadas</small></article>
            <article><span>Custo real</span><strong>Indisponível</strong><small>aguardando dados da TI</small></article></div>
          {detail.notices.map((note) => <p className="pricing-note" key={note}>{note}</p>)}
          <h3>Tabelas de venda</h3><div className="pricing-scroll"><table className="pricing-table"><thead><tr><th>Tabela</th><th>UF</th><th>Preço</th><th>Vigência</th></tr></thead><tbody>
            {detail.prices.map((price, index) => <tr key={`${price.tableCode}-${index}`}><td>{price.tableCode} · {price.tableDescription}</td><td>{price.state || "—"}</td><td>{price.usesBasePrice ? "Usa preço base" : money(price.salePrice)}</td><td>{price.validFrom || "—"}</td></tr>)}</tbody></table></div>
          {!detail.prices.length && <p>Nenhuma linha de tabela ativa encontrada para este produto.</p>}
          <h3>Estoque por armazém</h3><div className="pricing-scroll"><table className="pricing-table"><thead><tr><th>Armazém</th><th>Saldo atual</th><th>Disponível</th></tr></thead><tbody>{detail.stock.map((row, index) => <tr key={`${row.warehouse}-${index}`}><td>{row.warehouse}</td><td>{row.onHand}</td><td>{row.available}</td></tr>)}</tbody></table></div>
          {!detail.stock.length && <p>Estoque não retornado para esta filial.</p>}
          {owner && <button className="pricing-secondary" type="button" onClick={() => setTab("market")}>Vincular a um concorrente</button>}</section>}
      </>}
      {tab === "market" && <>
        <section className="pricing-card"><div className="pricing-section-head"><div><h2>Concorrentes</h2><p>Cadastre domínios públicos HTTPS e as filiais que deseja comparar.</p></div><small>{market.competitors.length} cadastrado(s)</small></div>
          {owner && <form onSubmit={(event) => { event.preventDefault(); void saveCompetitor(); }} className="pricing-form">
            <label>Nome<input required value={competitor.name} onChange={(e) => setCompetitor({ ...competitor, name: e.target.value })} /></label>
            <label>Site HTTPS<input required type="url" placeholder="https://exemplo.com.br" value={competitor.website} onChange={(e) => setCompetitor({ ...competitor, website: e.target.value })} /></label>
            <label>Cidade<input value={competitor.city} onChange={(e) => setCompetitor({ ...competitor, city: e.target.value })} /></label>
            <label>UF<input maxLength={2} value={competitor.state} onChange={(e) => setCompetitor({ ...competitor, state: e.target.value.toUpperCase() })} /></label>
            <label>Região<input value={competitor.region} onChange={(e) => setCompetitor({ ...competitor, region: e.target.value })} /></label>
            <label>Segmento<input value={competitor.segment} onChange={(e) => setCompetitor({ ...competitor, segment: e.target.value })} /></label>
            <label>Canal<select value={competitor.channel} onChange={(e) => setCompetitor({ ...competitor, channel: e.target.value as Competitor["channel"] })}><option value="varejo">Varejo</option><option value="atacado">Atacado</option><option value="ambos">Ambos</option></select></label>
            <label>CEP de referência<input value={competitor.zipCode} onChange={(e) => setCompetitor({ ...competitor, zipCode: e.target.value })} /></label>
            <label>Frequência desejada<select value={competitor.frequency} onChange={(e) => setCompetitor({ ...competitor, frequency: e.target.value as Competitor["frequency"] })}><option value="manual">Manual</option><option value="diaria">Diária</option><option value="semanal">Semanal</option><option value="mensal">Mensal</option></select></label>
            <label>Situação<select value={competitor.active ? "1" : "0"} onChange={(e) => setCompetitor({ ...competitor, active: e.target.value === "1" })}><option value="1">Ativo</option><option value="0">Inativo</option></select></label>
            <fieldset className="pricing-branches"><legend>Filiais relacionadas</legend>{branches.map(([code, name]) => <label key={code}><input type="checkbox" checked={competitor.branchCodes.includes(code)} onChange={() => setCompetitor({ ...competitor,
              branchCodes: competitor.branchCodes.includes(code) ? competitor.branchCodes.filter((item) => item !== code) : [...competitor.branchCodes, code] })} />{code} · {name}</label>)}</fieldset>
            <div className="pricing-actions"><button className="primary-button" disabled={!!busy}>{editId ? "Salvar alterações" : "Cadastrar concorrente"}</button>{editId && <button type="button" className="pricing-secondary" onClick={() => { setEditId(""); setCompetitor({ ...blankCompetitor, branchCodes: branches.map(([code]) => code) }); }}>Cancelar edição</button>}</div></form>}
          <div className="pricing-competitors">{market.competitors.map((row) => <article key={row.id}><div><strong>{row.name}</strong><small>{row.city}{row.state ? `/${row.state}` : ""} · {row.channel} · {row.active ? "Ativo" : "Inativo"}</small><a href={row.website} target="_blank" rel="noopener noreferrer">{row.website}</a><small>Filiais: {row.branchCodes.join(", ") || "nenhuma"} · Frequência desejada: {row.frequency}</small></div>
            {owner && <div className="pricing-actions"><button className="pricing-secondary" type="button" onClick={() => edit(row)}>Editar</button><button className="pricing-secondary" type="button" disabled={!!busy || !row.active} onClick={() => void run(`test-${row.id}`, async () => { const result = await readJson<{ status: number; structuredProducts: number }>("/api/pricing/market", { action: "test-competitor", id: row.id }); setMessage(`Site ${row.name} acessível (HTTP ${result.status}); ${result.structuredProducts} produto(s) estruturado(s) na página inicial. Isso não confirma autorização de coleta.`); })}>Testar conexão</button></div>}</article>)}</div>
          {!market.competitors.length && <p>Cadastre o primeiro concorrente para começar os testes reais.</p>}
        </section>
        {owner && <section className="pricing-card"><h2>Vincular página de produto</h2><p>Confirme a correspondência entre nosso código e a página pública do concorrente. A busca usa somente a URL vinculada.</p>
          <form className="pricing-form" onSubmit={(event) => { event.preventDefault(); void saveLink(); }}>
            <label>Concorrente<select required value={link.competitorId} onChange={(e) => setLink({ ...link, competitorId: e.target.value })}><option value="">Selecione</option>{market.competitors.filter((row) => row.active).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
            <label>Filial<select value={link.branch} onChange={(e) => setLink({ ...link, branch: e.target.value })}>{branches.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></label>
            <label>Código Líder<input required value={link.productCode} onChange={(e) => setLink({ ...link, productCode: e.target.value })} /></label>
            <label>Correspondência<select value={link.classification} onChange={(e) => setLink({ ...link, classification: e.target.value })}><option value="pendente">Pendente de validação</option><option value="identico">Produto idêntico</option><option value="equivalente">Tecnicamente equivalente</option><option value="similar">Similar</option></select></label>
            <label className="pricing-wide">URL do produto<input required type="url" placeholder="https://concorrente.com.br/produto/..." value={link.productUrl} onChange={(e) => setLink({ ...link, productUrl: e.target.value })} /></label>
            <button className="primary-button" disabled={!!busy}>Salvar vínculo</button></form></section>}
        <section className="pricing-card"><h2>Pesquisa e histórico</h2><p>O valor só aparece quando a página informa um preço em BRL nos dados estruturados. Falhas e ausência de preço ficam registradas, sem criar valor zero.</p>
          <div className="pricing-scroll"><table className="pricing-table"><thead><tr><th>Produto Líder</th><th>Concorrente</th><th>Correspondência</th><th>Preço base Líder</th><th>Preço público</th><th>Diferença</th><th>Consulta</th><th>Fonte</th><th></th></tr></thead><tbody>
            {market.links.map((row) => { const obs = latest(row.id); const comp = market.competitors.find((item) => item.id === row.competitorId); const comparable = (row.classification === "identico" || row.classification === "equivalente") && obs?.priceCents != null && obs.ourBasePriceCents != null; return <tr key={row.id}><td>{row.branch} · {row.productCode}</td><td>{comp?.name || "—"}</td><td>{owner ? <select className="pricing-classification" aria-label={`Classificar produto ${row.productCode}`} value={row.classification} disabled={!!busy} onChange={(event) => { const classification = event.target.value; void run(`classify-${row.id}`, async () => { await readJson("/api/pricing/market", { action: "classify-link", id: row.id, classification }); await loadMarket(); setMessage("Correspondência atualizada."); }); }}><option value="pendente">Pendente</option><option value="identico">Idêntico</option><option value="equivalente">Equivalente</option><option value="similar">Similar</option><option value="rejeitado">Rejeitado</option></select> : row.classification}</td><td>{obs?.ourBasePriceCents != null ? money(obs.ourBasePriceCents / 100) : "—"}</td><td>{obs?.priceCents != null ? money(obs.priceCents / 100) : obs?.status === "erro" ? "Falha" : "Não encontrado"}{obs?.message && <small className="pricing-cell-note">{obs.message}</small>}</td><td>{comparable ? money((obs.ourBasePriceCents! - obs.priceCents!) / 100) : "Aguardando validação"}</td><td>{obs ? stamp(obs.observedAt) : "Nunca"}</td><td><a href={row.productUrl} target="_blank" rel="noopener noreferrer">Abrir página</a></td><td>{owner && <button className="pricing-link" type="button" disabled={!!busy || !comp?.active || row.classification === "rejeitado"} onClick={() => void run(`research-${row.id}`, async () => { const result = await readJson<{ observation: Observation }>("/api/pricing/market", { action: "research-link", id: row.id }); await loadMarket(); setMessage(result.observation.priceCents != null ? `Preço público registrado: ${money(result.observation.priceCents / 100)}.` : result.observation.message || "Preço não encontrado."); })}>Pesquisar preço</button>}</td></tr>; })}</tbody></table></div>
          {!market.links.length && <p>Nenhum produto vinculado ainda.</p>}
          {market.observations.length > 0 && <details><summary>Histórico de pesquisas ({market.observations.length})</summary><div className="pricing-scroll"><table className="pricing-table"><thead><tr><th>Data</th><th>Produto</th><th>Resultado</th><th>Fonte</th></tr></thead><tbody>{market.observations.map((row) => { const found = market.links.find((item) => item.id === row.linkId); return <tr key={row.id}><td>{stamp(row.observedAt)}</td><td>{found?.branch} · {found?.productCode}</td><td>{row.priceCents != null ? money(row.priceCents / 100) : row.message || row.status}</td><td><a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">Página</a></td></tr>; })}</tbody></table></div></details>}
        </section>
      </>}
    </main>
  </div>;
}

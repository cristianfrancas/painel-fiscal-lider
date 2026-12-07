"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { PricingProduct, PricingPurchase, PricingTablePrice } from "@/lib/pricing-protheus";
import type { MarketSuggestion } from "@/lib/pricing-similarity";

type Competitor = { id: string; name: string; website: string; city: string; state: string; region: string; segment: string;
  channel: "atacado" | "varejo" | "ambos"; zipCode: string; branchCodes: string[]; frequency: "manual" | "diaria" | "semanal" | "mensal"; active: number };
type Link = { id: string; competitorId: string; branch: string; productCode: string; productUrl: string; classification: string };
type Observation = { id: string; linkId: string; priceCents: number | null; ourBasePriceCents: number | null; status: string; message: string | null;
  productName: string | null; availability: string | null; observedAt: string; sourceUrl: string };
type Market = { competitors: Competitor[]; links: Link[]; observations: Observation[] };
type ProductList = { products: PricingProduct[]; page: number; total: number; totalPages: number; checkedAt: string };
type ProductDetail = { product: PricingProduct; prices: PricingTablePrice[];
  stock: { warehouse: string; onHand: number; available: number }[]; checkedAt: string; notices: string[] };
type Purchases = { purchases: Record<string, PricingPurchase>; partial: boolean; checkedAt: string };
type Suggestions = { suggestions: Record<string, MarketSuggestion[]>; catalogUrls: number; checkedAt: string };
type Preview = { priceCents: number | null; currency: string; productName: string | null; message: string | null; status: string };
type Catalog = { items: { url: string; name: string; priceCents: number | null; availability: string | null;
  status: string; message: string | null; checkedAt: string }[]; page: number; total: number;
  totalPages: number; catalogCheckedAt: string };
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
  const [tab, setTab] = useState<"overview" | "catalog" | "prices" | "market">("overview");
  const [branch, setBranch] = useState(branches[0]?.[0] ?? "");
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<ProductList | null>(null);
  const [purchases, setPurchases] = useState<Purchases | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [previews, setPreviews] = useState<Record<string, Preview>>({});
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [purchaseWarning, setPurchaseWarning] = useState("");
  const [suggestionWarning, setSuggestionWarning] = useState("");
  const [selectedCompetitorId, setSelectedCompetitorId] = useState("");
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [market, setMarket] = useState<Market>({ competitors: [], links: [], observations: [] });
  const [catalogCompetitorSelection, setCatalogCompetitorSelection] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogAppliedQuery, setCatalogAppliedQuery] = useState("");
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [pricesLoading, setPricesLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [catalogReload, setCatalogReload] = useState(0);
  const catalogForceRefresh = useRef(false);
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
  const catalogCompetitors = market.competitors.filter((row) => row.active &&
    row.branchCodes.some((code) => branches.some(([allowed]) => allowed === code)));
  const catalogCompetitorId = catalogCompetitors.some((row) => row.id === catalogCompetitorSelection)
    ? catalogCompetitorSelection : catalogCompetitors[0]?.id ?? "";
  useEffect(() => {
    if (tab !== "prices" || !catalogCompetitorId) return;
    let active = true;
    const force = catalogForceRefresh.current;
    catalogForceRefresh.current = false;
    const params = new URLSearchParams({ competitorId: catalogCompetitorId, page: String(catalogPage), q: catalogAppliedQuery });
    if (force) params.set("refresh", "1");
    void readJson<Catalog>(`/api/pricing/catalog?${params}`)
      .then((data) => { if (active) setCatalog(data); })
      .catch((err) => { if (active) setCatalogError(err instanceof Error ? err.message : "Não foi possível consultar o catálogo."); })
      .finally(() => { if (active) setPricesLoading(false); });
    return () => { active = false; };
  }, [tab, catalogCompetitorId, catalogPage, catalogAppliedQuery, catalogReload]);
  useEffect(() => {
    if (!branch) return;
    let cancelled = false;
    void readJson<ProductList>(`/api/pricing/products?${new URLSearchParams({ branch, q: "", page: "1" })}`)
      .then((data) => { if (!cancelled) setProducts(data); })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setCatalogLoading(false); });
    return () => { cancelled = true; };
  }, [branch]);
  useEffect(() => {
    if (!products?.products.length || !branch) return;
    let cancelled = false;
    const codes = products.products.map((item) => item.code).join(",");
    void readJson<Purchases>(`/api/pricing/purchases?${new URLSearchParams({ branch, codes })}`)
      .then((data) => { if (!cancelled) setPurchases(data); })
      .catch((err) => { if (!cancelled) setPurchaseWarning(err.message); });
    return () => { cancelled = true; };
  }, [products, branch]);
  const activeCompetitors = market.competitors.filter((row) => row.active && row.branchCodes.includes(branch));
  const chosenCompetitorId = activeCompetitors.some((row) => row.id === selectedCompetitorId) ? selectedCompetitorId : activeCompetitors[0]?.id ?? "";
  useEffect(() => {
    if (!products?.products.length || !chosenCompetitorId || !branch) return;
    let cancelled = false;
    void readJson<Suggestions>("/api/pricing/suggestions", { action: "suggest", competitorId: chosenCompetitorId, branch,
      products: products.products.map(({ code, description, barcode }) => ({ code, description, barcode })) })
      .then(async (data) => {
        if (cancelled) return;
        setSuggestions(data);
        const examples = products.products.map((product) => ({ product, candidate: data.suggestions[product.code]?.[0] }))
          .filter((item) => item.candidate && item.candidate.score >= 80).slice(0, 3);
        const found = await Promise.allSettled(examples.map(async ({ product, candidate }) => {
          const result = await readJson<{ preview: Preview }>("/api/pricing/suggestions", {
            action: "preview", competitorId: chosenCompetitorId, branch, url: candidate!.url,
          });
          return { code: product.code, preview: result.preview };
        }));
        if (!cancelled) setPreviews(Object.fromEntries(found.filter((item) => item.status === "fulfilled")
          .map((item) => [item.value.code, item.value.preview])));
      })
      .catch((err) => { if (!cancelled) setSuggestionWarning(err.message); });
    return () => { cancelled = true; };
  }, [products, chosenCompetitorId, branch]);

  async function run(label: string, task: () => Promise<void>) {
    setBusy(label); setError(""); setMessage("");
    try { await task(); } catch (err) { setError(err instanceof Error ? err.message : "Falha na consulta."); }
    finally { setBusy(""); }
  }
  function prepareCatalogLoad() {
    setPricesLoading(true); setCatalogError(""); setCatalog(null);
  }
  async function search(page = 1) {
    await run("products", async () => {
      const params = new URLSearchParams({ branch, q: query.trim(), page: String(page) });
      setPurchases(null); setSuggestions(null); setPreviews({}); setPurchaseWarning(""); setSuggestionWarning("");
      setProducts(await readJson<ProductList>(`/api/pricing/products?${params}`)); setDetail(null);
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
  const rows = products?.products ?? [];
  const purchaseCount = rows.filter((row) => purchases?.purchases[row.code]).length;
  const lowSpread = rows.filter((row) => {
    const buy = purchases?.purchases[row.code];
    return buy && row.salesPrice != null && row.salesPrice <= buy.unitPrice * 1.15;
  });
  const promotionCandidates = rows.filter((row) => {
    const buy = purchases?.purchases[row.code];
    return buy && row.salesPrice != null && row.salesPrice >= buy.unitPrice * 1.35;
  });
  const competitorName = activeCompetitors.find((item) => item.id === chosenCompetitorId)?.name ?? "concorrente";
  const matchedCount = rows.filter((row) => (suggestions?.suggestions[row.code]?.length ?? 0) > 0).length;
  const purchaseDate = (value: string) => /^\d{8}$/.test(value) ? `${value.slice(6, 8)}/${value.slice(4, 6)}/${value.slice(0, 4)}` : value;
  async function previewSuggestion(row: PricingProduct, suggestion: MarketSuggestion) {
    await run(`preview-${row.code}`, async () => {
      const result = await readJson<{ preview: Preview }>("/api/pricing/suggestions", {
        action: "preview", competitorId: chosenCompetitorId, branch, url: suggestion.url,
      });
      setPreviews((current) => ({ ...current, [row.code]: result.preview }));
    });
  }
  async function linkSuggestion(row: PricingProduct, suggestion: MarketSuggestion) {
    await run(`link-${row.code}`, async () => {
      await readJson("/api/pricing/market", { action: "save-link", competitorId: chosenCompetitorId,
        branch, productCode: row.code, productUrl: suggestion.url, classification: "pendente" });
      await loadMarket();
      setMessage(`Possível correspondência de ${row.code} salva para conferência. O preço só será comparado após validar a equivalência.`);
    });
  }

  return <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
    <header className="site-header"><div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder" /></div><strong className="brand-title">Pricing Intelligence</strong></div>
      <Link className="admin-link" href="/" onClick={(event) => { event.preventDefault(); window.location.assign("/"); }}>Voltar ao início</Link>
    </div></header>
    <main className="site-container pricing-layout pb-16 pt-7">
      <section className="pricing-hero"><div><p className="section-eyebrow">LÍDER · INTELIGÊNCIA DE PREÇOS</p><h1>Preços com fonte e contexto</h1>
        <p>Consulte produtos do Protheus por filial, organize concorrentes e acompanhe preços públicos confirmados.</p></div>
        <span className="pricing-phase">Fase 1 em operação</span></section>
      <nav className="pricing-tabs" aria-label="Áreas do Pricing">
        {([ ["overview", "Visão geral"], ["catalog", "Produtos e preços"], ["prices", "Preços da concorrência"], ["market", "Concorrentes e pesquisa"] ] as const).map(([key, label]) =>
          <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => {
            if (key === "prices" && tab !== "prices") prepareCatalogLoad();
            setTab(key);
          }}>{label}</button>)}
      </nav>
      {error && <p className="pricing-error" role="alert">{error}</p>}
      {message && <p className="pricing-success" role="status">{message}</p>}
      {(tab === "overview" || tab === "catalog") && <>
        {tab === "overview" && <><div className="pricing-metrics">
          <article><span>Produtos da filial</span><strong>{products?.total?.toLocaleString("pt-BR") ?? (catalogLoading ? "Carregando…" : "—")}</strong><small>catálogo disponível, 50 por página</small></article>
          <article><span>Com compra externa</span><strong>{purchases ? purchaseCount : "…"}</strong><small>dos {rows.length} produtos desta página</small></article>
          <article><span>Possíveis pares no mercado</span><strong>{suggestions ? matchedCount : "…"}</strong><small>dos {rows.length} produtos desta página</small></article></div>
          <section className="pricing-card"><div className="pricing-section-head"><div><h2>Pontos para revisar nesta página</h2><p>Triagem automática do catálogo; confirme impostos, frete, unidade e custo antes de alterar preços.</p></div><small>Filial {branch}</small></div>
            <div className="pricing-insights"><div><strong>{lowSpread.length}</strong><span>preços de venda até 15% acima da última compra externa</span><small>Conferir possível aperto de preço</small></div>
              <div><strong>{promotionCandidates.length}</strong><span>preços de venda pelo menos 35% acima da última compra externa</span><small>Revisar oportunidades de promoção</small></div>
              <div><strong>{priced}</strong><span>preços públicos consultados</span><small>Em {market.links.length} vínculos salvos</small></div></div>
            {purchases && <div className="pricing-review-lists"><div><h3>Conferir preços</h3>{lowSpread.length ? <ul>{lowSpread.slice(0, 5).map((row) => <li key={row.code}><strong>{row.code}</strong> · {row.description} <small>Venda {money(row.salesPrice)} · compra {money(purchases.purchases[row.code].unitPrice)}</small></li>)}</ul> : <p>Nenhum produto nesta página atingiu esse critério.</p>}</div>
              <div><h3>Revisar para promoção</h3>{promotionCandidates.length ? <ul>{promotionCandidates.slice(0, 5).map((row) => <li key={row.code}><strong>{row.code}</strong> · {row.description} <small>Venda {money(row.salesPrice)} · compra {money(purchases.purchases[row.code].unitPrice)}</small></li>)}</ul> : <p>Nenhum produto nesta página atingiu esse critério.</p>}</div></div>}
            <p className="pricing-note">A última compra de fornecedor externo é apenas uma referência; transferências entre filiais ficam fora. Ela não representa o custo médio, nem considera tributos, frete, despesas ou condições comerciais. Estes indicadores não são margem nem recomendação automática de desconto.</p>
          </section></>}
        <section className="pricing-card"><div className="pricing-section-head"><div><h2>Catálogo de produtos e preços</h2><p>A listagem abre automaticamente com os grupos comerciais de construção a seco e seus acessórios. Combustível, uso interno, matérias-primas, solar e avarias ficam fora desta análise. Pesquise por código ou descrição e navegue por todas as páginas.</p></div><small>{products?.total?.toLocaleString("pt-BR") ?? "…"} produto(s)</small></div>
          <form className="pricing-search" onSubmit={(event) => { event.preventDefault(); void search(); }}>
            <label>Filial<select value={branch} onChange={(event) => { setCatalogLoading(true); setBranch(event.target.value); setQuery(""); setProducts(null); setPurchases(null); setSuggestions(null); setPreviews({}); setDetail(null); }}>{branches.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></label>
            <label>Produto<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Código ou descrição" maxLength={60} /></label>
            <button className="primary-button" disabled={!!busy || !branch}>Pesquisar</button></form>
          {activeCompetitors.length > 0 && <label className="pricing-competitor-pick">Comparar com <select value={chosenCompetitorId} onChange={(event) => { setSelectedCompetitorId(event.target.value); setSuggestions(null); setPreviews({}); }}>{activeCompetitors.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          <p className="pricing-caption">Venda: preço base informado pelo Protheus. Compra: preço unitário da última compra de fornecedor externo identificado; transferências entre filiais ficam fora. Possível produto concorrente: associação por descrição e medidas, sujeita à sua conferência.</p>
          {catalogLoading && <p role="status">Carregando produtos da filial…</p>}
          {purchaseWarning && <p className="pricing-note">Últimas compras indisponíveis: {purchaseWarning}</p>}
          {suggestionWarning && <p className="pricing-note">Sugestões do concorrente indisponíveis: {suggestionWarning}</p>}
          {products && <><div className="pricing-scroll"><table className="pricing-table pricing-catalog-table"><thead><tr><th>Código e produto</th><th>Grupo / un.</th><th>Venda base</th><th>Última compra</th><th>Revisão</th><th>Possível par em {competitorName}</th><th>Ações</th></tr></thead>
            <tbody>{products.products.map((row) => { const buy = purchases?.purchases[row.code]; const suggestion = suggestions?.suggestions[row.code]?.[0]; const preview = previews[row.code]; const linked = market.links.some((item) => item.branch === branch && item.productCode === row.code && item.competitorId === chosenCompetitorId); const spread = buy && row.salesPrice != null ? row.salesPrice / buy.unitPrice : null;
              return <tr key={row.code}><td><strong>{row.code}</strong><span className="pricing-cell-note">{row.description}</span></td><td>{row.groupName || row.group || "—"}<small className="pricing-cell-note">{row.unit || "—"}</small></td><td><strong>{money(row.salesPrice)}</strong></td>
                <td>{buy ? <><strong>{money(buy.unitPrice)}</strong><small className="pricing-cell-note">{purchaseDate(buy.date)}{buy.supplier ? ` · ${buy.supplier}` : ""}</small></> : purchases ? "Sem compra externa localizada" : "Consultando…"}</td>
                <td>{spread == null ? "—" : spread <= 1.15 ? <span className="pricing-chip pricing-chip-warn">Conferir preço</span> : spread >= 1.35 ? <span className="pricing-chip pricing-chip-good">Revisar promoção</span> : <span className="pricing-chip">Acompanhar</span>}</td>
                <td>{suggestion ? <><a href={suggestion.url} target="_blank" rel="noopener noreferrer">{suggestion.nameHint}</a><small className="pricing-cell-note">Semelhança textual {suggestion.score}% · confirmar especificação</small>{preview && <strong className="pricing-cell-note">{preview.priceCents != null ? money(preview.priceCents / 100) : preview.message || "Preço não exibido"}</strong>}</> : suggestions ? "Sem par confiável" : chosenCompetitorId ? "Buscando…" : "Sem concorrente"}</td>
                <td><div className="pricing-row-actions"><button className="pricing-link" type="button" disabled={!!busy} onClick={() => void openProduct(row.code)}>Detalhes</button>{suggestion && owner && <><button className="pricing-link" type="button" disabled={!!busy} onClick={() => void previewSuggestion(row, suggestion)}>{busy === `preview-${row.code}` ? "Consultando…" : "Ver preço"}</button><button className="pricing-link" type="button" disabled={!!busy || linked} onClick={() => void linkSuggestion(row, suggestion)}>{linked ? "Vinculado" : "Vincular"}</button></>}</div></td></tr>; })}</tbody></table></div>
          {products.products.length === 0 && <p>Nenhum produto encontrado nessa filial.</p>}
          <div className="pricing-actions"><button className="pricing-secondary" disabled={!!busy || products.page <= 1} onClick={() => void search(products.page - 1)}>Anterior</button>
            <span>Página {products.page} de {products.totalPages} · consultado em {stamp(products.checkedAt)}</span><button className="pricing-secondary" disabled={!!busy || products.page >= products.totalPages} onClick={() => void search(products.page + 1)}>Próxima</button></div></>}
        </section>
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
      {tab === "prices" && <section className="pricing-card">
        <div className="pricing-section-head"><div><h2>Preços da concorrência</h2>
          <p>Produtos publicados no site do concorrente. O preço é lido da página do produto; itens sem preço público aparecem identificados. A consulta é por página e os resultados ficam guardados por até seis horas.</p></div>
          {catalog && <small>{catalog.total.toLocaleString("pt-BR")} produto(s) no catálogo</small>}</div>
        {catalogCompetitors.length ? <>
          <form className="pricing-search pricing-catalog-search" onSubmit={(event) => { event.preventDefault(); prepareCatalogLoad(); setCatalogPage(1);
            setCatalogAppliedQuery(catalogQuery.trim()); setCatalogReload((value) => value + 1); }}>
            <label>Concorrente<select value={catalogCompetitorId} onChange={(event) => { prepareCatalogLoad(); setCatalogCompetitorSelection(event.target.value); setCatalogPage(1); }}>
              {catalogCompetitors.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
            <label>Produto<input value={catalogQuery} onChange={(event) => setCatalogQuery(event.target.value)} placeholder="Buscar no catálogo" maxLength={80} /></label>
            <button className="primary-button" disabled={pricesLoading}>Pesquisar</button>
            <button className="pricing-secondary" type="button" disabled={pricesLoading} onClick={() => {
              prepareCatalogLoad(); catalogForceRefresh.current = true; setCatalogReload((value) => value + 1);
            }}>Atualizar preços desta página</button>
          </form>
          <p className="pricing-caption">Preços públicos em reais, sem frete ou CEP específico. A correspondência com produtos da Líder exige conferência da marca, unidade e especificação.</p>
          {pricesLoading && <p role="status">Consultando páginas de produtos do concorrente…</p>}
          {catalogError && <p className="pricing-error" role="alert">{catalogError}</p>}
          {catalog && <><div className="pricing-scroll"><table className="pricing-table"><thead><tr>
            <th>Produto concorrente</th><th>Preço público</th><th>Situação</th><th>Consulta</th><th>Fonte</th>
          </tr></thead><tbody>{catalog.items.map((row) => <tr key={row.url}>
            <td><strong>{row.name}</strong></td>
            <td><strong>{row.priceCents === null ? "Sem preço publicado" : money(row.priceCents / 100)}</strong></td>
            <td>{row.priceCents !== null ? row.availability?.includes("OutOfStock") ? "Indisponível" : "Preço encontrado" : row.message || "Preço indisponível"}</td>
            <td>{stamp(row.checkedAt)}</td>
            <td><a href={row.url} target="_blank" rel="noopener noreferrer">Abrir produto</a></td>
          </tr>)}</tbody></table></div>
            {!catalog.items.length && <p>Nenhum produto encontrado para esta busca.</p>}
            <div className="pricing-actions"><button className="pricing-secondary" type="button" disabled={pricesLoading || catalog.page <= 1} onClick={() => { prepareCatalogLoad(); setCatalogPage(catalog.page - 1); }}>Anterior</button>
              <span>Página {catalog.page} de {catalog.totalPages}</span>
              <button className="pricing-secondary" type="button" disabled={pricesLoading || catalog.page >= catalog.totalPages} onClick={() => { prepareCatalogLoad(); setCatalogPage(catalog.page + 1); }}>Próxima</button></div></>}
        </> : <p>Nenhum concorrente ativo está disponível para sua conta.</p>}
      </section>}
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

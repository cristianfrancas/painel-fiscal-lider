import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function pureFunctions(filename) {
  const source = readFileSync(new URL(`../lib/${filename}`, import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function("exports", compiled)(module.exports);
  return module.exports;
}

const collector = pureFunctions("pricing-collector.ts");
const market = pureFunctions("pricing-market.ts");
const similarity = pureFunctions("pricing-similarity.ts");
const groups = pureFunctions("pricing-groups.ts");
const purchase = pureFunctions("pricing-purchase.ts");

test("não trata transferência entre filiais como última compra externa", () => {
  const branches = ["21615084000148", "21615084000814"];
  assert.equal(purchase.isExternalPricingSupplier("21.615.084/0008-14", branches), false);
  assert.equal(purchase.isExternalPricingSupplier("21615084999900", branches), false);
  assert.equal(purchase.isExternalPricingSupplier("", branches), false);
  assert.equal(purchase.isExternalPricingSupplier("12.345.678/0001-90", branches), true);
  assert.equal(purchase.isExternalPricingSupplier("123.456.789-09", branches), true);
});

test("lê preço BRL apenas de Product/Offer publicado", () => {
  const html = '<script type="application/ld+json">{"@type":"Product","name":"Montante 48","offers":{"price":"15.68","priceCurrency":"BRL"}}</script>';
  assert.equal(collector.productPriceFromHtml(html).priceCents, 1568);
  assert.equal(collector.productPriceFromHtml("<html>R$ 15,68</html>").priceCents, null);
  assert.equal(collector.productPriceFromHtml(html.replace("BRL", "USD")).priceCents, null);
});

test("respeita bloqueio de busca sem bloquear página pública de produto", () => {
  const robots = "User-agent: *\nDisallow: /search\nDisallow: /*?utm_source=\nAllow: /\n";
  assert.equal(collector.robotsAllows(robots, "/montante/p"), true);
  assert.equal(collector.robotsAllows(robots, "/montante/p?utm_source=ads"), false);
  assert.equal(collector.robotsAllows(robots, "/search?q=montante"), false);
});

test("rejeita URL interna, porta personalizada e domínio diferente", () => {
  assert.throws(() => market.publicSiteUrl("http://www.espacosmart.com.br"));
  assert.throws(() => market.publicSiteUrl("https://127.0.0.1"));
  assert.throws(() => market.publicSiteUrl("https://example.com:8443"));
  assert.throws(() => market.samePublicHost("https://www.espacosmart.com.br", "https://example.com/produto"));
  assert.equal(market.samePublicHost("https://www.espacosmart.com.br", "https://www.espacosmart.com.br/montante/p").pathname, "/montante/p");
});

test("sugere produto concorrente com descrição e medidas compatíveis", () => {
  const products = [{ code: "PERFIL-1", description: "Montante para drywall 48 x 0,48 x 2500mm" }];
  const urls = [
    "https://www.espacosmart.com.br/montante-para-drywall-48-x-0-48-x-2500mm-z120-g-m%C2%B2/p",
    "https://www.espacosmart.com.br/montante-para-drywall-48-x-0-48-x-3000mm-z120-g-m%C2%B2/p",
  ];
  const found = similarity.suggestMarketProducts(products, urls)["PERFIL-1"];
  assert.equal(found.length, 1);
  assert.equal(found[0].url, urls[0]);
  assert.ok(found[0].score >= 80);
});

test("retira grupos de escritório e consumo sem afetar revenda", () => {
  assert.equal(groups.isInternalPricingGroup("MAT.PARA ESCRITORIO E AFINS"), true);
  assert.equal(groups.isInternalPricingGroup("Materiais de Consumo"), true);
  assert.equal(groups.isInternalPricingGroup("Materiais para Escritório"), true);
  assert.equal(groups.isInternalPricingGroup("COMBUSTIVEIS E LUBRIFICANTES"), true);
  assert.equal(groups.isInternalPricingGroup("MAT. PARA LIMPESA E AFINS"), true);
  assert.equal(groups.isInternalPricingGroup("PERFIS PARA DRYWALL"), false);
  assert.equal(groups.isPricingResaleGroup("0001", "PLACAS DRYWALL ST"), true);
  assert.equal(groups.isPricingResaleGroup("0019", "REGULADORES"), true);
  assert.equal(groups.isPricingResaleGroup("MTEL", "Telhado"), true);
  assert.equal(groups.isPricingResaleGroup("COMB", "COMBUSTIVEIS E LUBRIFICANTES"), false);
  assert.equal(groups.isPricingResaleGroup("0009", "BOBINAS"), false);
  assert.equal(groups.isPricingResaleGroup("0038", "AVARIAS - GERAL"), false);
  assert.equal(groups.isPricingResaleGroup("0023", "SOLAR"), false);
  assert.equal(groups.isPricingResaleGroup("MER", "MERCADORIAS PARA REVENDA"), false);
  assert.equal(groups.isPricingResaleProduct({ code: "CONS.00.0241", description: "TOALHA DE ROSTO", group: "0020", groupName: "ACESSORIOS" }), false);
  assert.equal(groups.isPricingResaleProduct({ code: "DIVS.00.0349", description: "BOTINA NUMERO 40", group: "0021", groupName: "FERRAMENTAS" }), false);
  assert.equal(groups.isPricingResaleProduct({ code: "FIXA.00.0122", description: "PARAFUSO 1/2 X 1/4 A307 SOLAR", group: "0020", groupName: "ACESSORIOS" }), false);
  assert.equal(groups.isPricingResaleProduct({ code: "DIVS.00.0020", description: "ALCAPAO PARA DRYWALL 30X30", group: "0020", groupName: "ACESSORIOS" }), true);
  assert.equal(groups.isPricingResaleProduct({ code: "DIVS.00.0317", description: "FL0110 ESPATULA INOX 4 POL", group: "0021", groupName: "FERRAMENTAS" }), true);
});

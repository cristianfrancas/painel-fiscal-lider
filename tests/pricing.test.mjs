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

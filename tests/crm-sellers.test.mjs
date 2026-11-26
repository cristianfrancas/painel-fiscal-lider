import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCrm } from "../lib/crm-analytics.ts";

const filters = { aba: "ranking", de: "202610", ate: "202610", filial: "", vendedor: "", busca: "", pagina: 1, tamanho: 50 };
const entry = (vendedor, documento, value) => ({ mes: "202610", row: ["0101", documento, "01", documento, documento, documento, vendedor, 0, value, value] });

test("grafias duplicadas consolidam ranking, filtro e base sem perder vendas", () => {
  const entries = [
    entry("CRISTIANE PRESTZEL", "111", 100),
    entry("CRISTIANE PRETZEL", "222", 200),
    entry("Luiz Gustavo", "333", 300),
    entry("LUIZ GUSTAVO", "444", 400),
  ];
  const report = analyzeCrm(entries, filters);
  assert.deepEqual(report.sellers, ["CRISTIANE PRESTZEL", "LUIZ GUSTAVO"]);
  assert.deepEqual(report.sellerRanking.map(({ vendedor, faturamento }) => [vendedor, faturamento]), [
    ["LUIZ GUSTAVO", 700], ["CRISTIANE PRESTZEL", 300],
  ]);
  assert.equal(report.totals.faturamento, 1000);

  const selected = analyzeCrm(entries, { ...filters, vendedor: "CRISTIANE PRESTZEL", aba: "base" });
  assert.equal(selected.totals.faturamento, 300);
  assert.deepEqual(selected.table.rows.map((row) => row.vendedor), ["CRISTIANE PRESTZEL", "CRISTIANE PRESTZEL"]);
});

test("Eliziane abreviada e nome completo aparecem como uma vendedora", () => {
  const entries = [
    entry("ELIZIANE APARECIDA G BUENO", "555", 120),
    entry("ELIZIANE APARECIDA GARCIA BUENO", "666", 280),
  ];
  const report = analyzeCrm(entries, filters);
  assert.deepEqual(report.sellers, ["ELIZIANE APARECIDA GARCIA BUENO"]);
  assert.equal(report.sellerRanking[0].faturamento, 400);

  const selected = analyzeCrm(entries, { ...filters, vendedor: "ELIZIANE APARECIDA GARCIA BUENO", aba: "base" });
  assert.equal(selected.table.total, 2);
  assert.deepEqual(selected.table.rows.map((row) => row.vendedor), [
    "ELIZIANE APARECIDA GARCIA BUENO", "ELIZIANE APARECIDA GARCIA BUENO",
  ]);
});

test("Vitor Cruz e Vitor Gabriel consolidam vendas sem perder registros", () => {
  const entries = [
    entry("VITOR CRUZ", "777", 150),
    entry("VITOR GABRIEL DE A DA CRUZ", "888", 250),
  ];
  const report = analyzeCrm(entries, filters);
  assert.deepEqual(report.sellers, ["VITOR GABRIEL DE A DA CRUZ"]);
  assert.equal(report.sellerRanking[0].faturamento, 400);

  const selected = analyzeCrm(entries, { ...filters, vendedor: "VITOR GABRIEL DE A DA CRUZ", aba: "base" });
  assert.equal(selected.table.total, 2);
  assert.deepEqual(selected.table.rows.map((row) => row.vendedor), [
    "VITOR GABRIEL DE A DA CRUZ", "VITOR GABRIEL DE A DA CRUZ",
  ]);
});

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

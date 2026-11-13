import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCrm } from "../lib/crm-analytics.ts";
import { scopeCrmEntries, scopeCrmFilters } from "../lib/crm-scope.ts";

const entries = [
  { mes: "202610", row: ["LIDER CURITIBA", "1", "01", "Cliente compartilhado", "Cliente A", "123", "VENDEDOR COMUM", 0, 100, 100] },
  { mes: "202610", row: ["LIDER JOINVILLE", "1", "01", "Cliente compartilhado", "Cliente A", "123", "VENDEDOR COMUM", 0, 900, 900] },
  { mes: "202610", row: ["LIDER JOINVILLE", "2", "01", "Outro cliente", "Cliente B", "456", "VENDEDOR JOINVILLE", 0, 500, 500] },
];
const filters = { aba: "base", de: "202610", ate: "202610", filial: "LIDER JOINVILLE", vendedor: "", busca: "", pagina: 1, tamanho: 50 };

test("gerente vê apenas sua filial mesmo com filtro alterado e vendedor repetido", () => {
  const branch = "LIDER CURITIBA";
  const report = analyzeCrm(scopeCrmEntries(entries, branch), scopeCrmFilters(filters, branch));
  assert.equal(report.totals.faturamento, 100);
  assert.deepEqual(report.branches, [branch]);
  assert.deepEqual(report.sellers, ["VENDEDOR COMUM"]);
  assert.equal(report.table.total, 1);
  assert.equal(report.table.rows[0].filial, branch);
  assert.equal(report.table.rows[0].totalComFrete, 100);
});

test("acesso geral mantém todas as filiais e o filtro solicitado", () => {
  const report = analyzeCrm(scopeCrmEntries(entries, null), scopeCrmFilters(filters, null));
  assert.equal(report.totals.faturamento, 1400);
  assert.equal(report.table.total, 2);
});

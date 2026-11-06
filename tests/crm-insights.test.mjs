import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCrm } from "../lib/crm-analytics.ts";

const row = (mes, filial, vendedor, documento, amount) => ({ mes, row: [filial, documento, "01", documento, documento, documento, vendedor, 0, amount, amount] });
const filters = { aba: "risco", de: "202604", ate: "202609", filial: "", vendedor: "", busca: "", pagina: 1, tamanho: 50, riscoQueda: .3, riscoMinimo: 100 };

test("risco usa dois trimestres fechados e identifica o vendedor da última compra", () => {
  const entries = [
    row("202604", "Curitiba", "Ana", "111", 100), row("202605", "Curitiba", "Ana", "111", 100), row("202606", "Curitiba", "Ana", "111", 100),
    row("202607", "Joinville", "Bia", "222", 50), row("202608", "Joinville", "Bia", "222", 50), row("202609", "Joinville", "Bia", "222", 50),
  ];
  const report = analyzeCrm(entries, filters);
  assert.equal(report.insights.riskCount, 1);
  assert.equal(report.table.rows[0].documento, "111");
  assert.equal(report.table.rows[0].vendedor, "Ana");
  assert.equal(report.table.rows[0].oportunidade, 300);
  const filtered = analyzeCrm(entries, { ...filters, filial: "Joinville" });
  assert.equal(filtered.insights.riskCount, 0);
});

test("evolução mostra queda até zero e retenção conta compras consecutivas", () => {
  const entries = [
    row("202608", "Curitiba", "Ana", "111", 200),
    row("202607", "Joinville", "Bia", "222", 50), row("202608", "Joinville", "Bia", "222", 50), row("202609", "Joinville", "Bia", "222", 50),
  ];
  const evolution = analyzeCrm(entries, { ...filters, aba: "evolucao" });
  assert.equal(evolution.table.rows.find((item) => item.vendedor === "Ana")?.atencao, "Sem venda");
  assert.equal(evolution.insights.evolutionAttention, 1);
  const retention = analyzeCrm(entries, { ...filters, aba: "retencao" });
  const september = retention.table.rows.find((item) => item.mes === "202609");
  assert.equal(september?.recorrentes, 1);
  assert.equal(september?.retencao, 1 / 2);
});

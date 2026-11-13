import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCrm } from "../lib/crm-analytics.ts";

const filters = { aba: "executivo", de: "202501", ate: "202610", filial: "", vendedor: "", busca: "", pagina: 1, tamanho: 25 };
const entry = (mes, filial, documento, valor) => ({
  mes,
  row: [filial, documento, "01", documento, documento, documento, "VENDEDOR", 0, valor, valor],
});

test("comparativo anual usa clientes únicos e pedidos por registro até o mesmo mês", () => {
  const entries = [
    entry("202501", "0101", "A", 100), entry("202501", "0101", "A", 50),
    entry("202502", "0102", "B", 150), entry("202511", "0102", "B", 900),
    entry("202601", "0101", "A", 200), entry("202602", "0101", "C", 100),
    entry("202610", "0101", "C", 300), entry("202610", "0102", "D", 100),
    entry("202610", "0101", "A", 100),
  ];
  const comparison = analyzeCrm(entries, filters).comparison;
  assert.equal(comparison.ateMes, 10);
  assert.deepEqual(comparison.metricas.faturamento, { anterior: 300, atual: 800, crescimento: 800 / 300 - 1 });
  assert.deepEqual(comparison.metricas.clientes, { anterior: 2, atual: 3, crescimento: .5 });
  assert.deepEqual(comparison.metricas.pedidos, { anterior: 3, atual: 5, crescimento: 5 / 3 - 1 });
  assert.deepEqual(comparison.metricas.ticketMedio, { anterior: 100, atual: 160, crescimento: 160 / 100 - 1 });

  const branch = analyzeCrm(entries, { ...filters, filial: "0101" }).comparison;
  assert.deepEqual(branch.metricas.clientes, { anterior: 1, atual: 2, crescimento: 1 });
  assert.deepEqual(branch.metricas.pedidos, { anterior: 2, atual: 4, crescimento: 1 });
  assert.deepEqual(branch.metricas.ticketMedio, { anterior: 75, atual: 175, crescimento: 175 / 75 - 1 });
});

test("sem dados no ano anterior, a variação não é calculada", () => {
  const comparison = analyzeCrm([entry("202601", "0101", "A", 100)], { ...filters, de: "202601", ate: "202601" }).comparison;
  assert.equal(comparison.metricas.faturamento.anterior, 0);
  assert.equal(comparison.metricas.clientes.anterior, 0);
  assert.equal(comparison.metricas.pedidos.anterior, 0);
  assert.equal(comparison.metricas.ticketMedio.anterior, 0);
  assert.equal(comparison.metricas.faturamento.crescimento, null);
});

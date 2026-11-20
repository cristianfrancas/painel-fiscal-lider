import assert from "node:assert/strict";
import test from "node:test";
import { interstateRate, simulateDifal } from "../lib/difal-simulation.ts";

test("a prévia PR para RS separa itens nacionais e importados e inclui frete", () => {
  const result = simulateDifal("PR", "RS", [
    { item: "01", productCode: "NAC", description: "Nacional", cfop: "6108", tes: "5AP", total: 800, origin: "0", ncm: null },
    { item: "02", productCode: "IMP", description: "Importado", cfop: "6108", tes: "5AP", total: 200, origin: "2", ncm: null },
  ], 100);
  assert.equal(result.totalBase, 1100);
  assert.deepEqual(result.lines.map((line) => [line.freight, line.interstateRate, line.difal]),
    [[80, 12, 44], [20, 4, 28.6]]);
  assert.equal(result.totalDifal, 72.6);
});

test("sem origem do produto, o total não é apresentado como valor completo", () => {
  const result = simulateDifal("PR", "RS", [
    { item: "01", productCode: "X", description: "Produto", cfop: "6108", tes: "5AP", total: 100, origin: null, ncm: null },
  ], 0);
  assert.equal(result.totalDifal, null);
  assert.match(result.warnings[0], /origem do produto indisponível/i);
  assert.equal(interstateRate("SC", "BA", "0").rate, 7);
});

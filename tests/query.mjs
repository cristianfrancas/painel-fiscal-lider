import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeQueryGroups } from "../lib/query.ts";

const seed = JSON.parse(readFileSync(new URL("../data/seed.json", import.meta.url), "utf8"));
const filters = { branch: "all", startDate: "", endDate: "", item: "", nf: "" };
const all = makeQueryGroups(seed.records, filters);
assert.equal(all.length, 1995);
assert.equal(Math.round(all.reduce((sum, group) => sum + group.record.valorCancelado, 0) * 100) / 100, 24989834.99);

const one = all.find((group) => group.record.chave === "0102|2|000042565");
assert.ok(one?.record.dataEmissao);
assert.match(one?.record.chaveNfe ?? "", /^\d{44}$/);
assert.deepEqual(one?.rows.map((row) => [row.numero, row.codigo]), [
  ["01", "DIVS.00.0029"], ["02", "FIXA.00.0001"],
  ["03", "IPRF.00.0007"], ["04", "PLAC.00.0002"],
]);
const filtered = makeQueryGroups(seed.records, { ...filters, item: "DIVS.00.0029", nf: "000042565" });
assert.equal(filtered.length, 1);
assert.deepEqual(filtered[0].rows.map((row) => row.codigo), ["DIVS.00.0029"]);
assert.equal(filtered[0].record.valorCancelado, one.record.valorCancelado);

const legacy = { ...one.record, itensDetalhe: undefined, codigosItens: ["PROD.A", "PROD.B"] };
assert.deepEqual(makeQueryGroups([legacy], filters)[0].rows.map((row) => [row.numero, row.codigo]),
  [[null, "PROD.A"], [null, "PROD.B"]]);
console.log("Consulta validada: uma linha por item, NF única nos totais e filtro aplicado à linha.");

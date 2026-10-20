import assert from "node:assert/strict";
import { buildModalityScripts, parseSd2Csv, sd2LookupKey } from "../lib/sd2-orders.ts";

const csv = [
  "SD2;;;;",
  ";;;;",
  "Filial;No do Pedido;Num. Docto.;Serie;Produto",
  "0105;063429;000002661;R;PRODUTO A",
  "0105;063429;000002661;R;PRODUTO B",
  "0110;007676;000002661;R;PRODUTO C",
  "0105;063500;000002700;2;PRODUTO D",
].join("\r\n");
const parsed = parseSd2Csv(new TextEncoder().encode(csv).buffer);
assert.equal(parsed.sourceRows, 4);
assert.equal(parsed.records.length, 2);
assert.equal(parsed.documents, 2);
assert.equal(parsed.skippedRows, 0);

const alert = {
  key: "2026-09|0105|R|000002661", month: "2026-09", filial: "0105", documento: "000002661",
  serie: "R", dataEntrada: "2026-09-21", dataEmissao: "2026-09-21", cliente: "CLIENTE",
  cfops: ["5102"], lines: 1, icms: 100, icmsAbsolute: 100,
};
const ordersByDocument = Object.fromEntries(parsed.records.map((row) => [row.lookupKey, [row.pedido]]));
const scripts = buildModalityScripts([alert], ordersByDocument, { "0105": "CURITIBA" }, "2026-09");
assert.equal(scripts.length, 1);
assert.deepEqual(scripts[0].orders, ["063429"]);
assert.deepEqual(scripts[0].documents, ["000002661/R"]);
assert.equal(scripts[0].missingDocuments.length, 0);
assert.match(scripts[0].text, /Setembro\/2026/);
assert.match(scripts[0].text, /O pedido 063429 foi emitido/);
assert.match(scripts[0].text, /da nota 000002661\/R/);
assert.equal(sd2LookupKey("0110", "r", "2661"), "0110|R|000002661");

const missing = buildModalityScripts([alert], {}, {}, "2026-09")[0];
assert.equal(missing.text, "");
assert.deepEqual(missing.missingDocuments, ["000002661/R"]);

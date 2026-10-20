import assert from "node:assert/strict";
import { consolidateModalityErrors } from "../lib/modality-errors.ts";

const line = (id, icms, overrides = {}) => ({
  id, month: "2026-10", filial: "0112", dataEntrada: "2026-10-01",
  dataEmissao: "2026-09-30", dataCancelamento: null, documento: "12345",
  serie: "R", cliente: "Cliente", cfop: "5102", item: id, produto: "Produto",
  icms, ...overrides,
});

const result = consolidateModalityErrors([
  line("1", 1000), line("2", -1000, { cfop: "6102" }),
  line("3", 0), line("4", 500, { serie: "2" }),
  line("5", 300, { documento: "67890" }),
  line("6", 200, { filial: "0104" }),
]);

assert.equal(result.length, 3);
assert.equal(result[0].filial, "0104");
const firstDocument = result.find((item) => item.filial === "0112" && item.documento === "12345");
assert.ok(firstDocument);
assert.equal(firstDocument.lines, 2);
assert.equal(firstDocument.icms, 0);
assert.equal(firstDocument.icmsAbsolute, 2000);
assert.deepEqual(firstDocument.cfops, ["5102", "6102"]);

const withCanceledDocuments = consolidateModalityErrors([
  line("7", 900, { documento: "CANCELADA" }),
  line("8", 0, { documento: "CANCELADA", dataCancelamento: "2026-10-02" }),
  line("9", 500, { documento: "OUTRA", dataCancelamento: "2026-10-03" }),
  line("10", 300, { documento: "ATIVA" }),
]);
assert.deepEqual(withCanceledDocuments.map((item) => item.documento), ["ATIVA"]);

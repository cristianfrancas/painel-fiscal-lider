import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSft } from "../lib/parse-sft.ts";
import { makePublicData } from "../lib/dashboard.ts";

const seed = JSON.parse(readFileSync(new URL("../data/seed.json", import.meta.url), "utf8"));
const original = readFileSync("C:/Users/cristian.silva/Documents/SFT  CANCELAMENTOS.csv");
const bytes = original.buffer.slice(original.byteOffset, original.byteOffset + original.byteLength);
const existing = new Map(seed.records.map((record) => [record.chave, record]));
const result = parseSft(bytes, seed.branches, existing);
assert.equal(result.sourceRows, 890);
assert.equal(result.records.length, 193);
assert.equal(result.inserted, 0);
assert.equal(result.updated, 193);
assert.ok(result.records.some((record) => /^\d{44}$/.test(record.chaveNfe ?? "")));
assert.ok(result.records.every((record) => record.dataEmissao));
assert.equal(Math.round(result.records.reduce((total, record) => total + record.valorCancelado, 0) * 100) / 100, 948064.74);
assert.deepEqual(result.records.find((record) => record.documento === "000042565")?.codigosItens,
  ["DIVS.00.0029", "FIXA.00.0001", "IPRF.00.0007", "PLAC.00.0002"]);
assert.deepEqual(result.records.find((record) => record.documento === "000042565")?.itensDetalhe,
  [
    { numero: "01", codigo: "DIVS.00.0029" },
    { numero: "02", codigo: "FIXA.00.0001" },
    { numero: "03", codigo: "IPRF.00.0007" },
    { numero: "04", codigo: "PLAC.00.0002" },
  ]);
const text = new TextDecoder("windows-1252").decode(bytes);
const lines = text.split(/\r?\n/);
const headerAt = lines.findIndex((line) => line.startsWith("Filial;Data Entrada;"));
assert.ok(headerAt >= 0);
lines.splice(headerAt + 2, 0, lines[headerAt + 1]);
const repeatedLine = parseSft(new TextEncoder().encode(lines.join("\r\n")).buffer, seed.branches, existing);
assert.equal(repeatedLine.sourceRows, 891);
assert.equal(repeatedLine.duplicatesRemoved, 1);
assert.equal(repeatedLine.records.length, 193);
assert.equal(repeatedLine.records.reduce((total, record) => total + record.qtdItens, 0),
  result.records.reduce((total, record) => total + record.qtdItens, 0));
assert.equal(repeatedLine.records.reduce((total, record) => total + record.valorCancelado, 0),
  result.records.reduce((total, record) => total + record.valorCancelado, 0));
const publicData = makePublicData(seed.records, seed.branches);
assert.equal(publicData.cells.reduce((total, cell) => total + cell.documentos, 0), 1995);
assert.equal(seed.records.filter((record) => record.codigosItens?.length).length, 467);
assert.ok(seed.records.some((record) => /^\d{44}$/.test(record.chaveNfe ?? "")));
console.log("SFT e base inicial validadas: 890 linhas, 193 NFs, 1.995 NFs no painel.");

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
assert.equal(Math.round(result.records.reduce((total, record) => total + record.valorCancelado, 0) * 100) / 100, 948064.74);
const publicData = makePublicData(seed.records, seed.branches);
assert.equal(publicData.cells.reduce((total, cell) => total + cell.documentos, 0), 1995);
console.log("SFT e base inicial validadas: 890 linhas, 193 NFs, 1.995 NFs no painel.");

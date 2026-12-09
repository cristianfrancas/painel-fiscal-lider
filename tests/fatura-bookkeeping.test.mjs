import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

function loadTs(relative, dependencies) {
  const source = readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (!(name in dependencies)) throw new Error(`Dependência inesperada: ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

const keys = loadTs("../lib/nfe-keys.ts", {});
const { findSf1FaturaByNumber } = loadTs("../lib/invoice-api.ts", {
  "./fiscal-book-api.ts": { fiscalBookBranches: ["0101"] },
  "./nfe-keys.ts": keys,
});
const { compareFatura } = loadTs("../lib/fatura-bookkeeping.ts", {
  "cloudflare:workers": { env: {} },
  "@/lib/fiscal-book-api": { fiscalBookBranches: ["0101"] },
  "@/lib/invoice-api": {},
  "@/lib/sft-api-credentials": {},
});

const row = { id: "fat_123", invoiceNumber: "FAT-123", supplierCnpj: "11222333000181", amountCents: 100000 };
const entry = { branch: "0101", invoice: "FAT-123", series: "1", supplierTaxId: row.supplierCnpj,
  totalValue: 1000, deleted: false, classified: true, itemCount: 1, entryDate: "20261209" };
assert.equal(compareFatura(row, [entry]).status, "booked");
assert.equal(compareFatura(row, [{ ...entry, supplierTaxId: "00999999000100" }]).status, "unbooked");
assert.equal(compareFatura(row, [{ ...entry, totalValue: 999 }]).status, "review");
assert.equal(compareFatura(row, [{ ...entry, classified: false }]).status, "review");
assert.equal(compareFatura(row, [entry, { ...entry, series: "2" }]).status, "review");

const found = await findSf1FaturaByNumber("http://200.187.72.81:2999/rest/06", "0101", "FAT-123",
  { username: "test", password: "test" }, async (url) => {
    assert.match(url.pathname, /\/API_V2_NFIN\/api\/v2\/invoices-in\/FAT-123$/);
    return { ok: true, status: 200, json: async () => ({ apiVersion: "1.0.0", data: [entry] }) };
  });
assert.equal(found.length, 1);
console.log("Faturas/SF1: vínculo por filial, fornecedor, número, valor e classificação testado.");

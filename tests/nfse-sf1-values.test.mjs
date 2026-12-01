import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
function loadTs(relative, dependencies = {}) {
  const source = readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (!(name in dependencies)) throw new Error(`Dependência inesperada: ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

const { parseNfseAmounts } = loadTs("../lib/nfse-distribution.ts", { "fast-xml-parser": require("fast-xml-parser") });
const xml = `<NFSe><infNFSe><valores><vServPrest><vServ>1000.00</vServ></vServPrest><vLiq>845.50</vLiq></valores></infNFSe></NFSe>`;
assert.deepEqual(parseNfseAmounts(xml), { grossAmountCents: 100000, netAmountCents: 84550 });

const keys = loadTs("../lib/nfe-keys.ts");
const { compareNfseWithSf1 } = loadTs("../lib/nfse-sf1-comparison.ts", { "./nfe-keys.ts": keys });
const note = (grossAmountCents, netAmountCents) => ({ id: "0101:abc", invoiceNumber: "44", supplierCnpj: "54546185000163",
  issueDate: "2026-12-01", grossAmountCents, netAmountCents, canceled: 0 });
const sf1 = (totalValue) => ({ invoice: "44", supplierTaxId: "54546185000163", issueDate: "20261201",
  totalValue, deleted: false, itemCount: 1, classified: true, preInvoiceItems: 0 });
const compare = (gross, net, total) => compareNfseWithSf1([note(gross, net)], [sf1(total)])[0];
assert.equal(compare(100000, 84550, 1000).status, "booked");
assert.match(compare(100000, 84550, 1000).detail, /bruto/);
assert.equal(compare(100000, 84550, 845.5).status, "booked");
assert.match(compare(100000, 84550, 845.5).detail, /líquido/);
assert.equal(compare(100000, 84550, 845.51).status, "booked");
assert.equal(compare(100000, 84550, 900).status, "review");
assert.equal(compare(null, null, 900).status, "review");
console.log("NFS-e/SF1: valores bruto e líquido, divergência e tolerância conferidos.");

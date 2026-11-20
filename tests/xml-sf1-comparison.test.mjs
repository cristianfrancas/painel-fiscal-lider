import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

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

const keys = loadTs("../lib/nfe-keys.ts");
const { compareXmlWithSf1 } = loadTs("../lib/xml-sf1-comparison.ts", { "@/lib/nfe-keys": keys });
const cnpj = "12345678000195";
function key(invoice, code = "12345678") {
  const base = `352611${cnpj}55001${String(invoice).padStart(9, "0")}1${code}`;
  let sum = 0;
  for (let i = 42, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) sum += Number(base[i]) * weight;
  const remainder = sum % 11;
  return base + String(remainder < 2 ? 0 : 11 - remainder);
}
const note = (invoice, canceled = 0) => ({ id: `0101:${key(invoice)}`, branch: "0101", accessKey: key(invoice), supplierName: "Fornecedor teste", supplierCnpj: cnpj, invoiceNumber: String(invoice), issueDate: "2026-11-18", amountCents: 15025, canceled });
const sf1 = (invoice, accessKey, extra = {}) => ({ branch: "0101", invoice: String(invoice), series: "1", issueDate: "20261118", entryDate: "20261119", accessKey, totalValue: 150.25, deleted: false, supplierTaxId: cnpj, classified: true, itemCount: 1, preInvoiceItems: 0, ...extra });

const result = compareXmlWithSf1([note(1), note(2), note(3), note(4, 1), note(5), note(7)], [
  sf1(1, key(1)),
  sf1(2, key(2), { classified: false, preInvoiceItems: 1 }),
  sf1(3, key(3), { totalValue: 151 }),
  sf1(4, key(4)),
  sf1(5, ""),
  sf1(6, key(6)),
]);
assert.deepEqual(result.rows.map((row) => row.status), ["conferida", "pre_nota", "valor_divergente", "cancelada", "chave_pendente", "nao_localizada"]);
assert.deepEqual(result.sf1WithoutXml.map((row) => row.invoice), ["6"]);
console.log("Conferência XML/SF1: chave, pré-nota, valor, cancelamento e ausência testados.");

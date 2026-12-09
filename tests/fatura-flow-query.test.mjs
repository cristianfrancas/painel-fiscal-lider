import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const db = new DatabaseSync(":memory:");
db.exec(`
  CREATE TABLE received_xml_invoices (id TEXT, branch TEXT, access_key TEXT, supplier_name TEXT,
    supplier_cnpj TEXT, recipient_cnpj TEXT, invoice_number TEXT, issue_date TEXT, amount_cents INTEGER,
    has_full_xml INTEGER, has_summary INTEGER, first_seen_at TEXT, canceled INTEGER);
  CREATE TABLE received_nfse_documents (id TEXT, branch TEXT, access_key TEXT, supplier_name TEXT,
    supplier_cnpj TEXT, recipient_cnpj TEXT, invoice_number TEXT, issue_date TEXT, amount_cents INTEGER,
    first_seen_at TEXT, canceled INTEGER);
  CREATE TABLE manual_faturas (id TEXT, branch TEXT, supplier_name TEXT, supplier_cnpj TEXT,
    invoice_number TEXT, issue_date TEXT, amount_cents INTEGER, created_at TEXT, due_date TEXT, attachment_name TEXT);
  CREATE TABLE site_state (key TEXT PRIMARY KEY, value TEXT);
`);
const id = `fat_${"1".repeat(32)}`;
const supplier = "11222333000181";
db.prepare("INSERT INTO manual_faturas VALUES (?, '0101', 'Fornecedor', ?, 'FAT-15', '2026-12-09', 100000, '2026-12-09T12:00:00Z', '2026-12-30', 'fatura.pdf')")
  .run(id, supplier);
let actor = { owner: false, portalAccess: { xmlFlowRole: "comum", branchCodes: ["0101"] } };
let protectedSet = new Set();
const env = { DB: { prepare(query) { const statement = db.prepare(query); let params = [];
  return { bind(...values) { params = values; return this; }, async all() { return { results: statement.all(...params) }; },
    async first() { return statement.get(...params) ?? null; } }; } } };
const source = readFileSync(fileURLToPath(new URL("../app/api/xml-recebidos/fluxo/route.ts", import.meta.url)), "utf8");
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function("require", "module", "exports", output)((name) => {
  const imports = {
    "cloudflare:workers": { env },
    "@/lib/fiscal-access": { getXmlFlowActor: async () => actor },
    "@/lib/xml-flow-privacy": { protectedSuppliers: async () => protectedSet, canSeeFlowInvoice: () => true },
    "@/lib/xml-purchase-orders": {}, "@/lib/xml-purchase-link": {},
    "@/lib/xml-flow-period": { XML_FLOW_START: "2026-11-15" },
    "@/lib/manual-faturas": { validFaturaId: () => false },
  };
  if (!(name in imports)) throw new Error(`Dependência inesperada: ${name}`);
  return imports[name];
}, module, module.exports);
const GET = module.exports.GET;
const list = async (query) => {
  const response = await GET(new Request(`https://test.example/api/xml-recebidos/fluxo?${query}`));
  assert.equal(response.status, 200);
  return (await response.json()).records;
};
assert.deepEqual((await list("stage=awaiting&type=fatura")).map((row) => row.id), [id]);
assert.deepEqual((await list("stage=fiscal&type=fatura")).map((row) => row.id), []);
assert.equal((await list("stage=awaiting&type=fatura"))[0].fileName, "fatura.pdf");
db.prepare("INSERT INTO site_state VALUES (?, ?)").run(`xml_purchase:${id}`, JSON.stringify({ number: "000123" }));
assert.deepEqual((await list("stage=fiscal&type=fatura")).map((row) => row.id), [id]);
db.prepare("INSERT INTO site_state VALUES (?, ?)").run(`fatura_sf1:${id}`, JSON.stringify({ status: "booked", entryDate: "20261209" }));
assert.deepEqual((await list("stage=completed&type=fatura")).map((row) => row.id), [id]);
protectedSet = new Set([supplier]);
assert.deepEqual((await list("stage=completed&type=fatura")).map((row) => row.id), []);
db.close();
console.log("Central de Notas: fatura entra na fila correta e respeita fornecedor restrito.");

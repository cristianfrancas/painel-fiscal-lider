import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

function loadSource(path, imports) {
  const source = readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (!(name in imports)) throw new Error(`Dependência inesperada: ${name}`);
    return imports[name];
  }, module, module.exports);
  return module.exports;
}

const credentials = { username: "teste", password: "teste" };
const validNfeKey = (key) => /^\d{44}$/.test(key);
const client = loadSource("../lib/issued-nfe-api.ts", {
  "@/lib/fiscal-book-api": { fiscalBookUrl: (_base, branch, period, page) =>
    new URL(`https://api.example/rest/06/${branch}/API_V2_LFIS/api/v2/fiscal-book?DATEFROM=${period.dateFrom}&DATETO=${period.dateTo}&DATEFIELD=ENTRY&CANCELLED=ALL&PAGE=${page}&PAGESIZE=200`) },
  "@/lib/nfe-keys": { validNfeKey, normalizeNumber: (value) => String(Number(value)) },
});
const blueWithoutKey = { branch: "0101", invoice: "000001596", series: "2", issueDate: "20261211",
  customerCode: "123456", customerStore: "01", customerName: "Cliente", totalValue: 150,
  accessKey: "", species: "SPED", nfeStatusCode: "T", deleted: false, cancelDate: "" };
let requestedUrl = "";
const page = await client.listIssuedMonitorPage("https://api.example/rest/06", "0101", "2026-12-11", 1, credentials,
  async (url) => { requestedUrl = String(url); return Response.json({
    data: [blueWithoutKey], meta: { apiVersion: "1.0.0", branch: "0101", view: "HEADERS",
      page: 1, pageSize: 200, totalPages: 1, totalItems: 1 },
  }); });
assert.equal(page.records.length, 1, "a nota azul sem chave não pode desaparecer");
assert.equal(page.records[0].nfeStatusCode, "T");
assert.match(requestedUrl, /DATEFROM=20261211/);
assert.match(requestedUrl, /DATETO=20261211/);
assert.match(requestedUrl, /VIEW=HEADERS/);

const state = new Map();
const env = { SFT_API_BASE_URL: "https://api.example/rest/06", DB: {
  prepare(sql) { let params = []; return {
    bind(...values) { params = values; return this; },
    async first() { assert.match(sql, /SELECT value FROM site_state/); return state.has(params[0]) ? { value: state.get(params[0]) } : null; },
    async run() { assert.match(sql, /INSERT INTO site_state/); state.set(params[0], params[1]); return { success: true }; },
  }; },
} };
let failSf2 = false;
const green = { ...blueWithoutKey, invoice: "000001595", nfeStatusCode: "S", accessKey: "1".repeat(44) };
const anotherBlue = { ...blueWithoutKey, invoice: "000001597", accessKey: "2".repeat(44) };
const mismatchedBlue = { ...blueWithoutKey, invoice: "000001598", accessKey: "4".repeat(44) };
const service = loadSource("../lib/nfe-monitor.ts", {
  "cloudflare:workers": { env },
  "@/lib/sft-api-credentials": { getStoredSftCredentials: async () => credentials },
  "@/lib/issued-nfe-api": {
    listIssuedMonitorPage: async () => {
      if (failSf2) throw new Error("API SF2 indisponível");
      return { records: [green, blueWithoutKey, anotherBlue, mismatchedBlue, { ...anotherBlue, deleted: true },
        { ...anotherBlue, species: "NFSE" }], totalPages: 1, totalItems: 6 };
    },
    fetchIssuedNfe: async (_base, _branch, invoice) => ({ invoice, series: "2", foundInTss: true,
      authorized: invoice === "000001596", canceled: false, deletedInProtheus: false,
      accessKey: invoice === "000001597" ? "2".repeat(44) : "3".repeat(44), protocol: "123", error: "" }),
  },
  "@/lib/nfe-keys": { validNfeKey },
});
const synced = await service.syncMonitorBranch("0101", "2026-12-11");
assert.deepEqual([synced.total, synced.green, synced.blue], [4, 1, 3]);
assert.equal(synced.records.find((row) => row.invoice === "000001596").tssAuthorized, true);
assert.equal(synced.records.find((row) => row.invoice === "000001596").accessKey, "");
assert.equal(synced.records.find((row) => row.invoice === "000001597").tssAuthorized, false);
assert.equal(synced.records.find((row) => row.invoice === "000001598").tssAuthorized, null);
assert.match(synced.records.find((row) => row.invoice === "000001598").tssError, /chave da SF2 difere/);
failSf2 = true;
await assert.rejects(service.syncMonitorBranch("0101", "2026-12-11"), /API SF2 indisponível/);
const failed = await service.readMonitorSnapshot("2026-12-11", "0101");
assert.equal(failed.status, "error");
assert.equal(failed.blue, 3, "falha não deve virar zero pendências");
assert.equal(failed.checkedAt, synced.checkedAt, "falha não deve apagar a hora da última consulta válida");

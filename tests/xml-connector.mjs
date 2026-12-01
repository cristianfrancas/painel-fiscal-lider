import assert from "node:assert/strict";
import worker from "../integrations/nfe-distribuicao/worker.js";

const branches = [
  { branch: "0101", cnpj: "21615084000148", lastNsu: "000000000000123", nextCheckAt: null },
  { branch: "0102", cnpj: "21615084000229", lastNsu: "000000000000045", nextCheckAt: null },
];
const requests = [];
const calls = [];
let failSave = false;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (init.method === "PUT") {
    const { branch } = JSON.parse(init.body);
    const found = branches.find((item) => item.branch === branch);
    calls.push(`lock:${branch}`);
    return Response.json({ ...found, lease: `lease-${branch}`, attemptId: `00000000-0000-4000-8000-${branch.padStart(12, "0")}` });
  }
  if (init.method === "PATCH") {
    const value = JSON.parse(init.body);
    calls.push(`audit:${value.branch}:${value.stage}:${value.responseNsu ?? ""}`);
    return Response.json({ ok: true });
  }
  if (init.method === "POST") {
    if (url.pathname === "/api/xml-recebidos/collector/escrituracao") return Response.json({ months: [], errors: [] });
    if (url.pathname === "/api/xml-recebidos/collector/ciencia") {
      calls.push(`ciencia:${JSON.parse(init.body).branch}`);
      return Response.json({ processed: 0, accepted: 0, rejected: 0, hasMore: false });
    }
    const value = JSON.parse(init.body);
    calls.push(`save:${value.branch}:${value.requestNsu}`);
    if (failSave) return Response.json({ error: "Falha ao processar lote" }, { status: 422 });
    return Response.json({ statusCode: "137", documents: 0, message: "Sem novos documentos" });
  }
  if (init.method === "DELETE") {
    calls.push(`unlock:${JSON.parse(init.body).cnpj}`);
    return Response.json({ ok: true });
  }
  assert.equal(url.pathname, "/api/xml-recebidos/collector");
  return Response.json({ branches });
};
try {
  const env = { PANEL_URL: "https://painel.example", COLLECTOR_TOKEN: "secret", NFE_CERT: {
    fetch: async (request) => {
      requests.push(await request.text());
      return new Response("<retDistDFeInt/>");
    },
  } };
  await worker.scheduled({ cron: "45 * * * *" }, env);
  await worker.scheduled({ cron: "50 * * * *" }, env);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /<CNPJ>21615084000148<\/CNPJ><distNSU><ultNSU>000000000000123<\/ultNSU>/);
  assert.match(requests[1], /<CNPJ>21615084000229<\/CNPJ><distNSU><ultNSU>000000000000045<\/ultNSU>/);
  assert.deepEqual(calls, ["lock:0101", "audit:0101:response:", "save:0101:000000000000123", "audit:0101:saved:", "unlock:21615084000148", "lock:0102", "audit:0102:response:", "save:0102:000000000000045", "audit:0102:saved:", "unlock:21615084000229"]);
  calls.length = 0;
  await worker.scheduled({ cron: "0 10 * * *" }, env);
  await worker.scheduled({ cron: "2 10 * * *" }, env);
  assert.deepEqual(calls, ["ciencia:0101", "ciencia:0102"]);
  requests.length = 0;
  const manual = await worker.fetch(new Request("https://connector.example/manual-sync", { method: "POST", headers: { Authorization: "Bearer secret" }, body: JSON.stringify({ branch: "0102" }) }), env);
  assert.equal(manual.status, 200);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /<CNPJ>21615084000229<\/CNPJ>/);
  calls.length = 0;
  failSave = true;
  const failed = await worker.fetch(new Request("https://connector.example/manual-sync", { method: "POST", headers: { Authorization: "Bearer secret" }, body: JSON.stringify({ branch: "0102" }) }), env);
  assert.equal((await failed.json()).failures, 1);
  assert.deepEqual(calls, ["lock:0102", "audit:0102:response:", "save:0102:000000000000045", "audit:0102:error:", "unlock:21615084000229"]);
  assert.equal((await worker.fetch(new Request("https://connector.example/manual-sync", { method: "POST", body: JSON.stringify({ branch: "0102" }) }), env)).status, 401);
  console.log("Conector XML: NSU por CNPJ, bloqueio e consulta manual conferidos.");
} finally { globalThis.fetch = originalFetch; }

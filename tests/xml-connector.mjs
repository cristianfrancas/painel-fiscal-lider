import assert from "node:assert/strict";
import worker from "../integrations/nfe-distribuicao/worker.js";

const branches = [
  { branch: "0101", cnpj: "21615084000148", lastNsu: "000000000000123", nextCheckAt: null },
  { branch: "0102", cnpj: "21615084000229", lastNsu: "000000000000045", nextCheckAt: null },
];
const requests = [];
const calls = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (init.method === "PUT") {
    const { branch } = JSON.parse(init.body);
    const found = branches.find((item) => item.branch === branch);
    calls.push(`lock:${branch}`);
    return Response.json({ ...found, lease: `lease-${branch}` });
  }
  if (init.method === "POST") {
    const value = JSON.parse(init.body);
    calls.push(`save:${value.branch}:${value.requestNsu}`);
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
  await worker.scheduled(null, env);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /<CNPJ>21615084000148<\/CNPJ><distNSU><ultNSU>000000000000123<\/ultNSU>/);
  assert.match(requests[1], /<CNPJ>21615084000229<\/CNPJ><distNSU><ultNSU>000000000000045<\/ultNSU>/);
  assert.deepEqual(calls, ["lock:0101", "save:0101:000000000000123", "unlock:21615084000148", "lock:0102", "save:0102:000000000000045", "unlock:21615084000229"]);
  requests.length = 0;
  const manual = await worker.fetch(new Request("https://connector.example/manual-sync", { method: "POST", headers: { Authorization: "Bearer secret" }, body: JSON.stringify({ branch: "0102" }) }), env);
  assert.equal(manual.status, 200);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /<CNPJ>21615084000229<\/CNPJ>/);
  assert.equal((await worker.fetch(new Request("https://connector.example/manual-sync", { method: "POST", body: JSON.stringify({ branch: "0102" }) }), env)).status, 401);
  console.log("Conector XML: NSU por CNPJ, bloqueio e consulta manual conferidos.");
} finally { globalThis.fetch = originalFetch; }

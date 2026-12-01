import assert from "node:assert/strict";
import worker from "../integrations/nfe-distribuicao/worker.js";

const seen = [];
let backfill = false;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.pathname === "/api/xml-recebidos/nfse/collector" && (!options.method || options.method === "GET"))
    return Response.json({ branches: [{ branch: "0102", cnpj: "21615084000229", lastNsu: "34", nextCheckAt: null }] });
  if (options.method === "PUT") return Response.json({ branch: "0102", cnpj: "21615084000229", lastNsu: "34", lease: "lease" });
  if (options.method === "POST") {
    seen.push(JSON.parse(options.body));
    return Response.json(backfill && seen.length === 2
      ? { status: "DOCUMENTOS_LOCALIZADOS", lastNsu: "84", scanned: 50, documents: 0, events: 0 }
      : { status: "NENHUM_DOCUMENTO_LOCALIZADO", lastNsu: backfill ? "84" : "34", scanned: 0, documents: 0, events: 0 });
  }
  if (options.method === "DELETE") return Response.json({ ok: true });
  throw new Error(`Chamada inesperada: ${url}`);
};
try {
  const env = { PANEL_URL: "https://painel.example", COLLECTOR_TOKEN: "test-token", NFE_CERT: {
    fetch: async (request) => {
      const url = new URL(request.url);
      assert.equal(url.origin, "https://adn.nfse.gov.br");
      assert.equal(url.pathname, backfill && seen.length === 2 ? "/contribuintes/DFe/84" : "/contribuintes/DFe/34");
      assert.equal(url.searchParams.get("cnpjConsulta"), "21615084000229");
      assert.equal(url.searchParams.get("lote"), "true");
      return backfill && seen.length === 1
        ? Response.json({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [] })
        : Response.json({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", LoteDFe: [] }, { status: 404 });
    },
  } };
  const result = await worker.fetch(new Request("https://connector.example/nfse/manual-sync", { method: "POST", headers: { Authorization: "Bearer test-token" }, body: JSON.stringify({ branch: "0102" }) }), env);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).success, 1);
  assert.equal(seen[0].requestNsu, "34");
  backfill = true;
  const next = await worker.fetch(new Request("https://connector.example/nfse/manual-sync", { method: "POST", headers: { Authorization: "Bearer test-token" }, body: JSON.stringify({ branch: "0102" }) }), env);
  assert.equal(next.status, 200);
  assert.equal((await next.json()).results[0].batches, 2);
  assert.equal(seen[2].requestNsu, "84");
  console.log("Conector NFS-e: certificado existente, CNPJ da filial, NSU e fim da fila conferidos.");
} finally { globalThis.fetch = originalFetch; }

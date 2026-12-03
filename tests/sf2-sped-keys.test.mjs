import assert from "node:assert/strict";
import test from "node:test";
import { listSf2KeysPage } from "../lib/invoice-api.ts";

const base = "https://protheus.example.com/rest/06";
const credentials = { username: "test", password: "test" };
const key = "43260821615084000229550020000424761900053695";

function fetchPage(rows, branch = "0111") {
  return async (url) => {
    assert.equal(url.pathname, `/rest/06/0111/API_V2_NFOU/api/v2/invoices-out`);
    assert.equal(url.searchParams.get("VIEW"), "HEADERS");
    return Response.json({ data: rows, meta: {
      apiVersion: "1.1.0", branch, view: "HEADERS", page: 1, pageSize: 200,
      totalItems: rows.length, totalPages: 1,
    } });
  };
}

test("ignora documentos da SF2 sem chave ou série e importa a NF-e válida", async () => {
  const rows = [
    { branch: "0111", invoice: "NFSE123", series: "", accessKey: "", deleted: false },
    { branch: "0111", invoice: "000042476", series: "2", accessKey: key, deleted: false },
  ];
  const result = await listSf2KeysPage(base, "0111", "2026-08", 1, credentials, fetchPage(rows));
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.records, [{ key: "0111|2|42476", filial: "0111", serie: "2", numero: "42476", chave: key }]);
});

test("recusa dados de outra filial mesmo sem chave", async () => {
  await assert.rejects(
    listSf2KeysPage(base, "0111", "2026-08", 1, credentials,
      fetchPage([{ branch: "0101", invoice: "123", series: "", accessKey: "", deleted: false }])),
    /outra filial/,
  );
});

test("informa qual metadado da SF2 está incompatível", async () => {
  const reply = async () => Response.json({ data: [], meta: {
    apiVersion: "1.0.0", branch: "0111", view: "ITEMS", page: 1, pageSize: 50,
    totalItems: 0, totalPages: 0,
  } });
  await assert.rejects(
    listSf2KeysPage(base, "0111", "2026-08", 1, credentials, reply),
    /visão ITEMS, tamanho 50/,
  );
});

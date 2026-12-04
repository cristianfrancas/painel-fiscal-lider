import assert from "node:assert/strict";
import test from "node:test";
import { fetchFiscalBookPage, fiscalBookBranches, fiscalBookPages, fiscalBookUrl, supportedFiscalBookVersion } from "../lib/fiscal-book-api.ts";

const base = "https://fiscal.example.com/rest/06";
const period = { dateFrom: "20261101", dateTo: "20261130" };
const validRow = { branch: "0101", entryDate: "20261101", issueDate: "20261101", invoice: "123", series: "2",
  partnerCode: "1", partnerStore: "01", state: "PR", cfop: "5102", bookNote: "", cancelDate: "",
  productCode: "X", item: "01", accessKey: "", quantity: 1, total: 10, accountingValue: 10,
  icmsBase: 10, icms: 1.2, icmsExempt: 0, icmsOther: 0, icmsComplementary: 0,
  ipiBase: 0, ipi: 0, pis: 0, cofins: 0, csll: 0 };

test("cada filial usa sua própria rota REST e a API pagina até 200 itens", () => {
  const url = fiscalBookUrl(base, "0108", period, 2);
  assert.equal(url.pathname, "/rest/06/0108/API_V2_LFIS/api/v2/fiscal-book");
  assert.equal(url.searchParams.get("PAGE"), "2");
  assert.equal(url.searchParams.get("PAGESIZE"), "200");
  assert.equal(url.searchParams.get("DATEFIELD"), "ENTRY");
  assert.equal(url.searchParams.get("CANCELLED"), "ALL");
  assert.equal(url.searchParams.get("DELETED"), "N");
  assert.deepEqual(fiscalBookBranches.at(-1), "0112");
  assert.equal(fiscalBookBranches.length, 12);
});

test("busca todas as páginas, valida filial e usa Basic Auth apenas no servidor", async () => {
  const visited = [];
  const fetchPage = async (url, init) => {
    visited.push({ page: url.searchParams.get("PAGE"), authorization: init.headers.Authorization });
    const page = Number(url.searchParams.get("PAGE"));
    return Response.json({ data: [{ ...validRow, branch: "0103", invoice: `NF${page}` }], meta: {
      apiVersion: "1.1.0", branch: "0103", page, pageSize: 200, totalItems: 2, totalPages: 2,
    } });
  };
  const rows = [];
  for await (const result of fiscalBookPages(base, "0103", period, { username: "usuario", password: "senha" }, fetchPage)) rows.push(...result.data);
  assert.deepEqual(visited.map((item) => item.page), ["1", "2"]);
  assert.equal(visited[0].authorization, `Basic ${btoa("usuario:senha")}`);
  assert.deepEqual(rows.map((row) => row.invoice), ["NF1", "NF2"]);
});

test("aceita a nova versão da SFT sem deixar de validar a filial", async () => {
  assert.equal(supportedFiscalBookVersion("1.1.0"), true);
  assert.equal(supportedFiscalBookVersion("1.2.0"), true);
  assert.equal(supportedFiscalBookVersion("1.3.0"), true);
  assert.equal(supportedFiscalBookVersion("2.0.0"), false);
  const current = async () => Response.json({ data: [validRow], meta: {
    apiVersion: "1.2.0", branch: "0101", page: 1, pageSize: 200, totalItems: 1, totalPages: 1,
  } });
  const page = await fetchFiscalBookPage(base, "0101", period, 1, { username: "u", password: "s" }, current);
  assert.equal(page.data[0].invoice, "123");
  const wrongBranch = async () => Response.json({ data: [{ ...validRow, branch: "0108" }], meta: {
    apiVersion: "1.2.0", branch: "0108", page: 1, pageSize: 200, totalItems: 1, totalPages: 1,
  } });
  await assert.rejects(() => fetchFiscalBookPage(base, "0101", period, 1, { username: "u", password: "s" }, wrongBranch), /inválida/);
  const incompatible = async () => Response.json({ data: [{ ...validRow, icms: "1,20" }], meta: {
    apiVersion: "1.3.0", branch: "0101", page: 1, pageSize: 200, totalItems: 1, totalPages: 1,
  } });
  await assert.rejects(() => fetchFiscalBookPage(base, "0101", period, 1, { username: "u", password: "s" }, incompatible), /inválida/);
});

test("aceita apenas o HTTP autorizado e não mistura resposta de outra filial", async () => {
  assert.equal(fiscalBookUrl("http://200.187.72.81:2999/rest/06", "0101", period, 1).host, "200.187.72.81:2999");
  assert.equal(fiscalBookUrl("http://200.187.72.81.sslip.io:2999/rest/06", "0101", period, 1).host, "200.187.72.81.sslip.io:2999");
  assert.equal(fiscalBookUrl("http://api-sft.liderdrywall.com:2999/rest/06", "0101", period, 1).host, "api-sft.liderdrywall.com:2999");
  assert.equal(fiscalBookUrl("http://api-lider-fiscal.com.br:2999/rest/06", "0101", period, 1).host, "api-lider-fiscal.com.br:2999");
  assert.throws(() => fiscalBookUrl("http://127.0.0.1:2999/rest/06", "0101", period, 1), /não autorizado/);
  const wrongBranch = async () => Response.json({ data: [{ ...validRow, branch: "0108" }], meta: {
    apiVersion: "1.1.0", branch: "0108", page: 1, pageSize: 200, totalItems: 1, totalPages: 1,
  } });
  await assert.rejects(async () => {
    for await (const _ of fiscalBookPages(base, "0101", period, { username: "u", password: "s" }, wrongBranch)) { /* no-op */ }
  }, /inválida/);
});

test("mostra o motivo e referência do Protheus no erro 403", async () => {
  const forbidden = async () => Response.json({ message: "Empresa/filial nao autorizada para a API V2 (ref: 123)." }, { status: 403 });
  await assert.rejects(() => fetchFiscalBookPage(base, "0101", period, 1, { username: "u", password: "s" }, forbidden),
    /HTTP 403 — Empresa\/filial nao autorizada.*ref: 123/);
});

test("explica o bloqueio de IP direto antes de pedir novas credenciais", async () => {
  const blocked = async () => new Response("error code: 1003", { status: 403 });
  await assert.rejects(() => fetchFiscalBookPage(base, "0101", period, 1, { username: "u", password: "s" }, blocked),
    /hospedagem bloqueou a consulta ao IP direto/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { buildBranchMonthlyModalities, isSaleCfop, modalityBranchesForCrmScope, summarizeFutureDelivery } from "../lib/crm-modalities.ts";

const header = (invoice, series, overrides = {}) => ({ branch: "0108", invoice, series, issueDate: "2026-11-10",
  customerCode: "001", customerStore: "01", seller: "007", totalValue: 100, deleted: false, cancelDate: "", invoiceType: "N", ...overrides });
const line = (invoice, rate, overrides = {}) => ({ branch: "0108", invoice, series: "2", issueDate: "2026-11-10",
  partnerCode: "001", partnerStore: "01", movementType: "S", invoiceType: "N", cfop: "5102", icmsRate: rate,
  accountingValue: 25, icms: 0, cancelDate: "", deleted: false, ...overrides });
const sale = (invoice, series = "2", overrides = {}) => ({ invoice, series, issueDate: "2026-11-10",
  customerCode: "001", customerStore: "01", cfop: "5102", sellerCode: "007", sellerName: "VITOR CRUZ",
  invoiceTotal: 100, ...overrides });

test("conta notas ativas uma vez por modalidade e cada alíquota presente", () => {
  const result = buildBranchMonthlyModalities("202611", "0108", [
    header("000123", "2"), header("124", "R"), header("125", "2", { cancelDate: "2026-11-11" }),
    header("126", "R", { deleted: true }), header("127", "2", { issueDate: "2026-10-31" }),
    header("128", "2"),
  ], [line("123", 4), line("000123", 4), line("123", 12), line("125", 18),
    line("123", 18, { cancelDate: "2026-11-12" }), line("128", 12, { cfop: "5152" })],
  [sale("123"), sale("124", "R"), sale("128", "2", { cfop: "5152" })]);
  assert.equal(result.invoiceCount, 2);
  assert.equal(result.sellers[0].name, "VITOR GABRIEL DE A DA CRUZ");
  assert.equal(result.sellers[0].modality1, 1);
  assert.equal(result.sellers[0].modality2, 1);
  assert.deepEqual(result.sellers[0].rates, [{ rate: "4%", invoices: 1, value: 50 }, { rate: "12%", invoices: 1, value: 25 }]);
  assert.equal(result.documents.length, 2);
  assert.deepEqual(result.documents.find((item) => item.series === "2")?.rates, [{ rate: "4%", value: 50 }, { rate: "12%", value: 25 }]);
  assert.equal(result.documents.some((item) => item.invoice === "125" || item.invoice === "126"), false);
});

test("somente itens com CFOP de venda entram no total e no vendedor", () => {
  assert.equal(isSaleCfop("5152"), false);
  assert.equal(isSaleCfop("5117"), true);
  assert.equal(isSaleCfop("5116"), true);
  assert.equal(isSaleCfop("6117"), true);
  assert.equal(isSaleCfop("6116"), true);
  assert.equal(isSaleCfop("5922"), false);
  assert.equal(isSaleCfop("6922"), false);
  assert.equal(isSaleCfop("599", "2"), false);
  assert.equal(isSaleCfop("599", "R"), true);
  assert.equal(isSaleCfop("6102"), true);
  const result = buildBranchMonthlyModalities("202611", "0108", [header("200", "2", { totalValue: 150 }), header("201", "R")],
    [line("200", 12, { cfop: "5102", accountingValue: 80 }), line("200", 12, { cfop: "5152", accountingValue: 70 })],
    [sale("200", "2", { invoiceTotal: 80, sellerName: "MARIA SILVA" }),
      sale("200", "2", { cfop: "5152", invoiceTotal: 70 }), sale("201", "R", { cfop: "5152" })]);
  assert.equal(result.invoiceCount, 1);
  assert.equal(result.sellers[0].name, "MARIA SILVA");
  assert.equal(result.sellers[0].value1, 80);
  assert.deepEqual(result.sellers[0].rates, [{ rate: "12%", invoices: 1, value: 80 }]);
});

test("conta faturamento futuro sem somar remessa de novo e lê alíquotas na remessa", () => {
  const result = buildBranchMonthlyModalities("202611", "0108", [
    header("400", "2", { totalValue: 1000 }), header("401", "2", { totalValue: 1000 }),
    header("402", "R", { totalValue: 200 }), header("403", "R", { totalValue: 300, cancelDate: "2026-11-11" }),
    header("404", "2", { totalValue: 150 }), header("405", "2", { totalValue: 100 }),
  ], [line("401", 18, { cfop: "5117", icms: 180, accountingValue: 1000 }),
    line("405", 12, { cfop: "6117", icms: 12, accountingValue: 100 })],
  [sale("400", "2", { cfop: "5922", invoiceTotal: 1000 }),
    sale("401", "2", { cfop: "5117", invoiceTotal: 1000, icms: 180 }),
    sale("402", "R", { cfop: "599", invoiceTotal: 200 }),
    sale("403", "R", { cfop: "599", invoiceTotal: 300 }),
    sale("404", "2", { cfop: "5117", invoiceTotal: 150, icms: 0 }),
    sale("405", "2", { cfop: "6117", invoiceTotal: 100, icms: 0 })]);
  assert.equal(result.invoiceCount, 2);
  assert.equal(result.sellers[0].value1, 1000);
  assert.equal(result.sellers[0].value2, 200);
  assert.equal(result.documents.find((item) => item.invoice === "400")?.value, 1000);
  assert.deepEqual(result.rateDocuments.find((item) => item.invoice === "401")?.rates, [{ rate: "18%", value: 1000 }]);
  assert.deepEqual(result.rateDocuments.find((item) => item.invoice === "405")?.rates, [{ rate: "12%", value: 100 }]);
  assert.equal(result.icmsReady, true);
  assert.equal(result.rateDocuments.find((item) => item.invoice === "401")?.icmsTotal, 180);
  assert.equal(result.rateDocuments.find((item) => item.invoice === "405")?.icmsByRate?.["12%"], 12);
  assert.equal(result.documents.some((item) => ["401", "404", "405"].includes(item.invoice)), false);
});

test("ICMS da NFS-E considera somente notas de venda ativas", () => {
  const result = buildBranchMonthlyModalities("202611", "0108", [
    header("700", "R"), header("701", "R", { cancelDate: "2026-11-11" }),
  ], [line("700", 12, { series: "R", cfop: "599", icms: 12 }),
    line("701", 12, { series: "R", cfop: "599", icms: 50 })],
  [sale("700", "R", { cfop: "599" }), sale("701", "R", { cfop: "599" })]);
  assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].icms, 12);
});

test("inclui alíquota zero da remessa e conserva o pedido para ligar faturamento e remessa", () => {
  const result = buildBranchMonthlyModalities("202611", "0108", [
    header("600", "2", { totalValue: 500 }), header("601", "2", { totalValue: 500 }),
  ], [line("600", 0, { cfop: "5922", accountingValue: 500 }),
    line("601", 0, { cfop: "5117", accountingValue: 500 })], [
    sale("600", "2", { cfop: "5922", orderNumber: "000123", invoiceTotal: 500 }),
    sale("601", "2", { cfop: "5117", orderNumber: "123", invoiceTotal: 500, icms: 0 }),
  ]);
  assert.equal(result.invoiceCount, 1);
  assert.equal(result.documents[0].value, 500);
  assert.deepEqual(result.documents[0].orderNumbers, ["123"]);
  assert.deepEqual(result.documents[0].rates, [{ rate: "0%", value: 500 }]);
  assert.deepEqual(result.rateDocuments.find((item) => item.invoice === "600")?.rates, [{ rate: "0%", value: 500 }]);
  assert.deepEqual(result.rateDocuments.find((item) => item.invoice === "601")?.rates, [{ rate: "0%", value: 500 }]);
  assert.deepEqual(result.rateDocuments.find((item) => item.invoice === "601")?.orderNumbers, ["123"]);
});

test("compara faturamento futuro e remessas ativas dos CFOPs, inclusive sem pedido", () => {
  const billed = buildBranchMonthlyModalities("202611", "0108", [header("800", "2", { totalValue: 500 })], [],
    [sale("800", "2", { cfop: "5922", orderNumber: "000123", invoiceTotal: 500 })]);
  const shipped = buildBranchMonthlyModalities("202612", "0108", [
    header("801", "2", { issueDate: "2026-12-05", totalValue: 200 }),
    header("802", "2", { issueDate: "2026-12-05", totalValue: 100, cancelDate: "2026-12-06" }),
    header("803", "2", { issueDate: "2026-12-05", totalValue: 300, customerCode: "002" }),
    header("804", "2", { issueDate: "2026-12-05", totalValue: 50 }),
  ], [], [
    sale("801", "2", { issueDate: "2026-12-05", cfop: "5117", orderNumber: "123", invoiceTotal: 200 }),
    sale("802", "2", { issueDate: "2026-12-05", cfop: "5117", orderNumber: "123", invoiceTotal: 100 }),
    sale("803", "2", { issueDate: "2026-12-05", customerCode: "002", cfop: "5117", orderNumber: "123", invoiceTotal: 300 }),
    sale("804", "2", { issueDate: "2026-12-05", cfop: "6116", orderNumber: "", invoiceTotal: 50 }),
  ]);
  assert.equal(billed.futureBasis, "cfop");
  assert.equal(shipped.futureRemittances?.length, 3);
  assert.deepEqual(summarizeFutureDelivery(billed.documents, shipped.futureRemittances ?? []),
    { billingValue: 500, remittanceValue: 550 });
  assert.equal(shipped.documents.length, 0);
});

test("recupera nome do vendedor pelo resumo quando o item não o informa", () => {
  const result = buildBranchMonthlyModalities("202611", "0108", [header("300", "2")], [line("300", 4)],
    [sale("300", "2", { sellerName: "" })], new Map([["007", "MARIA SILVA"]]));
  assert.equal(result.sellers[0].name, "MARIA SILVA");
});

test("mostra a chave da SF2 e recupera chave única da SFT quando faltar", () => {
  const key1 = "1".repeat(44);
  const key2 = "2".repeat(44);
  const result = buildBranchMonthlyModalities("202611", "0108", [
    header("500", "2", { accessKey: key1, customerName: "CLIENTE A" }),
    header("501", "2", { accessKey: "" }),
    header("502", "R", { accessKey: key1 }),
  ], [line("500", 12), line("501", 4, { accessKey: key2 })],
  [sale("500"), sale("501"), sale("502", "R", { cfop: "599" })]);
  assert.equal(result.documents.find((item) => item.invoice === "500")?.accessKey, key1);
  assert.equal(result.documents.find((item) => item.invoice === "501")?.accessKey, key2);
  assert.equal(result.documents.find((item) => item.invoice === "502")?.accessKey, "");
  assert.equal(result.documents.find((item) => item.invoice === "500")?.customerName, "CLIENTE A");
});

test("gerente de Curitiba fica restrito à filial 0108, distinta da Matriz 0101", () => {
  assert.deepEqual(modalityBranchesForCrmScope(["LIDER CURITIBA"]), ["0108"]);
  assert.deepEqual(modalityBranchesForCrmScope(["LIDER MATRIZ", "LIDER JOINVILLE"]), ["0101", "0103"]);
});

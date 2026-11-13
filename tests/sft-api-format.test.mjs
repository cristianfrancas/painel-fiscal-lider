import assert from "node:assert/strict";
import test from "node:test";
import { fiscalBookRowsToSftCsv } from "../lib/sft-api-format.ts";
import { parseSft } from "../lib/parse-sft.ts";

const row = (overrides = {}) => ({
  branch: "0101", entryDate: "20261105", issueDate: "20261104", invoice: "000001234", series: "2",
  partnerCode: "000111", partnerStore: "01", state: "PR", cfop: "5102", bookNote: "",
  cancelDate: "", productCode: "PROD.001", item: "01", quantity: 1.5,
  total: 125.4, accountingValue: 123.45, icmsBase: 100, icms: 18,
  icmsExempt: 0, icmsOther: 0, icmsComplementary: 0, ipiBase: 0, ipi: 0,
  pis: 1.1, cofins: 5.5, csll: 0.75, accessKey: "1".repeat(44), ...overrides,
});

test("NF cancelada da API mantém chave, valores e CSLL no importador", () => {
  const bytes = fiscalBookRowsToSftCsv([row({ cancelDate: "20261107" })]);
  const parsed = parseSft(bytes, { "0101": "CURITIBA" }, new Map());
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].dataCancelamento, "2026-11-07");
  assert.equal(parsed.records[0].valorCancelado, 123.45);
  assert.equal(parsed.records[0].valorCsll, 0.75);
  assert.equal(parsed.records[0].chaveNfe, "1".repeat(44));
});

test("API v1.1 mapeia campos fiscais e cancelamentos sem perder números ou texto", () => {
  const bytes = fiscalBookRowsToSftCsv([
    row(),
    row({ invoice: "000001235", item: "01", entryDate: "20261030", cancelDate: "20261102", bookNote: 'NF "cancelada"; teste' }),
    row({ invoice: "000001236", series: "R", icms: 13.6 }),
    row({ invoice: "000001237", deleted: true }),
  ]);
  const csv = new TextDecoder().decode(bytes);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /Filial;Data Entrada;Data Emissão;Doc\. Fiscal;Série NF/);
  assert.match(lines[0], /Vlr Isen ICM;Vlr Out ICMS;Vlr ICMS Com;Vlr Base IPI;Valor IPI;Valor PIS;Valor COFINS;Valor CSLL;Chave Nfe/);
  assert.match(lines[1], /0101;2026-11-05;2026-11-04;000001234;2/);
  assert.match(lines[1], /1,5;125,4;123,45;100;18/);
  assert.match(lines[1], /;0,75;1{44}$/);
  assert.match(lines[2], /2026-10-30;2026-11-04;000001235/);
  assert.match(lines[2], /"NF ""cancelada""; teste";2026-11-02/);
  assert.match(lines[3], /000001236;R/);
  assert.doesNotMatch(csv, /000001237/);
});

test("usa as regras do CSV para série vazia na apuração e CFOP vazio em cancelamento ou série R", () => {
  const bytes = fiscalBookRowsToSftCsv([
    row({ invoice: "000001238", series: "", cfop: "1933", cancelDate: "  /  /    " }),
    row({ invoice: "000001239", series: "2", cfop: "", cancelDate: "20261107" }),
    row({ invoice: "000001240", series: "R", cfop: "", icms: 0 }),
  ]);
  const lines = new TextDecoder().decode(bytes).split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[1], /000001238;;000111;01;PR;1933;/);
  assert.match(lines[2], /000001239;2;000111;01;PR;;/);
  assert.match(lines[3], /000001240;R;000111;01;PR;;/);
  const cancellation = parseSft(fiscalBookRowsToSftCsv([row({ invoice: "000001239", series: "2", cfop: "", cancelDate: "20261107" })]),
    { "0101": "CURITIBA" }, new Map());
  assert.equal(cancellation.records[0].cfops, "");
});


import assert from "node:assert/strict";
import test from "node:test";
import { buildBranchMonthlyModalities, modalityBranchesForCrmScope } from "../lib/crm-modalities.ts";

const header = (invoice, series, overrides = {}) => ({ branch: "0108", invoice, series, issueDate: "2026-11-10",
  customerCode: "001", customerStore: "01", seller: "007", totalValue: 100, deleted: false, cancelDate: "", invoiceType: "N", ...overrides });
const line = (invoice, rate, overrides = {}) => ({ branch: "0108", invoice, series: "2", issueDate: "2026-11-10",
  partnerCode: "001", partnerStore: "01", movementType: "S", invoiceType: "N", icmsRate: rate, cancelDate: "", deleted: false, ...overrides });

test("conta notas ativas uma vez por modalidade e cada alíquota presente", () => {
  const result = buildBranchMonthlyModalities("202611", "0108", [
    header("000123", "2"), header("124", "R"), header("125", "2", { cancelDate: "2026-11-11" }),
    header("126", "R", { deleted: true }), header("127", "2", { issueDate: "2026-10-31" }),
    header("128", "2"),
  ], [line("123", 4), line("000123", 4), line("123", 12), line("125", 18),
    line("123", 18, { cancelDate: "2026-11-12" }), line("128", 12, { cfop: "5152" })], new Map([["007", "VITOR CRUZ"]]));
  assert.equal(result.invoiceCount, 2);
  assert.equal(result.sellers[0].name, "VITOR GABRIEL DE A DA CRUZ");
  assert.equal(result.sellers[0].modality1, 1);
  assert.equal(result.sellers[0].modality2, 1);
  assert.deepEqual(result.sellers[0].rates, [{ rate: "4%", invoices: 1 }, { rate: "12%", invoices: 1 }]);
});

test("gerente de Curitiba fica restrito à filial 0108, distinta da Matriz 0101", () => {
  assert.deepEqual(modalityBranchesForCrmScope(["LIDER CURITIBA"]), ["0108"]);
  assert.deepEqual(modalityBranchesForCrmScope(["LIDER MATRIZ", "LIDER JOINVILLE"]), ["0101", "0103"]);
});

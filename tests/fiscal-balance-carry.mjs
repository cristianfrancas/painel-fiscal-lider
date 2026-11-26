import assert from "node:assert/strict";
import { carriedFiscalBalances, fiscalResult } from "../lib/fiscal-agenda.ts";

const periods = ["2026-08", "2026-09", "2026-10", "2026-11"].map((month) => ({ month, filename: "", importedAt: "", rows: 1 }));
const row = (month, filial, direction, icms) => ({ month, filial, direction, cfop: "", lines: 1, accounting: 0, icmsBase: 0, icms, icmsExempt: 0, icmsOther: 0, icmsComplement: 0, ipiBase: 0, ipi: 0 });
const summaries = [
  row("2026-08", "0101", "Entradas", 300), row("2026-08", "0101", "Saídas", 100),
  row("2026-09", "0101", "Saídas", 1500),
  row("2026-10", "0101", "Entradas", 600), row("2026-11", "0101", "Saídas", 100),
  row("2026-08", "0102", "Saídas", 500), row("2026-09", "0102", "Entradas", 200),
];
const balances = carriedFiscalBalances(periods, summaries, [
  { month: "2026-08", filial: "0101", amount: 1000 },
  { month: "2026-08", filial: "0102", amount: 0 },
]);
const find = (month, filial) => balances.find((balance) => balance.month === month && balance.filial === filial);
assert.deepEqual(find("2026-09", "0101"), { month: "2026-09", filial: "0101", amount: 1200, source: "automatic", previousMonth: "2026-08" });
assert.equal(fiscalResult("2026-09", "0101", summaries, balances), -300);
assert.equal(find("2026-10", "0101")?.amount, 0);
assert.equal(find("2026-11", "0101")?.amount, 600);
assert.equal(find("2026-09", "0102")?.amount, 0);

const saved = carriedFiscalBalances(periods, summaries, [
  { month: "2026-08", filial: "0101", amount: 1000 },
  { month: "2026-09", filial: "0101", amount: 900 },
]);
assert.deepEqual(saved.find((balance) => balance.month === "2026-09" && balance.filial === "0101"),
  { month: "2026-09", filial: "0101", amount: 900 });
assert.equal(saved.find((balance) => balance.month === "2026-10" && balance.filial === "0101")?.amount, 0);

const gap = carriedFiscalBalances(periods.filter((period) => period.month !== "2026-09"), summaries, [
  { month: "2026-08", filial: "0101", amount: 1000 },
]);
assert.equal(gap.some((balance) => balance.month === "2026-10"), false);
assert.equal(carriedFiscalBalances(periods, summaries, []).length, 0);

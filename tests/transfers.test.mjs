import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TRANSFER_BRANCHES, DEFAULT_TRANSFER_CFOPS, canFetchTransferDanfe, consolidateTransferDocuments, datedDocumentIdentity, reconcileTransfers, transferExclusionKey, visibleTransferDocuments } from "../lib/transfers.ts";

function key(cnpj = "21615084000148", doc = "000007372") {
  return `412611${cnpj}55002${doc}1123456780`;
}

function line(overrides = {}) {
  return {
    id: "2026-11|a", month: "2026-11", sourceRow: 2, filial: "0101", direction: "Saídas",
    dataEntrada: "2026-11-01", dataEmissao: "2026-11-01", documento: "000007372", serie: "2",
    cliente: "", loja: "", uf: "PR", cfop: "6152", item: "01", produto: "", quantidade: 1,
    chaveNfe: key(), observacao: "", accounting: 50000, icmsBase: 0, icms: 0, icmsExempt: 0,
    icmsOther: 0, icmsComplement: 0, ipiBase: 0, ipi: 0, ...overrides,
  };
}

function entries() {
  return [line(), line({ id: "2026-11|b", month: "2026-11", filial: "0102", direction: "Entradas", dataEntrada: "2026-11-03", cfop: "2152" })];
}

test("concilia por chave entre filiais e competências, somando os itens uma vez", () => {
  const output = line({ month: "2026-10", id: "2026-10|a", dataEntrada: "2026-10-31", dataEmissao: "2026-10-31", accounting: 30000 });
  const second = line({ month: "2026-10", id: "2026-10|b", dataEntrada: "2026-10-31", dataEmissao: "2026-10-31", item: "02", accounting: 20000 });
  const input = line({ month: "2026-11", id: "2026-11|c", filial: "0102", direction: "Entradas", dataEntrada: "2026-11-02", dataEmissao: "2026-10-31", cfop: "2152" });
  const docs = consolidateTransferDocuments([output, second, second, input], DEFAULT_TRANSFER_CFOPS);
  const results = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07");
  assert.equal(results.length, 1);
  assert.equal(results[0].status, "Concluída");
  assert.equal(results[0].amount, 50000);
  assert.equal(results[0].input?.filial, "0102");
  assert.equal(results[0].output.items.length, 2);
});

test("prazo de cinco dias corridos inclui o quinto dia e vence no sexto", () => {
  const docs = consolidateTransferDocuments([line()], DEFAULT_TRANSFER_CFOPS);
  assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-06")[0].status, "Em trânsito");
  assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0].status, "Pendente");
});

test("DANFE só pode ser consultado para transferência não concluída com chave válida", () => {
  const open = reconcileTransfers(consolidateTransferDocuments([line()], DEFAULT_TRANSFER_CFOPS), DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0];
  const completed = reconcileTransfers(consolidateTransferDocuments(entries(), DEFAULT_TRANSFER_CFOPS), DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0];
  assert.equal(canFetchTransferDanfe(open), true);
  assert.equal(canFetchTransferDanfe(completed), false);
  assert.equal(canFetchTransferDanfe({ ...open, chaveNfe: "" }), false);
});

test("usa Data Saída quando disponível e emissão quando ausente", () => {
  const docs = consolidateTransferDocuments([line({ dataEmissao: "2026-10-30", dataSaida: "2026-11-03" })], DEFAULT_TRANSFER_CFOPS);
  const result = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0];
  assert.equal(result.dataSaida, "2026-11-03");
  assert.equal(result.daysElapsed, 4);
  assert.equal(result.status, "Em trânsito");
});

test("valor, CFOP e identificação inconsistentes nunca concluem", () => {
  const wrongValue = consolidateTransferDocuments([line(), line({ ...entries()[1], accounting: 49999 })], DEFAULT_TRANSFER_CFOPS);
  assert.equal(reconcileTransfers(wrongValue, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0].status, "Divergente");
  const wrongCfop = consolidateTransferDocuments([line(), line({ ...entries()[1], cfop: "1152" })], DEFAULT_TRANSFER_CFOPS);
  assert.equal(reconcileTransfers(wrongCfop, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0].status, "Divergente");
  const wrongIssuer = consolidateTransferDocuments([line({ chaveNfe: key("21615084000229") })], DEFAULT_TRANSFER_CFOPS);
  assert.equal(reconcileTransfers(wrongIssuer, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0].status, "Divergente");
});

test("entrada da própria empresa com CFOP não configurado aparece como divergência, não como pendência", () => {
  const accessKey = "43260821615084000229550020000424761900053695";
  const output = line({ id: "2026-08|out", month: "2026-08", filial: "0102", direction: "Saídas",
    dataEntrada: "2026-08-28", dataEmissao: "2026-08-28", documento: "000042476", chaveNfe: accessKey,
    cfop: "6152", accounting: 907500 });
  const input = line({ id: "2026-11|in", month: "2026-11", filial: "0101", direction: "Entradas",
    dataEntrada: "2026-11-30", dataEmissao: "2026-08-28", documento: "000042476", chaveNfe: accessKey,
    cfop: "2915", accounting: 907500 });
  const documents = consolidateTransferDocuments([output, input], DEFAULT_TRANSFER_CFOPS, DEFAULT_TRANSFER_BRANCHES);
  const result = reconcileTransfers(documents, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-30")[0];
  assert.equal(result.status, "Divergente");
  assert.equal(result.destination, "0101");
  assert.deepEqual(result.cfopsIn, ["2915"]);
  assert.match(result.reason, /CFOPs/);
});

test("cancelamento posterior retira a nota de todos os resultados", () => {
  const docs = consolidateTransferDocuments(entries(), DEFAULT_TRANSFER_CFOPS);
  assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [key()], [], "2026-11-07").length, 0);
  assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [datedDocumentIdentity("0101", "2", "000007372", "2026-11-01")], "2026-11-07").length, 0);
});

test("exclusão oculta apenas a saída escolhida e sobrevive à recuperação da chave", () => {
  const docs = consolidateTransferDocuments(entries(), DEFAULT_TRANSFER_CFOPS);
  const output = docs.find((doc) => doc.direction === "out");
  const key = transferExclusionKey(output);
  assert.equal(transferExclusionKey({ ...output, chaveNfe: "" }), key);
  const visible = visibleTransferDocuments(docs, new Set([key]));
  assert.equal(visible.some((doc) => doc.direction === "out"), false);
  assert.equal(visible.some((doc) => doc.direction === "in"), true);
  assert.equal(reconcileTransfers(visible, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07").length, 0);
});

test("cancelamento de outra nota com mesmo número não elimina entrada posterior", () => {
  const transferKey = key("21615084000814", "000021717");
  const docs = consolidateTransferDocuments([
    line({ id: "2026-09|output", month: "2026-09", filial: "0108", dataEntrada: "2026-09-30", dataEmissao: "2026-09-30",
      documento: "000021717", chaveNfe: transferKey, accounting: 10650000 }),
    line({ id: "2026-09|input", month: "2026-09", filial: "0103", direction: "Entradas", dataEntrada: "2026-09-30",
      dataEmissao: "2026-09-30", documento: "000021717", chaveNfe: transferKey, cfop: "2152", accounting: 10650000 }),
  ], DEFAULT_TRANSFER_CFOPS);
  const canceledEarlier = datedDocumentIdentity("0103", "2", "000021717", "2026-06-11");
  const result = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [canceledEarlier], "2026-11-05")[0];
  assert.equal(result.status, "Concluída", result.reason);
  assert.equal(result.destination, "0103");
});

test("chave ausente fica divergente; número igual em filiais diferentes não cria conciliação", () => {
  const docs = consolidateTransferDocuments([line({ chaveNfe: "" }), line({ id: "2026-11|other", filial: "0102", chaveNfe: key("21615084000229"), cfop: "5152" })], DEFAULT_TRANSFER_CFOPS);
  const results = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07");
  assert.equal(results.length, 2);
  assert.equal(results[0].status, "Divergente");
  assert.equal(results[1].status, "Pendente");
});

test("recupera chave ausente na saída somente da entrada com CNPJ, série, NF e mês correspondentes", () => {
  const docs = consolidateTransferDocuments([
    line({ chaveNfe: "" }),
    line({ id: "2026-11|entry", filial: "0102", direction: "Entradas", serie: "002", dataEntrada: "2026-11-03", cfop: "2152" }),
  ], DEFAULT_TRANSFER_CFOPS);
  const result = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0];
  assert.equal(result.status, "Concluída", result.reason);
  assert.equal(result.chaveNfe, key());
  assert.equal(result.keyRecoveredFromEntry, true);
  assert.equal(result.origin, "0101");
  assert.equal(result.destination, "0102");
});

test("não recupera chave de outra origem, competência ou chave ambígua", () => {
  const output = line({ chaveNfe: "" });
  const wrongIssuer = line({ id: "entry-wrong-issuer", filial: "0102", direction: "Entradas", cfop: "2152", chaveNfe: key("21615084000229") });
  const wrongMonth = line({ id: "entry-wrong-month", filial: "0102", direction: "Entradas", cfop: "2152", chaveNfe: key().replace("2611", "2610") });
  for (const entry of [wrongIssuer, wrongMonth]) {
    const docs = consolidateTransferDocuments([output, entry], DEFAULT_TRANSFER_CFOPS);
    assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0].status, "Divergente");
  }
  const first = line({ id: "entry-one", filial: "0102", direction: "Entradas", cfop: "2152" });
  const second = line({ id: "entry-two", filial: "0103", direction: "Entradas", cfop: "2152", chaveNfe: key().replace("1123456780", "2123456780") });
  const docs = consolidateTransferDocuments([output, first, second], DEFAULT_TRANSFER_CFOPS);
  assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, [], [], "2026-11-07")[0].status, "Divergente");
});

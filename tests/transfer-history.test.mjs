import assert from "node:assert/strict";
import test from "node:test";
import { projectTransferSft } from "../lib/project-transfer-sft.ts";
import { mergeTransferDocuments, parseTransferHistory } from "../lib/transfer-history.ts";
import { DEFAULT_TRANSFER_BRANCHES, DEFAULT_TRANSFER_CFOPS, reconcileTransfers } from "../lib/transfers.ts";

const key = "41260921615084000814550020000217171200579871";
const header = "Filial;Data Entrada;Data Emissão;Doc. Fiscal;Série NF;Cod. Fiscal;Vlr Contábil;Data Cancel;Código Item;Chave Nfe;Coluna Extra;Coluna Extra";
const row = (filial, entrada, cfop, cancel = "  /  /    ", chave = key) =>
  `${filial};${entrada};30/09/2026;000021717;2;${cfop};106.500,00;${cancel};01;${chave};x;y`;

test("SFT histórica atravessa meses sem alterar a apuração e concilia pela chave", async () => {
  const original = ["SFT;;;;;;;;;;;", ";;;;;;;;;;;", header,
    row("0108", "30/09/2026", "6152"), row("0103", "01/10/2026", "2152")].join("\r\n");
  const projected = await projectTransferSft(new File([original], "historico.csv"), DEFAULT_TRANSFER_CFOPS, () => {});
  assert.equal(projected.sourceRows, 2);
  assert.equal(projected.projectedRows, 2);
  const parsed = parseTransferHistory(await projected.blob.text(), DEFAULT_TRANSFER_CFOPS,
    new Set(DEFAULT_TRANSFER_BRANCHES.map((branch) => branch.code)));
  assert.deepEqual([...parsed.months.keys()], ["2026-09", "2026-10"]);
  assert.equal(parsed.canceledKeys.length, 0);
  assert.equal(parsed.transferRows, 2);
  const docs = [...parsed.months.values()].flatMap((month) => month.documents);
  const result = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, parsed.canceledKeys, parsed.canceledDocuments, "2026-11-05");
  assert.equal(result.length, 1);
  assert.equal(result[0].status, "Concluída");
  assert.equal(result[0].destination, "0103");
  const live = { ...docs[0], amount: 123 };
  const merged = mergeTransferDocuments([live], docs);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((doc) => doc.direction === "out")?.amount, 123);
});

test("entradas de Tubarão recuperam chaves das saídas de Curitiba sem exibir Tubarão como origem", async () => {
  const cases = [
    { origin: "0101", doc: "000007159", amount: "2.466,90", key: "41260521615084000148550020000071591239476490" },
    { origin: "0108", doc: "000017682", amount: "1.849,57", key: "41260521615084000814550020000176821358716964" },
  ];
  const lines = [header];
  for (const item of cases) {
    lines.push(`${item.origin};20/05/2026;20/05/2026;${item.doc};2;6152;${item.amount};/  /;01;;x;y`);
    lines.push(`0109;20/05/2026;20/05/2026;${item.doc};2;2152;${item.amount};/  /;0001;${item.key};x;y`);
  }
  lines.push("0109;20/05/2026;20/05/2026;000000999;2;6152;100,00;/  /;01;;x;y");
  const projected = await projectTransferSft(new File([lines.join("\n")], "historico.csv"), DEFAULT_TRANSFER_CFOPS, () => {});
  const parsed = parseTransferHistory(await projected.blob.text(), DEFAULT_TRANSFER_CFOPS,
    new Set(DEFAULT_TRANSFER_BRANCHES.map((branch) => branch.code)));
  const docs = [...parsed.months.values()].flatMap((month) => month.documents);
  const results = reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, parsed.canceledKeys, parsed.canceledDocuments, "2026-11-05");
  assert.equal(results.length, 2);
  for (const item of cases) {
    const result = results.find((row) => row.documento === item.doc);
    assert.equal(result?.status, "Concluída");
    assert.equal(result?.origin, item.origin);
    assert.equal(result?.destination, "0109");
    assert.equal(result?.chaveNfe, item.key);
    assert.equal(result?.keyRecoveredFromEntry, true);
  }
  assert.equal(docs.some((doc) => doc.filial === "0109" && doc.direction === "out"), false);
});

test("cancelamento no histórico retira a transferência correspondente", async () => {
  const original = [header, row("0108", "30/09/2026", "6152"),
    row("0103", "01/10/2026", "2152"), row("0108", "30/09/2026", "6152", "03/10/2026")].join("\n");
  const projected = await projectTransferSft(new File([original], "historico.csv"), DEFAULT_TRANSFER_CFOPS, () => {});
  const parsed = parseTransferHistory(await projected.blob.text(), DEFAULT_TRANSFER_CFOPS,
    new Set(DEFAULT_TRANSFER_BRANCHES.map((branch) => branch.code)));
  assert.equal(parsed.canceledKeys.length, 1);
  const docs = [...parsed.months.values()].flatMap((month) => month.documents);
  assert.equal(reconcileTransfers(docs, DEFAULT_TRANSFER_BRANCHES, parsed.canceledKeys, parsed.canceledDocuments, "2026-11-05").length, 0);
});

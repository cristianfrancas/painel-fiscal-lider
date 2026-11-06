import assert from "node:assert/strict";
import test from "node:test";
import { projectTransferSft } from "../lib/project-transfer-sft.ts";
import { mergeTransferDocuments, parseTransferHistory } from "../lib/transfer-history.ts";
import { DEFAULT_TRANSFER_BRANCHES, DEFAULT_TRANSFER_CFOPS, reconcileTransfers } from "../lib/transfers.ts";

const key = "41260921615084000814550020000217171200579871";
const excludedKey = "41260921615084000814550020000217171200579872";
const header = "Filial;Data Entrada;Data Emissão;Doc. Fiscal;Série NF;Cod. Fiscal;Vlr Contábil;Data Cancel;Código Item;Chave Nfe;Coluna Extra;Coluna Extra";
const row = (filial, entrada, cfop, cancel = "  /  /    ", chave = key) =>
  `${filial};${entrada};30/09/2026;000021717;2;${cfop};106.500,00;${cancel};01;${chave};x;y`;

test("SFT histórica atravessa meses sem alterar a apuração e concilia pela chave", async () => {
  const original = ["SFT;;;;;;;;;;;", ";;;;;;;;;;;", header,
    row("0108", "30/09/2026", "6152"), row("0103", "01/10/2026", "2152"),
    row("0108", "30/09/2026", "6152", "  /  /    ", excludedKey),
    row("0109", "01/10/2026", "2152", "  /  /    ", excludedKey),
    row("0106", "01/10/2026", "2152", "03/10/2026", excludedKey)].join("\r\n");
  const projected = await projectTransferSft(new File([original], "historico.csv"), DEFAULT_TRANSFER_CFOPS, () => {});
  assert.equal(projected.sourceRows, 5);
  assert.equal(projected.projectedRows, 5);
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

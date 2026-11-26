import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { ParcelamentoGuideReferenceError, parseManualGuideAmount, parseParcelamentoGuideText, readParcelamentoGuideDetails, readParcelamentoGuideGroupTotals, readParcelamentoGuideTotal } from "../lib/parcelamento-guide.ts";
import { OCTOBER_ESTIMATES, filialGuideTotal, financialRows, parcelamentoAttachmentFor, parcelamentoDocumentationComplete, parcelamentoTotal, scCombinedRows } from "../lib/parcelamentos-model.ts";

assert.equal(parseParcelamentoGuideText("Valor original 1.000,00 Juros 25,00 Total a pagar R$ 1.025,00"), 102500);
assert.equal(parseParcelamentoGuideText("Valor total da guia: 7.461,32"), 746132);
assert.equal(parseParcelamentoGuideText("Valor Total (R$) 3.289,98"), 328998);
assert.throws(() => parseParcelamentoGuideText("Total a pagar 10,00 Total a pagar 20,00"), /totais diferentes/);
assert.throws(() => parseParcelamentoGuideText("Juros 10,00 Multa 20,00"), /identificar o total/);
assert.equal(parseManualGuideAmount("R$ 1.234,56"), 123456);
assert.throws(() => parseManualGuideAmount("1.234"), /formato/);
assert.equal(parcelamentoTotal({ principal: 10000, interest: 2000, fine: 300, guideTotal: 15500 }), 15500);

const pdf = await PDFDocument.create();
const page = pdf.addPage();
const font = await pdf.embedFont(StandardFonts.Helvetica);
page.drawText("Guia de parcelamento - Total a pagar R$ 1.234,56", { x: 30, y: 700, font });
assert.equal(await readParcelamentoGuideTotal(await pdf.save()), 123456);

const multipage = await PDFDocument.create();
const multipageFont = await multipage.embedFont(StandardFonts.Helvetica);
for (const [principal, fine, interest, total] of [["338,10", "265,06", "259,63", "862,79"], ["33,81", "26,51", "25,96", "86,28"]]) {
  const guidePage = multipage.addPage();
  guidePage.drawText("Principal", { x: 30, y: 700, font: multipageFont });
  guidePage.drawText(principal, { x: 130, y: 690, font: multipageFont });
  guidePage.drawText("Total a pagar", { x: 30, y: 650, font: multipageFont });
  guidePage.drawText(total, { x: 130, y: 640, font: multipageFont });
  guidePage.drawText("Multa", { x: 30, y: 600, font: multipageFont });
  guidePage.drawText(fine, { x: 130, y: 590, font: multipageFont });
  guidePage.drawText("Juros", { x: 30, y: 560, font: multipageFont });
  guidePage.drawText(interest, { x: 130, y: 550, font: multipageFont });
}
const multipageBytes = await multipage.save();
assert.equal(await readParcelamentoGuideTotal(multipageBytes, { agency: "SEFAZ SC", reference: "251100521018", principal: 33810 }), 86279);
assert.equal(await readParcelamentoGuideTotal(multipageBytes, { agency: "SEFAZ SC", reference: "251100521018", principal: 3381 }), 8628);
assert.deepEqual(await readParcelamentoGuideGroupTotals(multipageBytes, [{ agency: "SEFAZ SC", reference: "251100521018", principal: 33810 }, { agency: "SEFAZ SC", reference: "251100521018", principal: 3381 }]), [86279, 8628]);
assert.deepEqual(await readParcelamentoGuideDetails(multipageBytes, { agency: "SEFAZ SC", reference: "251100521018", principal: 33810 }), { principal: 33810, fine: 26506, interest: 25963, total: 86279 });
await assert.rejects(readParcelamentoGuideGroupTotals(multipageBytes, [{ agency: "SEFAZ SC", reference: "251100521018", principal: 33810 }, { agency: "SEFAZ SC", reference: "251100521018", principal: 999 }]), /duas guias/);
await assert.rejects(readParcelamentoGuideTotal(multipageBytes), /não foi possível identificar a parcela correta/);

const scRows = OCTOBER_ESTIMATES.filter((row) => row.agency === "SEFAZ SC");
assert.equal(scCombinedRows(scRows[1], OCTOBER_ESTIMATES)[0].id, scRows[0].id);
const shared = [{ key: `${scRows[0].id}|guide`, rowId: scRows[0].id, kind: "guide" }, { key: `${scRows[0].id}|finance`, rowId: scRows[0].id, kind: "finance" }];
assert.equal(parcelamentoAttachmentFor(shared, scRows[1], OCTOBER_ESTIMATES, "guide")?.rowId, scRows[0].id);
assert.equal(parcelamentoDocumentationComplete(scRows[1], shared, OCTOBER_ESTIMATES), true);

const prRows = OCTOBER_ESTIMATES.filter((row) => row.agency === "SEFAZ PR").map((row) => ({ ...row, guideTotal: row.reference === "21.062275-6" ? 328998 : 1364866 }));
const prGroup = financialRows(prRows[0], prRows);
assert.equal(prGroup.length, 2);
const prGuides = prRows.map((row) => ({ key: `${row.id}|guide`, rowId: row.id, kind: "guide" }));
assert.equal(filialGuideTotal(prGroup, prGuides.slice(0, 1), prRows), null);
assert.equal(filialGuideTotal(prGroup, prGuides, prRows), 1693864);
const prFinance = { key: `${prGroup[0].id}|finance`, rowId: prGroup[0].id, kind: "finance" };
assert.equal(parcelamentoAttachmentFor([...prGuides, prFinance], prGroup[1], prRows, "finance")?.rowId, prGroup[0].id);
assert.equal(parcelamentoDocumentationComplete(prGroup[1], [...prGuides, prFinance], prRows), true);

const prPdf = await PDFDocument.create();
const prPage = prPdf.addPage();
const prFont = await prPdf.embedFont(StandardFonts.Helvetica);
prPage.drawText("Referencia 21.062275-6", { x: 30, y: 720, font: prFont });
prPage.drawText("Valor Total (R$)", { x: 30, y: 650, font: prFont });
prPage.drawText("3.289,98", { x: 130, y: 640, font: prFont });
const prBytes = await prPdf.save();
assert.equal(await readParcelamentoGuideTotal(prBytes, { agency: "SEFAZ PR", reference: "21.062275-6", principal: 242024 }), 328998);
await assert.rejects(readParcelamentoGuideTotal(prBytes, { agency: "SEFAZ PR", reference: "21.055638-9", principal: 1053032 }), ParcelamentoGuideReferenceError);

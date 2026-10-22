import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { parseManualGuideAmount, parseParcelamentoGuideText, readParcelamentoGuideTotal } from "../lib/parcelamento-guide.ts";
import { parcelamentoTotal } from "../lib/parcelamentos-model.ts";

assert.equal(parseParcelamentoGuideText("Valor original 1.000,00 Juros 25,00 Total a pagar R$ 1.025,00"), 102500);
assert.equal(parseParcelamentoGuideText("Valor total da guia: 7.461,32"), 746132);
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

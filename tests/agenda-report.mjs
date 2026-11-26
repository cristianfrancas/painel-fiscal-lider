import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { createAgendaReport } from "../lib/agenda-report.ts";
import { currentAgendaAttachment } from "../lib/fiscal-agenda.ts";

const step = { month: "2026-08", filial: "0101", apuracaoAt: null, guideAt: "2026-09-10T12:00:00.000Z", financeAt: null };
const attachments = [
  { month: "2026-08", filial: "0101", kind: "guide", filename: "guia.pdf", mimeType: "application/pdf", size: 1, uploadedAt: "2026-09-10T13:00:00.000Z" },
  { month: "2026-08", filial: "0101", kind: "finance", filename: "antiga.png", mimeType: "image/png", size: 1, uploadedAt: "2026-09-10T12:30:00.000Z" },
];
assert.equal(currentAgendaAttachment(attachments, step, "guide")?.filename, "guia.pdf");
assert.equal(currentAgendaAttachment(attachments, step, "finance"), undefined);

const guide = await PDFDocument.create();
guide.addPage();
const guideBytes = await guide.save();
const imageBytes = new Uint8Array(await readFile(new URL("../public/lider-logo.png", import.meta.url)));
const report = await createAgendaReport({
  month: "2026-08", filial: "0101", branchName: "Curitiba", state: "PR",
  summaries: [
    { month: "2026-08", filial: "0101", direction: "Entradas", cfop: "1102", lines: 2, accounting: 20000, icmsBase: 18000, icms: 2200, icmsExempt: 0, icmsOther: 0, icmsComplement: 100, ipiBase: 0, ipi: 0 },
    { month: "2026-08", filial: "0101", direction: "Saídas", cfop: "5102", lines: 1, accounting: 30000, icmsBase: 30000, icms: 3600, icmsExempt: 0, icmsOther: 0, icmsComplement: 0, ipiBase: 0, ipi: 0 },
  ],
  balance: { month: "2026-08", filial: "0101", amount: 0 },
  guide: { metadata: { month: "2026-08", filial: "0101", kind: "guide", filename: "guia.pdf", mimeType: "application/pdf", size: guideBytes.length, uploadedAt: new Date().toISOString() }, bytes: guideBytes },
  finance: { metadata: { month: "2026-08", filial: "0101", kind: "finance", filename: "lancamento.png", mimeType: "image/png", size: imageBytes.length, uploadedAt: new Date().toISOString() }, bytes: imageBytes },
});
const parsed = await PDFDocument.load(report);
assert.equal(parsed.getPageCount(), 3);
assert.ok(report.length > guideBytes.length);
if (process.env.AGENDA_REPORT_SAMPLE) await writeFile(process.env.AGENDA_REPORT_SAMPLE, report);
console.log("PDF da Agenda Fiscal: resumo, guia e imagem gerados corretamente.");

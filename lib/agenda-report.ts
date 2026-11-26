import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { FiscalBalance } from "@/lib/data-store";
import type { AgendaAttachment } from "@/lib/fiscal-agenda";
import type { FiscalSummary } from "@/lib/parse-unified-sft";

type ReportInput = {
  month: string; filial: string; branchName: string; state: string;
  summaries: FiscalSummary[]; balance: FiscalBalance;
  guide: { metadata: AgendaAttachment; bytes: Uint8Array };
  finance: { metadata: AgendaAttachment; bytes: Uint8Array };
};

const money = (value: number) => `R$ ${(value / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (value: string) => value.normalize("NFC").replace(/[^\x20-\x7e\u00c0-\u00ff]/g, "?");

export async function createAgendaReport(input: ReportInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.11, 0.18, 0.29);
  const blue = rgb(0.11, 0.35, 0.58);
  const gray = rgb(0.37, 0.44, 0.53);
  const line = rgb(0.82, 0.86, 0.9);
  const width = 595.28;
  const height = 841.89;
  const margin = 40;
  let page: PDFPage = pdf.addPage([width, height]);
  let y = height - margin;

  const draw = (value: string, x: number, size = 9, font: PDFFont = normal, color = navy, maxWidth = width - margin - x) => {
    const original = plain(value);
    let label = original;
    while (label.length && font.widthOfTextAtSize(label === original ? label : `${label}...`, size) > maxWidth) label = label.slice(0, -1);
    if (label !== original && label.length) label += "...";
    page.drawText(label, { x, y, size, font, color });
  };
  const newPage = () => { page = pdf.addPage([width, height]); y = height - margin; };
  const space = (need: number): boolean => { if (y - need < margin) { newPage(); return true; } return false; };
  const rule = () => { page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.7, color: line }); y -= 18; };
  const labelValue = (label: string, value: string, x: number) => {
    draw(label, x, 8, bold, gray); y -= 14; draw(value, x, 11, bold); y += 14;
  };

  draw("LIDER | AGENDA FISCAL", margin, 11, bold, blue); y -= 30;
  draw("Detalhamento de ICMS por filial", margin, 20, bold); y -= 25;
  draw(`${input.filial} - ${input.branchName} (${input.state})`, margin, 12, bold); y -= 17;
  draw(`Competencia: ${input.month.slice(5, 7)}/${input.month.slice(0, 4)}   |   Gerado em: ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`, margin, 9, normal, gray); y -= 20;
  rule();

  const rows = input.summaries.filter((row) => row.month === input.month && row.filial === input.filial);
  const totals = (direction: "Entradas" | "Saídas") => {
    const subset = rows.filter((row) => row.direction === direction);
    return { subset, accounting: subset.reduce((sum, row) => sum + row.accounting, 0), icmsBase: subset.reduce((sum, row) => sum + row.icmsBase, 0), icms: subset.reduce((sum, row) => sum + row.icms, 0), icmsExempt: subset.reduce((sum, row) => sum + row.icmsExempt, 0), icmsOther: subset.reduce((sum, row) => sum + row.icmsOther, 0), icmsComplement: subset.reduce((sum, row) => sum + row.icmsComplement, 0), ipi: subset.reduce((sum, row) => sum + row.ipi, 0) };
  };
  const entradas = totals("Entradas");
  const saidas = totals("Saídas");
  const result = input.balance.amount + entradas.icms - saidas.icms - entradas.icmsComplement;
  draw("RESULTADO DA APURACAO", margin, 10, bold, blue); y -= 22;
  labelValue("Saldo anterior", money(input.balance.amount), margin);
  labelValue("ICMS entradas", money(entradas.icms), 205);
  labelValue("ICMS saidas", money(saidas.icms), 385); y -= 36;
  labelValue("DIFAL / ICMS complementar", money(entradas.icmsComplement), margin);
  labelValue(result < 0 ? "Total a recolher" : "Saldo credor", money(Math.abs(result)), 300); y -= 36;
  rule();

  for (const [title, group] of [["ENTRADAS", entradas], ["SAIDAS", saidas]] as const) {
    space(135);
    draw(title, margin, 11, bold, blue); y -= 19;
    draw(`Valor contabil: ${money(group.accounting)}   |   Base ICMS: ${money(group.icmsBase)}   |   ICMS: ${money(group.icms)}`, margin, 9); y -= 16;
    draw(`Isentas: ${money(group.icmsExempt)}   |   Outras: ${money(group.icmsOther)}   |   ICMS com.: ${money(group.icmsComplement)}   |   IPI: ${money(group.ipi)}`, margin, 8, normal, gray); y -= 22;
    const positions = [margin, 90, 140, 245, 350, 450];
    const tableHead = () => { ["CFOP", "Linhas", "Vlr contabil", "Base ICMS", "ICMS", "ICMS com."].forEach((head, index) => draw(head, positions[index], 8, bold, gray)); y -= 10; rule(); };
    tableHead();
    for (const item of group.subset) {
      if (space(25)) { draw(`${title} (continuacao)`, margin, 10, bold, blue); y -= 23; tableHead(); }
      [item.cfop, String(item.lines), money(item.accounting), money(item.icmsBase), money(item.icms), money(item.icmsComplement)]
        .forEach((value, index) => draw(value, positions[index], 8, normal, navy, (positions[index + 1] ?? width - margin) - positions[index] - 5));
      y -= 17;
    }
    y -= 12; rule();
  }

  space(75);
  draw("ANEXOS", margin, 11, bold, blue); y -= 20;
  draw(`Guia: ${input.guide.metadata.filename}`, margin, 8, normal, gray); y -= 15;
  draw(`LANÇAMENTO FINANCEIRO: ${input.finance.metadata.filename}`, margin, 8, normal, gray); y -= 20;
  if (input.finance.metadata.amountSource === "manual" && input.finance.metadata.validatedAmount !== null) {
    draw(`Valor informado manualmente: ${money(input.finance.metadata.validatedAmount)} (conferido com o total da guia)`, margin, 8, normal, gray); y -= 16;
  }
  draw("As páginas seguintes contêm a guia e o comprovante visual do lançamento financeiro.", margin, 8, normal, gray);

  if (input.guide.metadata.mimeType === "application/pdf") {
    const source = await PDFDocument.load(input.guide.bytes);
    const copied = await pdf.copyPages(source, source.getPageIndices());
    for (const attached of copied) pdf.addPage(attached);
  } else {
    await addImagePage(pdf, input.guide.bytes, input.guide.metadata.mimeType, "GUIA DE ARRECADACAO", normal, bold);
  }
  await addImagePage(pdf, input.finance.bytes, input.finance.metadata.mimeType, "LANÇAMENTO FINANCEIRO", normal, bold);
  return pdf.save();
}

async function addImagePage(pdf: PDFDocument, bytes: Uint8Array, mimeType: string, title: string, normal: PDFFont, bold: PDFFont): Promise<void> {
  const image = mimeType === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  const page = pdf.addPage([595.28, 841.89]);
  page.drawText(title, { x: 40, y: 790, size: 14, font: bold, color: rgb(0.11, 0.18, 0.29) });
  page.drawText("Anexo da Agenda Fiscal", { x: 40, y: 772, size: 9, font: normal, color: rgb(0.37, 0.44, 0.53) });
  const scale = Math.min(515 / image.width, 710 / image.height, 1);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  page.drawImage(image, { x: (595.28 - drawWidth) / 2, y: 745 - drawHeight, width: drawWidth, height: drawHeight });
}

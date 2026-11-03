import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from "pdf-lib";
import { isAutomaticDebit, isClosedParcelamentoMonth, parcelamentoTotal, type ParcelamentoAttachment, type ParcelamentoRow } from "@/lib/parcelamentos-model";
import type { ParcelamentoGuideDetails } from "@/lib/parcelamento-guide";

type FileData = { metadata: ParcelamentoAttachment; bytes: Uint8Array };
type ReportRow = { row: ParcelamentoRow; guide: FileData | null; finance: FileData | null; sharedPaymentTotal?: number | null; details?: ParcelamentoGuideDetails | null };
const money = (cents: number) => `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (value: string) => value.normalize("NFC").replace(/[^\x20-\x7e\u00c0-\u00ff]/g, "?");
const date = (value: string) => value.length >= 10 ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : value;
const summaryWidth = 1190.55, summaryHeight = 841.89, attachmentWidth = 595.28, attachmentHeight = 841.89;
const columns = [
  { title: "ESTADO", width: 86 }, { title: "FILIAL", width: 142 }, { title: "REF.", width: 203 },
  { title: "PARCELA", width: 70 }, { title: "VENCIMENTO", width: 89 }, { title: "VLR PARCELA", width: 107 },
  { title: "JUROS", width: 89 }, { title: "MULTA", width: 88 }, { title: "TOTAL", width: 112 }, { title: "STATUS", width: 100 },
] as const;
const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
const tableX = (summaryWidth - tableWidth) / 2;

function fit(value: string, font: PDFFont, size: number, width: number): string {
  const full = plain(value);
  if (font.widthOfTextAtSize(full, size) <= width) return full;
  let shortened = full;
  while (shortened.length && font.widthOfTextAtSize(`${shortened}...`, size) > width) shortened = shortened.slice(0, -1);
  return `${shortened}...`;
}

export async function createParcelamentosReport(month: string, rows: ReportRow[], closedMonths: string[] = []): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.10, 0.18, 0.29), blue = rgb(0.11, 0.34, 0.56);
  const pale = rgb(0.88, 0.91, 0.95), subtotalFill = rgb(0.93, 0.96, 0.98);
  const gold = rgb(0.96, 0.80, 0.19), border = rgb(0.38, 0.45, 0.53);
  let page: PDFPage;
  let y = 0, pageNumber = 0;

  function summaryPage() {
    page = pdf.addPage([summaryWidth, summaryHeight]);
    pageNumber += 1;
    page.drawText("LIDER - LOJAS", { x: tableX, y: summaryHeight - 62, size: 23, font: bold, color: navy });
    page.drawRectangle({ x: tableX, y: summaryHeight - 76, width: 70, height: 5, color: rgb(0.10, 0.55, 0.36) });
    page.drawRectangle({ x: tableX + 70, y: summaryHeight - 76, width: 70, height: 5, color: rgb(0.75, 0.13, 0.24) });
    page.drawRectangle({ x: tableX + 140, y: summaryHeight - 76, width: 70, height: 5, color: gold });
    page.drawText("PARCELAMENTOS | RESUMO PARA O FINANCEIRO", { x: tableX + 550, y: summaryHeight - 61, size: 14, font: bold, color: blue });
    const dueDates = [...new Set(rows.map(({ row }) => row.dueDate))];
    const meta = [["MES", `${month.slice(5, 7)}/${month.slice(0, 4)}`], ["VENCIMENTO", dueDates.length === 1 ? date(dueDates[0]) : "CONFORME TABELA"]];
    meta.forEach(([label, value], index) => {
      const top = summaryHeight - 105 - index * 27;
      page.drawRectangle({ x: tableX, y: top - 23, width: 275, height: 23, color: pale, borderColor: border, borderWidth: 0.7 });
      page.drawLine({ start: { x: tableX + 102, y: top }, end: { x: tableX + 102, y: top - 23 }, thickness: 0.7, color: border });
      page.drawText(label, { x: tableX + 8, y: top - 16, size: 10, font: bold, color: navy });
      page.drawText(value, { x: tableX + 112, y: top - 16, size: 10, font: bold, color: navy });
    });
    page.drawText(`Pagina ${pageNumber} do resumo`, { x: summaryWidth - tableX - 95, y: 36, size: 8, font: normal, color: border });
    page.drawText("Juros e multa com guia PDF sao extraidos e conciliados com o total. '-' indica leitura indisponivel.", { x: tableX, y: 51, size: 8, font: normal, color: border });
    page.drawText("RFB em debito automatico e meses finalizados podem usar valores cadastrados.", { x: tableX, y: 38, size: 8, font: normal, color: border });
    y = summaryHeight - 200;
  }
  function ensure(height: number) { if (y - height < 90) summaryPage(); }
  function tableRow(cells: string[], height: number, options: { header?: boolean; subtotal?: boolean } = {}) {
    let x = tableX;
    columns.forEach((column, index) => {
      page.drawRectangle({ x, y: y - height, width: column.width, height, color: options.header ? pale : options.subtotal ? subtotalFill : rgb(1, 1, 1), borderColor: border, borderWidth: 0.55 });
      const font = options.header || options.subtotal ? bold : normal;
      const size = options.header ? 8.2 : 8.5;
      const value = fit(cells[index] ?? "", font, size, column.width - 10);
      const right = index >= 5 && index <= 8;
      page.drawText(value, { x: right ? x + column.width - 5 - font.widthOfTextAtSize(value, size) : x + 5, y: y - height + (height - size) / 2 + 2, size, font, color: options.subtotal && index === 8 ? blue : navy });
      x += column.width;
    });
    y -= height;
  }

  summaryPage();
  const groups = new Map<string, ReportRow[]>();
  for (const item of rows) {
    const key = `${item.row.agency}|${item.row.branch}`;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  let grandTotal = 0;
  for (const group of groups.values()) {
    ensure(75);
    tableRow(columns.map((column) => column.title), 25, { header: true });
    let subtotal = 0;
    for (const { row, guide, details } of group) {
      if (y - 48 < 90) {
        summaryPage();
        tableRow(columns.map((column) => column.title), 25, { header: true });
      }
      const closed = isClosedParcelamentoMonth(row.month, closedMonths), automatic = isAutomaticDebit(row);
      const verified = details && row.guideTotal === details.total ? details : null;
      const principal = verified?.principal ?? (closed || automatic ? row.principal : null);
      const interest = verified?.interest ?? (closed || automatic ? row.interest : null);
      const fine = verified?.fine ?? (closed || automatic ? row.fine : null);
      const total = parcelamentoTotal(row);
      subtotal += total;
      const status = closed ? month === "2026-09" ? "PAGO" : "FINALIZADO" : automatic ? "DEB AUTOMATICO" : verified ? row.status : guide ? "CONFERIR GUIA" : row.source === "estimativa" ? "PREVISTO" : "SEM GUIA";
      tableRow([row.agency, row.branch, row.reference, row.installment, date(row.dueDate), principal === null ? "-" : money(principal), interest === null ? "-" : money(interest), fine === null ? "-" : money(fine), money(total), status], 25);
    }
    grandTotal += subtotal;
    if (group.length > 1) {
      if (y - 35 < 90) {
        summaryPage();
        tableRow(columns.map((column) => column.title), 25, { header: true });
      }
      tableRow(["", `TOTAL ${group[0].row.branch}`, "", "", "", "", "", "", money(subtotal), ""], 25, { subtotal: true });
    }
    y -= 24;
  }
  ensure(42);
  tableRow(["", "TOTAL GERAL", "", "", "", "", "", "", money(grandTotal), ""], 27, { subtotal: true });

  const appended = new Set<string>();
  async function append(kind: "GUIA" | "LANCAMENTO FINANCEIRO", item: FileData, row: ParcelamentoRow) {
    if (appended.has(item.metadata.objectKey)) return;
    appended.add(item.metadata.objectKey);
    if (item.metadata.mimeType === "application/pdf") {
      const source = await PDFDocument.load(item.bytes);
      for (const copied of await pdf.copyPages(source, source.getPageIndices())) pdf.addPage(copied);
      return;
    }
    const image = item.metadata.mimeType === "image/png" ? await pdf.embedPng(item.bytes) : await pdf.embedJpg(item.bytes);
    const attached = pdf.addPage([attachmentWidth, attachmentHeight]);
    attached.drawText(fit(`${kind} | ${row.branch} | ${row.reference}`, bold, 11, attachmentWidth - 80), { x: 40, y: attachmentHeight - 40, size: 11, font: bold, color: navy });
    const scale = Math.min(515 / image.width, 720 / image.height, 1);
    const width = image.width * scale, height = image.height * scale;
    attached.drawImage(image, { x: (attachmentWidth - width) / 2, y: attachmentHeight - 78 - height, width, height });
  }
  for (const group of groups.values()) {
    for (const { row, guide } of group) if (guide) await append("GUIA", guide, row);
    for (const { row, finance } of group) if (finance) await append("LANCAMENTO FINANCEIRO", finance, row);
  }
  return pdf.save();
}

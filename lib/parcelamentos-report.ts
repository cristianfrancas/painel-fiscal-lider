import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { isAutomaticDebit, isClosedParcelamentoMonth, parcelamentoTotal, type ParcelamentoAttachment, type ParcelamentoRow } from "@/lib/parcelamentos-model";

type FileData = { metadata: ParcelamentoAttachment; bytes: Uint8Array };
type ReportRow = { row: ParcelamentoRow; guide: FileData | null; finance: FileData | null; sharedPaymentTotal?: number | null };

const money = (cents: number) => `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (value: string) => value.normalize("NFC").replace(/[^\x20-\x7e\u00c0-\u00ff]/g, "?");
const date = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;

export async function createParcelamentosReport(month: string, rows: ReportRow[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.11, 0.18, 0.29);
  const blue = rgb(0.11, 0.35, 0.58);
  const muted = rgb(0.37, 0.44, 0.53);
  const line = rgb(0.82, 0.86, 0.9);
  const width = 595.28;
  const height = 841.89;
  const margin = 40;
  let page = pdf.addPage([width, height]);
  let y = height - margin;
  const draw = (value: string, x: number, size = 9, font: PDFFont = normal, color = navy, maxWidth = width - margin - x) => {
    const original = plain(value);
    let label = original;
    while (label.length && font.widthOfTextAtSize(label === original ? label : `${label}...`, size) > maxWidth) label = label.slice(0, -1);
    page.drawText(label === original ? label : `${label}...`, { x, y, size, font, color });
  };
  const nextPage = () => { page = pdf.addPage([width, height]); y = height - margin; };
  const room = (need: number) => { if (y - need < margin) nextPage(); };
  const rule = () => { page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.7, color: line }); y -= 17; };

  draw("LIDER | TOOLBOX", margin, 11, bold, blue); y -= 28;
  draw("Parcelamentos - relatorio consolidado", margin, 19, bold); y -= 25;
  draw(`Competencia: ${month.slice(5, 7)}/${month.slice(0, 4)}   |   Gerado em: ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`, margin, 9, normal, muted); y -= 18;
  rule();
  const total = rows.reduce((sum, item) => sum + parcelamentoTotal(item.row), 0);
  const estimated = rows.some((item) => item.row.source === "estimativa");
  const documentationComplete = rows.filter((item) => isClosedParcelamentoMonth(item.row.month) || isAutomaticDebit(item.row) || (item.guide && item.finance)).length;
  draw(`${rows.length} lancamentos`, margin, 11, bold); draw(`${estimated ? "Total previsto" : "Total"}: ${money(total)}`, 310, 12, bold, blue); y -= 21;
  draw(`${documentationComplete} de ${rows.length} sem anexos pendentes`, margin, 9, normal, muted); y -= 18;
  if (estimated) { draw("PREVIA: juros estimados pelo historico. Confira os valores oficiais antes do pagamento.", margin, 8, bold, muted); y -= 18; }
  rule();

  const sharedSummaries = new Set<string>();
  for (const { row, guide, finance, sharedPaymentTotal } of rows) {
    const sharedKey = `${row.month}|${row.branch}|${row.reference}|${row.installment}`;
    const showShared = sharedPaymentTotal != null && !sharedSummaries.has(sharedKey);
    if (showShared) sharedSummaries.add(sharedKey);
    room((row.source === "estimativa" ? 126 : 113) + (row.guideTotal != null ? 15 : 0) + (showShared ? 15 : 0));
    const closed = isClosedParcelamentoMonth(row.month);
    const automatic = isAutomaticDebit(row);
    const attachmentLabel = closed ? "dispensado (mes fechado)" : automatic ? "dispensado (debito automatico)" : "nao anexado";
    draw(`${row.agency}  |  ${row.branch}`, margin, 11, bold, blue); y -= 17;
    draw(`Referencia: ${row.reference}  |  Parcela: ${row.installment}  |  Vencimento: ${date(row.dueDate)}`, margin, 9); y -= 15;
    if (row.guideTotal != null) {
      draw(`Total da guia: ${money(row.guideTotal)} (${row.guideTotalSource === "pdf" ? "lido do PDF" : "informado pelo usuario"})`, margin, 8, bold); y -= 15;
      draw(`Componentes cadastrados, nao extraidos da guia: parcela ${money(row.principal)} | juros ${money(row.interest)} | multa ${money(row.fine)}`, margin, 8); y -= 15;
    } else {
      draw(`Valor: ${money(row.principal)}  |  Juros: ${money(row.interest)}  |  Multa: ${money(row.fine)}  |  Total: ${money(parcelamentoTotal(row))}`, margin, 8); y -= 15;
    }
    draw(`Status: ${closed ? "PAGO - FECHADO" : row.status}  |  Guia: ${guide?.metadata.filename ?? attachmentLabel}`, margin, 8, normal, muted); y -= 14;
    draw(`LANCAMENTO FINANCEIRO: ${finance?.metadata.filename ?? attachmentLabel}`, margin, 8, normal, muted); y -= 13;
    if (showShared) { draw(`SC: duas guias em um PDF; um lancamento financeiro no total de ${money(sharedPaymentTotal)}`, margin, 8, bold, blue); y -= 15; }
    if (row.source === "estimativa") { draw(automatic ? "Valor e vencimento previstos pelo historico; confirmar no extrato do debito automatico." : "Valor e vencimento previstos, ainda nao confirmados na guia.", margin, 8, bold, muted); y -= 13; }
    rule();
  }

  const hasDocuments = rows.some((item) => item.guide || item.finance);
  if (hasDocuments) {
    nextPage();
    draw("DOCUMENTOS ANEXADOS", margin, 14, bold, blue); y -= 20;
    draw("Guias e prints financeiros nas paginas seguintes, na ordem abaixo.", margin, 9, normal, muted); y -= 23;
    const listed = new Set<string>();
    for (const { row, guide, finance } of rows) {
      if (!guide && !finance) continue;
      const key = `${guide?.metadata.objectKey ?? ""}|${finance?.metadata.objectKey ?? ""}`;
      if (listed.has(key)) continue;
      listed.add(key);
      room(45);
      draw(`${row.branch} | ${row.reference} | ${row.installment}`, margin, 10, bold); y -= 15;
      draw(`Guia: ${guide?.metadata.filename ?? "nao anexada"}  |  Financeiro: ${finance?.metadata.filename ?? "nao anexado"}`, margin, 8, normal, muted); y -= 22;
    }
  }
  const appended = new Set<string>();
  for (const { row, guide, finance } of rows) {
    for (const [kind, item] of [["GUIA", guide], ["LANCAMENTO FINANCEIRO", finance]] as const) {
      if (!item) continue;
      if (appended.has(item.metadata.objectKey)) continue;
      appended.add(item.metadata.objectKey);
      if (item.metadata.mimeType === "application/pdf") {
        const source = await PDFDocument.load(item.bytes);
        const pages = await pdf.copyPages(source, source.getPageIndices());
        for (const copied of pages) pdf.addPage(copied);
      } else {
        const image = item.metadata.mimeType === "image/png" ? await pdf.embedPng(item.bytes) : await pdf.embedJpg(item.bytes);
        const attached = pdf.addPage([width, height]);
        attached.drawText(plain(`${kind} | ${row.branch} | ${row.reference} | ${row.installment}`), { x: margin, y: height - margin, size: 11, font: bold, color: navy });
        const scale = Math.min(515 / image.width, 720 / image.height, 1);
        const w = image.width * scale;
        const h = image.height * scale;
        attached.drawImage(image, { x: (width - w) / 2, y: height - 78 - h, width: w, height: h });
      }
    }
  }
  return pdf.save();
}

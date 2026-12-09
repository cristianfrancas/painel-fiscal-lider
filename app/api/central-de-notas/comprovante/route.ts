import { env } from "cloudflare:workers";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { canAccessFlowDocument } from "@/lib/xml-flow-privacy";

export const dynamic = "force-dynamic";

type Proof = { protocol?: string; at?: string; justification?: string; registeredBy?: string };
type Invoice = { branch: string; recipientCnpj: string; accessKey: string; invoiceNumber: string | null;
  supplierName: string | null; supplierCnpj: string | null };
const safe = (value: unknown) => String(value ?? "Não informado").replace(/[\u0000-\u001f]/g, " ").slice(0, 500);
const dateTime = (value?: string) => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" }).format(new Date(value))
  : "Não informado";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^01\d{2}:\d{44}$/.test(id)) return Response.json({ error: "NF-e inválida." }, { status: 400 });
  if (!env.DB || !await canAccessFlowDocument(actor, id))
    return Response.json({ error: "Nota não encontrada ou sem acesso." }, { status: 404 });
  const [invoice, state] = await Promise.all([
    env.DB.prepare(`SELECT branch, recipient_cnpj AS recipientCnpj, access_key AS accessKey,
      invoice_number AS invoiceNumber, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj
      FROM received_xml_invoices WHERE id = ?`).bind(id).first<Invoice>(),
    env.DB.prepare("SELECT value FROM site_state WHERE key = ?").bind(`xml_nao_realizada:${id}`).first<{ value: string }>(),
  ]);
  let proof: Proof | null = null;
  try { proof = state ? JSON.parse(state.value) as Proof : null; } catch { /* Registro inválido. */ }
  if (!invoice || !proof?.protocol)
    return Response.json({ error: "O comprovante ainda não está disponível." }, { status: 404 });

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const green = rgb(0.12, 0.38, 0.27);
  const dark = rgb(0.13, 0.19, 0.17);
  let y = 785;
  const line = (label: string, value: string, gap = 29) => {
    page.drawText(label, { x: 48, y, font: bold, size: 10, color: green });
    y -= 15;
    for (const part of wrap(safe(value), regular, 10, 495)) {
      page.drawText(part, { x: 48, y, font: regular, size: 10, color: dark });
      y -= 15;
    }
    y -= gap - 15;
  };
  page.drawText("LÍDER | PAINEL FISCAL", { x: 48, y, font: bold, size: 12, color: green });
  y -= 34;
  page.drawText("Registro de operação não realizada", { x: 48, y, font: bold, size: 19, color: dark });
  y -= 25;
  page.drawText("Manifestação da NF-e registrada na SEFAZ", { x: 48, y, font: regular, size: 11, color: dark });
  y -= 43;
  line("PROTOCOLO DE REGISTRO", safe(proof.protocol));
  line("DATA E HORA DO REGISTRO NO PAINEL", dateTime(proof.at));
  line("NF-e / FILIAL", `${safe(invoice.invoiceNumber)} / ${invoice.branch}`);
  line("CHAVE DE ACESSO", invoice.accessKey);
  line("DESTINATÁRIO", invoice.recipientCnpj);
  line("EMITENTE", `${safe(invoice.supplierName)} · CNPJ ${safe(invoice.supplierCnpj)}`);
  line("JUSTIFICATIVA INFORMADA", safe(proof.justification), 35);
  if (proof.registeredBy) line("REGISTRADO NO PAINEL POR", safe(proof.registeredBy));
  page.drawLine({ start: { x: 48, y: 112 }, end: { x: 547, y: 112 }, thickness: 1, color: rgb(0.8, 0.85, 0.81) });
  page.drawText("Comprovante gerado pelo Painel Líder com o protocolo retornado pela SEFAZ.", { x: 48, y: 91, font: regular, size: 9, color: dark });
  page.drawText("Este evento não cancela automaticamente a NF-e.", { x: 48, y: 75, font: regular, size: 9, color: dark });
  const bytes = await pdf.save();
  return new Response(bytes as BodyInit, { headers: {
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="operacao-nao-realizada-${invoice.branch}-${invoice.invoiceNumber ?? "nfe"}.pdf"`,
    "Cache-Control": "private, no-store",
  } });
}

function wrap(value: string, font: { widthOfTextAtSize: (text: string, size: number) => number }, size: number, maxWidth: number): string[] {
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const trial = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(trial, size) <= maxWidth) { current = trial; continue; }
    if (current) lines.push(current);
    current = word;
    while (font.widthOfTextAtSize(current, size) > maxWidth && current.length > 1) {
      let cutoff = current.length - 1;
      while (cutoff > 1 && font.widthOfTextAtSize(current.slice(0, cutoff), size) > maxWidth) cutoff--;
      lines.push(current.slice(0, cutoff));
      current = current.slice(cutoff);
    }
  }
  if (current) lines.push(current);
  return lines;
}

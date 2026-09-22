import { env } from "cloudflare:workers";
import { PDFDocument } from "pdf-lib";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, getAgendaAttachment, getAgendaData, getFiscalData, saveAgendaAttachment } from "@/lib/data-store";
import { agendaRows, currentAgendaAttachment, type AgendaAttachmentKind } from "@/lib/fiscal-agenda";

export const dynamic = "force-dynamic";

function detectedType(bytes: Uint8Array): string | null {
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  return null;
}

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode anexar documentos." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento de anexos indisponível." }, { status: 503 });
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 16_000_000) return Response.json({ error: "Arquivo muito grande. O limite da guia é 15 MB." }, { status: 413 });
  try {
    const form = await request.formData();
    const month = form.get("month");
    const filial = form.get("filial");
    const kind = form.get("kind");
    const file = form.get("file");
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof filial !== "string" || !branches[filial] || (kind !== "guide" && kind !== "finance") || !(file instanceof File)) {
      return Response.json({ error: "Mês, filial ou arquivo inválido." }, { status: 400 });
    }
    const attachmentKind: AgendaAttachmentKind = kind;
    const maxSize = kind === "guide" ? 15_000_000 : 10_000_000;
    if (!file.size || file.size > maxSize) return Response.json({ error: `O anexo deve ter até ${maxSize / 1_000_000} MB.` }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mimeType = detectedType(bytes);
    if (!mimeType || (kind === "finance" && mimeType === "application/pdf")) {
      return Response.json({ error: kind === "guide" ? "Envie a guia em PDF, PNG ou JPG." : "Envie a imagem do lançamento em PNG ou JPG." }, { status: 415 });
    }
    if (mimeType === "application/pdf") {
      try {
        const pdf = await PDFDocument.load(bytes);
        if (!pdf.getPageCount()) throw new Error("PDF vazio");
      } catch { return Response.json({ error: "O PDF da guia não pôde ser lido. Envie um PDF válido, sem senha." }, { status: 415 }); }
    } else {
      try {
        const probe = await PDFDocument.create();
        if (mimeType === "image/png") await probe.embedPng(bytes);
        else await probe.embedJpg(bytes);
      } catch { return Response.json({ error: "A imagem não pôde ser lida. Envie um PNG ou JPG válido." }, { status: 415 }); }
    }
    const [fiscal, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
    if (!fiscal.storageAvailable || !agenda.storageAvailable) return Response.json({ error: "Agenda indisponível." }, { status: 503 });
    const row = agendaRows(month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps)
      .find((item) => item.filial === filial);
    if (!row?.guideDone) return Response.json({ error: "Confirme a guia na Apuração Fiscal antes de anexá-la." }, { status: 409 });
    const step = agenda.steps.find((item) => item.month === month && item.filial === filial);
    if (kind === "finance" && !currentAgendaAttachment(agenda.attachments, step, "guide")) {
      return Response.json({ error: "Anexe a guia antes da imagem do financeiro." }, { status: 409 });
    }
    const previous = await getAgendaAttachment(month, filial, attachmentKind);
    const objectKey = `agenda/${month}/${filial}/${kind}/${crypto.randomUUID()}`;
    await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: mimeType } });
    try {
      await saveAgendaAttachment({ month, filial, kind: attachmentKind, objectKey, filename: file.name.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 180) || "anexo", mimeType, size: bytes.length, uploadedAt: new Date().toISOString(), uploadedBy: user.email });
    } catch (error) {
      await env.BUCKET.delete(objectKey).catch(() => undefined);
      throw error;
    }
    if (previous && previous.objectKey !== objectKey) await env.BUCKET.delete(previous.objectKey).catch((error) => console.error("Falha ao remover anexo substituído:", error));
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao anexar documento fiscal:", error);
    return Response.json({ error: "Não foi possível salvar o anexo. Tente novamente." }, { status: 500 });
  }
}

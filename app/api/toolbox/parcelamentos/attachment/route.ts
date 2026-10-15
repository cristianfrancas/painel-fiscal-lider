import { env } from "cloudflare:workers";
import { PDFDocument } from "pdf-lib";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getParcelamentoAttachment, getParcelamentoRow, saveParcelamentoAttachment } from "@/lib/parcelamentos";
import { isAutomaticDebit, isClosedParcelamentoMonth } from "@/lib/parcelamentos-model";

export const dynamic = "force-dynamic";

function detectType(bytes: Uint8Array): string | null {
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
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > 10_500_000) return Response.json({ error: "O limite por arquivo é 10 MB." }, { status: 413 });
  try {
    const form = await request.formData();
    const rowId = form.get("rowId");
    const kind = form.get("kind");
    const file = form.get("file");
    if (typeof rowId !== "string" || !/^[a-zA-Z0-9-]{1,90}$/.test(rowId) || (kind !== "guide" && kind !== "finance") || !(file instanceof File)) return Response.json({ error: "Parcelamento ou arquivo inválido." }, { status: 400 });
    const row = await getParcelamentoRow(rowId);
    if (!row) return Response.json({ error: "Parcelamento não encontrado." }, { status: 404 });
    if (isClosedParcelamentoMonth(row.month)) return Response.json({ error: "Este mês já está fechado e pago." }, { status: 409 });
    if (isAutomaticDebit(row)) return Response.json({ error: "Débito automático da RFB não exige guia nem print financeiro." }, { status: 409 });
    if (row.source === "estimativa") return Response.json({ error: "Confirme o valor e o vencimento com a guia antes de anexá-la." }, { status: 409 });
    if (!file.size || file.size > 10_000_000) return Response.json({ error: "O arquivo deve ter até 10 MB." }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mimeType = detectType(bytes);
    if (!mimeType || (kind === "finance" && mimeType === "application/pdf")) return Response.json({ error: kind === "guide" ? "Envie a guia em PDF, PNG ou JPG." : "Envie o print financeiro em PNG ou JPG." }, { status: 415 });
    try {
      const probe = await PDFDocument.create();
      if (mimeType === "application/pdf") {
        const source = await PDFDocument.load(bytes);
        if (!source.getPageCount()) throw new Error("PDF vazio");
      } else if (mimeType === "image/png") await probe.embedPng(bytes);
      else await probe.embedJpg(bytes);
    } catch { return Response.json({ error: "O arquivo não pôde ser lido. Envie um PDF sem senha ou uma imagem válida." }, { status: 415 }); }
    const previous = await getParcelamentoAttachment(rowId, kind);
    const objectKey = `parcelamentos/${row.month}/${rowId}/${kind}/${crypto.randomUUID()}`;
    await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: mimeType } });
    try {
      await saveParcelamentoAttachment({ key: `${rowId}|${kind}`, rowId, kind, objectKey, filename: file.name.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 180) || "anexo", mimeType, size: bytes.length, uploadedAt: new Date().toISOString(), uploadedBy: user.email });
    } catch (error) {
      await env.BUCKET.delete(objectKey).catch(() => undefined);
      throw error;
    }
    if (previous && previous.objectKey !== objectKey) await env.BUCKET.delete(previous.objectKey).catch((error) => console.error("Falha ao remover anexo substituído:", error));
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao anexar documento de parcelamento:", error);
    return Response.json({ error: "Não foi possível salvar o anexo." }, { status: 500 });
  }
}

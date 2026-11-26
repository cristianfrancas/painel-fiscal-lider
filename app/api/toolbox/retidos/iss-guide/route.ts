import { env } from "cloudflare:workers";
import { PDFDocument } from "pdf-lib";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { saveRetidoIssGuide } from "@/lib/retidos-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode anexar guias de ISS." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie a guia em PDF." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > 10_500_000) return Response.json({ error: "A guia deve ter até 10 MB." }, { status: 413 });
  try {
    const form = await request.formData();
    const month = form.get("month");
    const invoiceKey = form.get("invoiceKey");
    const file = form.get("file");
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof invoiceKey !== "string" || !invoiceKey.startsWith(`${month}|`) || invoiceKey.length > 300 || !(file instanceof File) || !file.size || file.size > 10_000_000) {
      return Response.json({ error: "Mês, nota fiscal ou PDF inválido." }, { status: 400 });
    }
    const period = await env.DB.prepare("SELECT active_import_id AS importId, finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
      .bind(month).first<{ importId: string; finalizedAt: string | null }>();
    if (!period?.finalizedAt) return Response.json({ error: "Finalize a apuração antes de anexar o ISS." }, { status: 409 });
    const entry = await env.DB.prepare("SELECT key FROM retidos_entries WHERE import_id = ? AND invoice_key = ? AND tributo = 'ISS' AND iss_ignored_at IS NULL")
      .bind(period.importId, invoiceKey).first();
    if (!entry) return Response.json({ error: "Não encontrei o ISS desta nota na apuração." }, { status: 404 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") return Response.json({ error: "Envie a guia de ISS em PDF." }, { status: 415 });
    try {
      const pdf = await PDFDocument.load(bytes);
      if (!pdf.getPageCount()) throw new Error("PDF vazio");
    } catch { return Response.json({ error: "O PDF da guia de ISS não pôde ser lido. Envie um PDF válido, sem senha." }, { status: 415 }); }
    const objectKey = `retidos/${month}/iss/${crypto.randomUUID()}.pdf`;
    await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
    let previous: string | null;
    try {
      previous = await saveRetidoIssGuide(month, invoiceKey, objectKey, file.name.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 180) || "iss.pdf", user.email);
    } catch (error) { await env.BUCKET.delete(objectKey).catch(() => undefined); throw error; }
    if (previous && previous !== objectKey) await env.BUCKET.delete(previous).catch((error) => console.error("Falha ao remover guia de ISS substituída:", error));
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Falha ao anexar guia de ISS:", error);
    return Response.json({ error: "Não foi possível anexar a guia de ISS. Tente novamente." }, { status: 500 });
  }
}

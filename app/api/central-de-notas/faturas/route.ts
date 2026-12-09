import { env } from "cloudflare:workers";
import { getXmlFlowActor } from "@/lib/fiscal-access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { manualFaturaRecord, normalizeFaturaNumber, readManualFatura, validIsoDay } from "@/lib/manual-faturas";
import { parseFaturaOrderNumbers, validatedFaturaOrders } from "@/lib/manual-fatura-orders";
import { makePurchaseLink } from "@/lib/xml-purchase-link";
import { canSeeFlowInvoice, protectedSuppliers } from "@/lib/xml-flow-privacy";
import { isValidFaturaCnpj, lookupFaturaSupplier } from "@/lib/xml-fatura-supplier";
import { XML_FLOW_START } from "@/lib/xml-flow-period";

export const dynamic = "force-dynamic";
const MAX_ATTACHMENT = 10 * 1024 * 1024;
const MAX_REQUEST = MAX_ATTACHMENT + 200_000;

function mimeFor(bytes: Uint8Array): string | null {
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  try {
    const row = await readManualFatura(id, actor);
    return row ? Response.json({ fatura: manualFaturaRecord(row) }, { headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "Fatura não encontrada." }, { status: 404 });
  } catch (error) {
    console.error("Falha ao consultar fatura:", error);
    return Response.json({ error: "Consulta temporariamente indisponível." }, { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) return new Response(null, { status: 415 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_REQUEST) return Response.json({ error: "O arquivo deve ter até 10 MB." }, { status: 413 });
  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ error: "Formulário inválido." }, { status: 400 });
  const str = (name: string) => typeof form.get(name) === "string" ? String(form.get(name)).trim() : "";
  const branch = str("branch");
  const cnpj = str("cnpj").replace(/\D/g, "");
  const invoice = normalizeFaturaNumber(str("invoiceNumber"));
  const issueDate = str("issueDate");
  const dueDate = str("dueDate");
  const amountText = str("amountCents");
  const amountCents = Number(amountText);
  const observation = str("observation");
  const rawNumbers = str("numbers");
  const numbersValue = rawNumbers ? (() => { try { return JSON.parse(rawNumbers) as unknown; } catch { return null; } })() : [];
  const numbers = rawNumbers ? parseFaturaOrderNumbers(numbersValue) : [];
  const file = form.get("file");
  if (!fiscalBookBranches.some((code) => code === branch) || !isValidFaturaCnpj(cnpj) || !invoice ||
    !validIsoDay(issueDate) || issueDate < XML_FLOW_START || !validIsoDay(dueDate) || dueDate < issueDate ||
    !/^[1-9]\d{0,11}$/.test(amountText) || !Number.isSafeInteger(amountCents) ||
    observation.length > 1000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(observation) ||
    numbers === null || !(file instanceof File)) {
    return Response.json({ error: "Confira filial, CNPJ, número, valor, datas, observação, pedidos e anexo." }, { status: 400 });
  }
  if (numbers.length && !actor.owner && actor.portalAccess.xmlFlowRole === "fiscal")
    return Response.json({ error: "O fiscal não vincula pedidos; a fatura será inserida em Aguardando pedido." }, { status: 403 });
  if (!canSeeFlowInvoice(actor, { branch, supplierCnpj: cnpj, accessKey: "" }, await protectedSuppliers()))
    return Response.json({ error: "Fornecedor ou filial não disponível." }, { status: 404 });
  if (!file.size || file.size > MAX_ATTACHMENT) return Response.json({ error: "O anexo deve ter até 10 MB." }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = mimeFor(bytes);
  if (!mime || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type))
    return Response.json({ error: "Anexe um PDF, JPG, PNG ou WebP válido." }, { status: 400 });
  const fileName = (file.name || "fatura").replace(/[\\/\u0000-\u001f\u007f]/g, "").slice(0, 120) || "fatura";
  try {
    const supplier = await lookupFaturaSupplier(branch, cnpj);
    if (!supplier) return Response.json({ error: "Fornecedor não encontrado nesta filial no Protheus." }, { status: 404 });
    const duplicate = await env.DB.prepare("SELECT id FROM manual_faturas WHERE branch = ? AND supplier_cnpj = ? AND normalized_number = ? AND issue_date = ?")
      .bind(branch, cnpj, invoice.normalized, issueDate).first();
    if (duplicate) return Response.json({ error: "Esta fatura já foi inserida." }, { status: 409 });
    const orders = numbers.length ? await validatedFaturaOrders(branch, cnpj, amountCents, numbers) : [];
    const id = `fat_${crypto.randomUUID().replaceAll("-", "")}`;
    const attachmentKey = `manual-faturas/${branch}/${id}`;
    await env.BUCKET.put(attachmentKey, bytes, { httpMetadata: { contentType: mime } });
    try {
      const statements = [env.DB.prepare(`INSERT INTO manual_faturas
        (id, branch, supplier_cnpj, supplier_name, invoice_number, normalized_number, issue_date, due_date,
        amount_cents, observation, attachment_key, attachment_name, attachment_type, attachment_size, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, branch, cnpj, supplier.name, invoice.display,
        invoice.normalized, issueDate, dueDate, amountCents, observation, attachmentKey, fileName, mime, file.size,
        new Date().toISOString(), actor.username)];
      if (orders.length) {
        const link = makePurchaseLink(orders, actor.username);
        if (observation) link.observation = observation;
        statements.push(env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?)").bind(`xml_purchase:${id}`, JSON.stringify(link)));
      }
      await env.DB.batch(statements);
    } catch (error) {
      await env.BUCKET.delete(attachmentKey).catch(() => undefined);
      throw error;
    }
    const row = await readManualFatura(id, actor);
    return Response.json({ fatura: row ? manualFaturaRecord(row) : { id } }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao inserir fatura:", error instanceof Error ? error.message : error);
    const message = error instanceof Error ? error.message : "Não foi possível inserir a fatura.";
    const status = /UNIQUE constraint failed/i.test(message) ? 409 : /Saldo insuficiente|não corresponde|não está disponível|Não foi possível confirmar/i.test(message) ? 409 : 502;
    return Response.json({ error: status === 502 ? "Não foi possível confirmar o fornecedor ou os pedidos no Protheus. Tente novamente." : message }, { status });
  }
}

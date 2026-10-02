import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, findNfeKeys, getAgendaAttachment, getAgendaData, getSpedResult } from "@/lib/data-store";
import { branchStateRegistrations, branchStates, currentAgendaAttachment } from "@/lib/fiscal-agenda";
import { fillSpedKeys, finishSpedCorrection, missingSpedKeyIds, removeUnkeyedCanceledNfes } from "@/lib/fill-sped-keys";
import { parseSped } from "@/lib/parse-sped";
import { e116Due, readSpedGuide } from "@/lib/sped-guide";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Arquivos indisponíveis." }, { status: 503 });
  try {
    const body = await request.json() as { month?: string; filial?: string };
    const month = body.month ?? "";
    const filial = body.filial ?? "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !branches[filial]) return Response.json({ error: "Mês ou filial inválidos." }, { status: 400 });
    const stored = await getSpedResult(month, filial);
    if (!stored) return Response.json({ error: "Envie o SPED desta filial na Apuração Fiscal." }, { status: 409 });
    if (!stored.objectKey) return Response.json({ error: "Este SPED foi enviado antes do armazenamento do TXT. Reenvie-o uma vez na Apuração Fiscal para habilitar a correção." }, { status: 409 });
    const object = await env.BUCKET.get(stored.objectKey);
    if (!object) return Response.json({ error: "O TXT original não foi encontrado. Reenvie o SPED na Apuração Fiscal." }, { status: 404 });
    const bytes = new Uint8Array(await object.arrayBuffer());
    const parsed = parseSped(bytes.buffer as ArrayBuffer);
    if (parsed.month !== month || parsed.cnpj !== stored.cnpj || parsed.payable !== stored.payable || parsed.credit !== stored.credit) {
      return Response.json({ error: "O TXT original não corresponde ao resumo importado. Reenvie o SPED." }, { status: 409 });
    }
    let revenueCode: string | null = null;
    let guideDue: string | null = null;
    const state = branchStates[filial];
    if (parsed.payable > 0) {
      const [agenda, attachment] = await Promise.all([getAgendaData(), getAgendaAttachment(month, filial, "guide")]);
      const step = agenda.steps.find((item) => item.month === month && item.filial === filial);
      const currentGuide = currentAgendaAttachment(agenda.attachments, step, "guide");
      if (!attachment || !currentGuide || attachment.uploadedAt !== currentGuide.uploadedAt) {
        return Response.json({ error: "Confirme e anexe a guia desta filial na Agenda Fiscal antes de gerar o E116." }, { status: 409 });
      }
      const guideObject = await env.BUCKET.get(attachment.objectKey);
      if (!guideObject) return Response.json({ error: "A guia anexada não foi encontrada no armazenamento." }, { status: 404 });
      const guide = await readSpedGuide(new Uint8Array(await guideObject.arrayBuffer()), state, month, parsed.cnpj, branchStateRegistrations[filial] ?? "");
      if (guide.principal !== parsed.payable) {
        return Response.json({ error: "O valor principal da guia não confere com o ICMS a recolher no E110. Revise a guia e a apuração." }, { status: 409 });
      }
      revenueCode = guide.revenueCode;
      guideDue = guide.guideDue;
    }
    const cleaned = removeUnkeyedCanceledNfes(bytes);
    const keys = await findNfeKeys(missingSpedKeyIds(cleaned.output, filial));
    const filled = fillSpedKeys(cleaned.output, filial, keys);
    const due = parsed.payable > 0 ? e116Due(month, state) : null;
    const result = finishSpedCorrection(filled.output, month, revenueCode, due, parsed.payable);
    const originalName = stored.filename.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.txt$/i, "");
    return new Response(result.output.buffer as ArrayBuffer, { headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="SPED_CORRIGIDO_${originalName}.txt"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-sped-missing": String(filled.missing),
      "x-sped-filled": String(filled.filled),
      "x-sped-unmatched": String(filled.unmatched),
      "x-sped-canceled-removed": String(cleaned.removed),
      "x-sped-removed-lines": String(cleaned.removedLines),
      "x-sped-e116": String(result.e116),
      "x-sped-e116-due": due ?? "",
      "x-sped-guide-due": guideDue ?? "",
    } });
  } catch (error) {
    if (error instanceof Error && /^(Registro |A data |CNPJ |Valor |O SPED |O período |O valor |O registro |Não consegui |A inscrição |O CNPJ |Para criar |Estado |Código |Nome |Há débito |As alterações )/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Falha ao corrigir SPED:", error);
    return Response.json({ error: "Não foi possível corrigir o SPED. Verifique o TXT e a guia anexada." }, { status: 500 });
  }
}

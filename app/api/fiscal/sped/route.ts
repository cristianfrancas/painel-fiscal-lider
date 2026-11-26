import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, getFiscalData, getSpedResult, saveSpedResult } from "@/lib/data-store";
import { parseSped } from "@/lib/parse-sped";

export const dynamic = "force-dynamic";

const maxBytes = 30 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) {
    return Response.json({ error: "Envie o arquivo TXT do SPED." }, { status: 415 });
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes + 64 * 1024) return Response.json({ error: "O arquivo SPED excede 30 MB." }, { status: 413 });
  try {
    const body = await request.formData();
    const file = body.get("file");
    const filial = typeof body.get("filial") === "string" ? String(body.get("filial")) : "";
    const selectedMonth = typeof body.get("month") === "string" ? String(body.get("month")) : "";
    if (!(file instanceof File)) {
      return Response.json({ error: "Selecione um arquivo SPED." }, { status: 400 });
    }
    if (!file.size || file.size > maxBytes) return Response.json({ error: "O TXT deve ter até 30 MB." }, { status: 413 });
    if (!branches[filial] || !/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
      return Response.json({ error: "Mês ou filial inválidos." }, { status: 400 });
    }
    const fiscal = await getFiscalData();
    if (!fiscal.storageAvailable || !env.BUCKET) return Response.json({ error: "Base de dados ou arquivos indisponíveis." }, { status: 503 });
    if (!fiscal.periods.some((item) => item.month === selectedMonth)) {
      return Response.json({ error: "Importe primeiro a SFT deste mês." }, { status: 400 });
    }
    const bytes = await file.arrayBuffer();
    const parsed = parseSped(bytes);
    if (parsed.month !== selectedMonth) {
      return Response.json({ error: `O arquivo pertence a ${parsed.month}, mas o mês selecionado é ${selectedMonth}.` }, { status: 400 });
    }
    if (parsed.cnpj.slice(10, 12) !== filial.slice(2)) {
      return Response.json({ error: "O CNPJ do SPED não corresponde à filial selecionada." }, { status: 400 });
    }
    const previous = await getSpedResult(selectedMonth, filial);
    const objectKey = `sped/${selectedMonth}/${filial}/${crypto.randomUUID()}`;
    await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: "text/plain" } });
    let result;
    try {
      result = await saveSpedResult({
        month: selectedMonth,
        filial,
        payable: parsed.payable,
        credit: parsed.credit,
        cnpj: parsed.cnpj,
        filename: file.name.slice(0, 180),
        objectKey,
      }, user.email, !previous || previous.payable !== parsed.payable || previous.credit !== parsed.credit || previous.cnpj !== parsed.cnpj);
    } catch (error) {
      await env.BUCKET.delete(objectKey).catch(() => undefined);
      throw error;
    }
    if (previous?.objectKey) await env.BUCKET.delete(previous.objectKey).catch((error) => console.error("Falha ao remover SPED substituído:", error));
    return Response.json({ ok: true, result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && /^(Registro |A data |CNPJ |Valor |O SPED |O período )/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Falha ao importar SPED:", error);
    return Response.json({ error: "Não foi possível processar o arquivo SPED." }, { status: 500 });
  }
}

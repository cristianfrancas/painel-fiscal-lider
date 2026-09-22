import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, findNfeKeys } from "@/lib/data-store";
import { fillSpedKeys, missingSpedKeyIds } from "@/lib/fill-sped-keys";
import { parseSped } from "@/lib/parse-sped";

export const dynamic = "force-dynamic";
const maxBytes = 30 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie o arquivo SPED." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes + 64 * 1024) return Response.json({ error: "O SPED excede 30 MB." }, { status: 413 });
  try {
    const form = await request.formData();
    const file = form.get("file");
    const filial = String(form.get("filial") ?? "");
    if (!(file instanceof File) || !file.size || !branches[filial]) return Response.json({ error: "Selecione o arquivo SPED e a filial." }, { status: 400 });
    if (file.size > maxBytes) return Response.json({ error: "O SPED excede 30 MB." }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const header = parseSped(bytes.buffer as ArrayBuffer);
    if (header.cnpj.slice(10, 12) !== filial.slice(2)) return Response.json({ error: "O CNPJ do SPED não corresponde à filial selecionada." }, { status: 400 });
    const keys = await findNfeKeys(missingSpedKeyIds(bytes, filial));
    const result = fillSpedKeys(bytes, filial, keys);
    const filename = `SPED_CHAVES_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.txt$/i, "")}.txt`;
    return new Response(result.output.buffer as ArrayBuffer, { headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
      "x-sped-scanned": String(result.scanned),
      "x-sped-missing": String(result.missing),
      "x-sped-filled": String(result.filled),
      "x-sped-unmatched": String(result.unmatched),
    } });
  } catch (error) {
    if (error instanceof Error && /^(Registro |A data |CNPJ |Valor |O SPED |O período )/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Falha ao preencher chaves do SPED:", error);
    return Response.json({ error: "Não foi possível analisar o SPED." }, { status: 500 });
  }
}

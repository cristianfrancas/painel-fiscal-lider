import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, saveNfeKeys } from "@/lib/data-store";
import { NfeKeyError, parseNfeKeyCsv } from "@/lib/nfe-keys";

export const dynamic = "force-dynamic";
const maxBytes = 30 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie o CSV de chaves." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes + 64 * 1024) return Response.json({ error: "O CSV excede 30 MB." }, { status: 413 });
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !file.size) return Response.json({ error: "Selecione o CSV de chaves." }, { status: 400 });
    if (file.size > maxBytes) return Response.json({ error: "O CSV excede 30 MB." }, { status: 413 });
    const rows = parseNfeKeyCsv(await file.arrayBuffer(), branches);
    await saveNfeKeys(rows, file.name.slice(0, 180));
    return Response.json({ ok: true, imported: rows.length }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof NfeKeyError) return Response.json({ error: error.message }, { status: 400 });
    console.error("Falha ao importar chaves de NF-e:", error);
    return Response.json({ error: "Não foi possível salvar as chaves." }, { status: 500 });
  }
}

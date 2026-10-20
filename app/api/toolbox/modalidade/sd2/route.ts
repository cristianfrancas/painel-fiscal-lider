import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { saveSd2Orders } from "@/lib/data-store";
import { parseSd2Csv, Sd2CsvError } from "@/lib/sd2-orders";

export const dynamic = "force-dynamic";
const maxBytes = 40 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie o arquivo SD2.csv." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes + 64 * 1024) return Response.json({ error: "A SD2 excede 40 MB." }, { status: 413 });
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !file.size) return Response.json({ error: "Selecione o arquivo SD2.csv." }, { status: 400 });
    if (file.size > maxBytes) return Response.json({ error: "A SD2 excede 40 MB." }, { status: 413 });
    const parsed = parseSd2Csv(await file.arrayBuffer());
    const saved = await saveSd2Orders(parsed.records, {
      filename: file.name.slice(0, 180),
      sourceRows: parsed.sourceRows,
      documents: parsed.documents,
    });
    return Response.json({ ok: true, ...saved, skippedRows: parsed.skippedRows }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Sd2CsvError) return Response.json({ error: error.message }, { status: 400 });
    console.error("Falha ao importar a SD2:", error);
    return Response.json({ error: "Não foi possível salvar a base de pedidos da SD2." }, { status: 500 });
  }
}

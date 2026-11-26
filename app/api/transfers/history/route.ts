import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { saveTransferHistory } from "@/lib/transfer-store";

export const dynamic = "force-dynamic";
const maxBytes = 25 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode enviar a SFT histórica." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes + 65_536) return Response.json({ error: "Dados de transferência excedem 25 MB." }, { status: 413 });
  try {
    const body = await request.formData();
    const file = body.get("file"), filename = body.get("filename"), count = Number(body.get("sourceRows"));
    const reprocess = body.get("reprocess") === "true";
    if (!(file instanceof File) || !file.name.endsWith(".csv") || file.size < 1 || file.size > maxBytes ||
      typeof filename !== "string" || !filename.toLowerCase().endsWith(".csv") || !Number.isSafeInteger(count) || count < 1) {
      return Response.json({ error: "Arquivo histórico inválido." }, { status: 400 });
    }
    const info = await saveTransferHistory(await file.text(), filename, count, reprocess);
    return Response.json({ ok: true, ...info });
  } catch (error) {
    if (error instanceof Error && /^(A |O |CSV |Cabeçalho|Número |Filial |NF |Data |Vlr |Identificação)/.test(error.message)) {
      return Response.json({ error: error.message }, { status: error.message.includes("já foi importada") ? 409 : 400 });
    }
    console.error("Falha ao importar histórico de transferências:", error);
    return Response.json({ error: "Falha ao gravar a SFT histórica. Os demais painéis não foram alterados." }, { status: 500 });
  }
}

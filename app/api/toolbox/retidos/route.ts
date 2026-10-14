import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches } from "@/lib/data-store";
import { parseSd1, Sd1Error } from "@/lib/retidos-sd1";
import { completeRetidoIss, finalizeRetidos, markInssDctf, RetidosStoreError, saveRetidoCompany, saveSd1Import, setRetidoIssIgnored } from "@/lib/retidos-store";

export const dynamic = "force-dynamic";

const maxBytes = 30 * 1024 * 1024;
const noStore = { "cache-control": "no-store" };

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode enviar o SD1." }, { status: 403 });
  if (!sameOrigin(request)) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie um CSV do SD1." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes + 64 * 1024) return Response.json({ error: "O SD1 excede 30 MB." }, { status: 413 });
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".csv") || !file.size) {
      return Response.json({ error: "Selecione o arquivo SD1 em CSV." }, { status: 400 });
    }
    if (file.size > maxBytes) return Response.json({ error: "O SD1 excede 30 MB." }, { status: 413 });
    const parsed = parseSd1(await file.arrayBuffer(), branches);
    await saveSd1Import(parsed, file.name.slice(0, 180), user.email);
    return Response.json({ ok: true, month: parsed.month, sourceRows: parsed.sourceRows, invoiceCount: parsed.invoiceCount, inssRows: parsed.inssRows }, { headers: noStore });
  } catch (error) {
    if (error instanceof Sd1Error) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof RetidosStoreError) return Response.json({ error: error.message }, { status: 409 });
    console.error("Falha ao importar o SD1:", error);
    return Response.json({ error: "Não foi possível importar o SD1. Tente novamente." }, { status: 500 });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode finalizar e editar o resumo." }, { status: 403 });
  if (!sameOrigin(request)) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Envie os dados em JSON." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > 8_000) return Response.json({ error: "Dados excedem o limite." }, { status: 413 });
  try {
    const body = await request.json() as { action?: string; month?: string; invoiceKey?: string; companyName?: string; city?: string };
    if (!body.month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month)) return Response.json({ error: "Mês inválido." }, { status: 400 });
    if (body.action === "finalize") {
      await finalizeRetidos(body.month, user.email);
    } else if (body.action === "company") {
      if (typeof body.invoiceKey !== "string" || !body.invoiceKey.startsWith(`${body.month}|`) || body.invoiceKey.length > 300 || typeof body.companyName !== "string") {
        return Response.json({ error: "Nota fiscal ou empresa inválida." }, { status: 400 });
      }
      const companyName = body.companyName.trim().replace(/\s+/g, " ");
      if (companyName.length > 180) return Response.json({ error: "O nome da empresa deve ter até 180 caracteres." }, { status: 400 });
      await saveRetidoCompany(body.month, body.invoiceKey, companyName);
    } else if (body.action === "inss_dctf") {
      await markInssDctf(body.month, user.email);
    } else if (body.action === "iss_complete") {
      if (typeof body.invoiceKey !== "string" || !body.invoiceKey.startsWith(`${body.month}|`) || body.invoiceKey.length > 300 || typeof body.city !== "string") {
        return Response.json({ error: "Nota fiscal ou cidade inválida." }, { status: 400 });
      }
      const city = body.city.trim().replace(/\s+/g, " ");
      if (city.length < 2 || city.length > 100) return Response.json({ error: "Informe a cidade do ISS (2 a 100 caracteres)." }, { status: 400 });
      await completeRetidoIss(body.month, body.invoiceKey, city);
    } else if (body.action === "iss_ignore" || body.action === "iss_restore") {
      if (typeof body.invoiceKey !== "string" || !body.invoiceKey.startsWith(`${body.month}|`) || body.invoiceKey.length > 300) {
        return Response.json({ error: "Nota fiscal inválida." }, { status: 400 });
      }
      await setRetidoIssIgnored(body.month, body.invoiceKey, body.action === "iss_ignore", user.email);
    } else return Response.json({ error: "Ação inválida." }, { status: 400 });
    return Response.json({ ok: true }, { headers: noStore });
  } catch (error) {
    if (error instanceof RetidosStoreError) return Response.json({ error: error.message }, { status: 409 });
    console.error("Falha ao atualizar Retidos Federais:", error);
    return Response.json({ error: "Não foi possível atualizar a apuração." }, { status: 500 });
  }
}

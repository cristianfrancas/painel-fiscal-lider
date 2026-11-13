import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fetchFiscalBookPage, fiscalBookBranches } from "@/lib/fiscal-book-api";

export const dynamic = "force-dynamic";
const restBaseUrl = env.SFT_API_BASE_URL?.trim() || "http://200.187.72.81.sslip.io:2999/rest/06";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Somente o administrador pode consultar a API da SFT." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const branch = typeof body.branch === "string" ? body.branch : "";
    const month = typeof body.month === "string" ? body.month : "";
    const page = Number(body.page);
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const testLondrina = branch === "0112" && body.testOnly === true;
    if (!(fiscalBookBranches.some((code) => code === branch) || testLondrina) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
      || !Number.isSafeInteger(page) || page < 1 || page > 20_000
      || !username || username.length > 128 || !password || password.length > 256) {
      return Response.json({ error: "Confira a filial, o mês, a página e as credenciais." }, { status: 400 });
    }
    const [year, monthNumber] = month.split("-").map(Number);
    const today = new Date();
    const currentMonth = today.toISOString().slice(0, 7);
    if (month > currentMonth) return Response.json({ error: "Escolha o mês atual ou um mês anterior." }, { status: 400 });
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const toDay = month === currentMonth ? today.getUTCDate() : lastDay;
    const result = await fetchFiscalBookPage(restBaseUrl, branch, {
      dateFrom: `${year}${String(monthNumber).padStart(2, "0")}01`,
      dateTo: `${year}${String(monthNumber).padStart(2, "0")}${String(toDay).padStart(2, "0")}`,
    }, page, { username, password });
    const compactMonth = month.replace("-", "");
    if (result.data.some((row) => String(row.entryDate ?? "").replace(/\D/g, "").slice(0, 6) !== compactMonth)) {
      return Response.json({ error: `A API retornou uma data de entrada fora de ${month} para a filial ${branch}. Nenhum dado foi alterado.` }, { status: 502 });
    }
    if (testLondrina) return Response.json({ available: true, branch, totalItems: result.meta.totalItems, totalPages: result.meta.totalPages }, { headers: { "Cache-Control": "no-store" } });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && /^(API da SFT:|Resposta da API|A hospedagem bloqueou)/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ error: "Não foi possível consultar a API da SFT. Nenhum dado do site foi alterado." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

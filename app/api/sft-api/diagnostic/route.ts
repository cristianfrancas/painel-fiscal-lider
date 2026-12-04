import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fetchFiscalBookPage, fiscalBookBranches, fiscalBookUrl } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export const dynamic = "force-dynamic";

// Diagnóstico de formato: não retorna movimentos, credenciais ou a resposta bruta.
export async function GET(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  try {
    const branch = new URL(request.url).searchParams.get("branch") ?? "0101";
    if (!fiscalBookBranches.some((code) => code === branch)) {
      return Response.json({ error: "Filial inválida." }, { status: 400 });
    }
    const credentials = await getStoredSftCredentials();
    const base = env.SFT_API_BASE_URL?.trim();
    if (!credentials || !base) throw new Error("Acesso guardado ou conexão da SFT indisponível.");
    const today = todayInBrazil().replace(/-/g, "");
    const period = { dateFrom: `${today.slice(0, 6)}01`, dateTo: today };
    const url = fiscalBookUrl(base, branch, period, 1);
    const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
    const auth = btoa(String.fromCharCode(...bytes));
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Basic ${auth}` },
      redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(30_000) });
    const body = await response.json() as Record<string, unknown>;
    const meta = body?.meta && typeof body.meta === "object" ? body.meta as Record<string, unknown> : null;
    const data = Array.isArray(body?.data) ? body.data : null;
    const first = data?.[0] && typeof data[0] === "object" ? data[0] as Record<string, unknown> : null;
    let validation: string = "HTTP indisponível";
    if (response.ok) {
      try {
        await fetchFiscalBookPage(base, branch, period, 1, credentials, async () => Response.json(body));
        validation = "ok";
      } catch (error) {
        validation = error instanceof Error ? error.message : "Formato inválido.";
      }
    }
    return Response.json({ branch, httpStatus: response.status, validation, topLevelKeys: Object.keys(body ?? {}),
      meta: meta && { apiVersion: meta.apiVersion, branch: meta.branch, page: meta.page,
        pageSize: meta.pageSize, totalItems: meta.totalItems, totalPages: meta.totalPages,
        keys: Object.keys(meta) }, dataLength: data?.length ?? null,
      firstRowKeys: first ? Object.keys(first) : [], firstRowBranch: first?.branch ?? null },
    { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Diagnóstico indisponível." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

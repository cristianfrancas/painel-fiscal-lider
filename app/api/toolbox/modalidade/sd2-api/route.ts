import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getModalityData } from "@/lib/data-store";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { syncModalityOrders } from "@/lib/modality-order-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const month = body.month;
    const branch = body.branch;
    if (typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
      typeof branch !== "string" || !fiscalBookBranches.some((code) => code === branch)) {
      return Response.json({ error: "Mês ou filial inválidos." }, { status: 400 });
    }
    const data = await getModalityData();
    if (!data.storageAvailable || !data.periods.some((period) => period.month === month)) {
      return Response.json({ error: "Importe a SFT do mês antes de consultar os pedidos." }, { status: 400 });
    }
    const credentials = await getStoredSftCredentials();
    if (!credentials) return Response.json({ error: "Guarde seu acesso do Protheus em Administração." }, { status: 400 });
    const base = env.SFT_API_BASE_URL?.trim();
    if (!base) return Response.json({ error: "API do Protheus não configurada." }, { status: 503 });
    const candidates = data.alerts.filter((alert) => alert.month === month && alert.filial === branch)
      .map((alert) => ({ filial: branch, serie: "R", documento: alert.documento, dataEmissao: alert.dataEmissao }));
    const result = await syncModalityOrders(month, branch, candidates, base, credentials);
    return Response.json({ ok: true, documents: candidates.length,
      linked: Object.values(result.ordersByDocument).filter((orders) => orders.length).length,
      failures: result.failures }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Falha ao atualizar os pedidos dos erros de modalidade:", error);
    return Response.json({ error: "Não foi possível consultar os pedidos na API do Protheus." }, { status: 502 });
  }
}

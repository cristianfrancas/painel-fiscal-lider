import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { findNfeKeys, saveNfeKeys } from "@/lib/data-store";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { listSf2KeysPage } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const branch = body.branch;
    const month = body.month;
    const page = body.page;
    if (typeof branch !== "string" || !fiscalBookBranches.some((code) => code === branch) ||
      typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
      typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 20000) {
      return Response.json({ error: "Confira filial, mês e página." }, { status: 400 });
    }
    const credentials = await getStoredSftCredentials();
    if (!credentials) return Response.json({ error: "Guarde o acesso do Protheus em Administração." }, { status: 400 });
    const base = env.SFT_API_BASE_URL?.trim();
    if (!base) return Response.json({ error: "API do Protheus não configurada." }, { status: 503 });
    const result = await listSf2KeysPage(base, branch, month, page, credentials);
    const existing = await findNfeKeys(result.records.map((row) => row.key));
    const conflicts = result.records.filter((row) => existing.has(row.key) && existing.get(row.key) !== row.chave).length;
    const safe = result.records.filter((row) => !existing.has(row.key) || existing.get(row.key) === row.chave);
    if (safe.length) await saveNfeKeys(safe, `SF2-API-${branch}-${month}`);
    return Response.json({ ok: true, imported: safe.length, skipped: result.skipped, conflicts, totalPages: result.totalPages, totalItems: result.totalItems },
      { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error && /^(API SF2:|Metadados da SF2|A SF2 retornou)/.test(error.message) ? error.message : "Não foi possível importar as chaves pela SF2." },
      { status: 502, headers: { "cache-control": "no-store" } });
  }
}

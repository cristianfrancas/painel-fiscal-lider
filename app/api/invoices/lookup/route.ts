import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { findInvoice } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const kind = body.kind;
    const branch = body.branch;
    const invoice = body.invoice;
    const series = body.series;
    if ((kind !== "sf1" && kind !== "sf2") || typeof branch !== "string" || !fiscalBookBranches.some((code) => code === branch) ||
      typeof invoice !== "string" || !/^\d{1,12}$/.test(invoice) || typeof series !== "string" || !/^[A-Za-z0-9]{1,5}$/.test(series)) {
      return Response.json({ error: "Confira filial, NF e série." }, { status: 400 });
    }
    const credentials = await getStoredSftCredentials();
    if (!credentials) return Response.json({ error: "Guarde o acesso do Protheus em Administração." }, { status: 400 });
    const base = env.SFT_API_BASE_URL?.trim();
    if (!base) return Response.json({ error: "API do Protheus não configurada." }, { status: 503 });
    const data = await findInvoice(base, kind, branch, invoice, series, credentials);
    return Response.json({ ok: true, data }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error && /^(API SF[12]:|Resposta SF[12])/.test(error.message) ? error.message : "Não foi possível consultar a nota no Protheus." },
      { status: 502, headers: { "cache-control": "no-store" } });
  }
}

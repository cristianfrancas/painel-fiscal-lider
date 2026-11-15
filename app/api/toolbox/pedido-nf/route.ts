import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { findInvoiceOrders, findOrderInvoicesPage } from "@/lib/invoice-api";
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
    const number = body.number;
    const mode = body.mode;
    if (typeof branch !== "string" || !fiscalBookBranches.some((code) => code === branch) ||
      typeof number !== "string" || !/^\d{1,12}$/.test(number) || (mode !== "invoice" && mode !== "order")) {
      return Response.json({ error: "Informe filial e número válidos." }, { status: 400 });
    }
    const credentials = await getStoredSftCredentials();
    if (!credentials) return Response.json({ error: "Guarde primeiro seu acesso do Protheus em Administração." }, { status: 400 });
    const base = env.SFT_API_BASE_URL?.trim();
    if (!base) return Response.json({ error: "API do Protheus não configurada." }, { status: 503 });
    if (mode === "invoice") {
      const notes = await findInvoiceOrders(base, branch, number, credentials);
      return Response.json({ ok: true, notes }, { headers: { "cache-control": "no-store" } });
    }
    const year = body.year;
    const half = body.half;
    const page = body.page;
    const currentYear = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date()));
    if (typeof year !== "number" || !Number.isSafeInteger(year) || year < 2020 || year > currentYear ||
      (half !== 1 && half !== 2) || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 100) {
      return Response.json({ error: "Confira o ano e a página da consulta." }, { status: 400 });
    }
    const result = await findOrderInvoicesPage(base, branch, number, year, half, page, credentials);
    return Response.json({ ok: true, ...result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error && /^(API SF2:|Resposta SF2)/.test(error.message) ? error.message : "Não foi possível consultar a SF2 do Protheus.";
    return Response.json({ error: message }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}

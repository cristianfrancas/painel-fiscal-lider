import { env } from "cloudflare:workers";
import { getOrderInvoiceActor } from "@/lib/fiscal-access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { findInvoiceOrders, findOrderInvoicesPage } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const actor = await getOrderInvoiceActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const branch = body.branch;
    const number = body.number;
    const mode = body.mode;
    if (typeof branch !== "string" || !fiscalBookBranches.some((code) => code === branch) || !branchAllowed(actor.portalAccess, branch) ||
      typeof number !== "string" || !/^\d{1,12}$/.test(number) || (mode !== "invoice" && mode !== "order")) {
      return Response.json({ error: "Informe filial e número válidos." }, { status: 400 });
    }
    const credentials = await getStoredSftCredentials();
    if (!credentials) return Response.json({ error: "Guarde primeiro seu acesso do Protheus em Administração." }, { status: 400 });
    const base = env.SFT_API_BASE_URL?.trim();
    if (!base) return Response.json({ error: "API do Protheus não configurada." }, { status: 503 });
    const currentYear = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date()));
    if (mode === "invoice") {
      const notes = (await findInvoiceOrders(base, branch, number, credentials))
        .filter((note) => typeof note.issueDate === "string" && note.issueDate.slice(0, 4) === String(currentYear));
      return Response.json({ ok: true, notes }, { headers: { "cache-control": "no-store" } });
    }
    const half = body.half;
    const page = body.page;
    if ((half !== 1 && half !== 2) || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 100) {
      return Response.json({ error: "Confira a página da consulta." }, { status: 400 });
    }
    const result = await findOrderInvoicesPage(base, branch, number, currentYear, half, page, credentials);
    return Response.json({ ok: true, ...result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error && /^(API SF2:|Resposta SF2)/.test(error.message) ? error.message : "Não foi possível consultar a SF2 do Protheus.";
    return Response.json({ error: message }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}

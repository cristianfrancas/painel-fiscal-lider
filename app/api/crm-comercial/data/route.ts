import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fetchCommercialPage, type CommercialKind } from "@/lib/commercial-api";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const url = new URL(request.url);
  const branch = url.searchParams.get("branch") ?? "";
  const kind = url.searchParams.get("kind") ?? "";
  const page = Number(url.searchParams.get("page") ?? "1");
  const status = url.searchParams.get("status") ?? "";
  const customer = url.searchParams.get("customer") ?? "";
  const store = url.searchParams.get("store") ?? "";
  if (!fiscalBookBranches.some((item) => item === branch) || !["customers", "orders", "sales", "summary"].includes(kind) ||
    !Number.isSafeInteger(page) || page < 1 || page > 1000) return Response.json({ error: "Consulta inválida." }, { status: 400 });
  try {
    const result = await fetchCommercialPage(branch, kind as CommercialKind, page, { status, customer, store });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar o Protheus." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

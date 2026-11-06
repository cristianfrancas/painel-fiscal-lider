import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, getFiscalData, saveFiscalBalance } from "@/lib/data-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const body = await request.json() as { month?: unknown; filial?: unknown; amount?: unknown };
    if (typeof body.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month) ||
        typeof body.filial !== "string" || !branches[body.filial] ||
        typeof body.amount !== "string" || !/^-?\d{1,12}(?:,\d{1,2})?$/.test(body.amount.trim())) {
      return Response.json({ error: "Informe mês, filial e saldo anterior válido." }, { status: 400 });
    }
    const fiscal = await getFiscalData();
    if (!fiscal.storageAvailable) return Response.json({ error: "Base de dados indisponível." }, { status: 503 });
    if (!fiscal.periods.some((item) => item.month === body.month)) {
      return Response.json({ error: "Importe primeiro a SFT desse mês." }, { status: 400 });
    }
    if (fiscal.balances.some((item) => item.month === body.month && item.filial === body.filial && item.source === "automatic")) {
      return Response.json({ error: "O saldo anterior deste mês vem automaticamente do resultado do mês anterior." }, { status: 409 });
    }
    const amount = Math.round(Number(body.amount.replace(",", ".")) * 100);
    if (!Number.isSafeInteger(amount)) return Response.json({ error: "Saldo fora do limite." }, { status: 400 });
    await saveFiscalBalance(body.month, body.filial, amount, user.email);
    return Response.json({ ok: true, amount });
  } catch (error) {
    console.error("Falha ao salvar saldo anterior:", error);
    return Response.json({ error: "Não foi possível salvar o saldo anterior." }, { status: 500 });
  }
}

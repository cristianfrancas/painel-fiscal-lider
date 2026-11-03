import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { finalizeParcelamentoMonth, getParcelamentosData } from "@/lib/parcelamentos";
import { forecastParcelamentos, isClosedParcelamentoMonth, nextParcelamentoMonth, parcelamentoDocumentationComplete } from "@/lib/parcelamentos-model";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode finalizar o mês." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const input = await request.json() as { month?: unknown };
    const month = input.month;
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Response.json({ error: "Mês inválido." }, { status: 400 });
    const data = await getParcelamentosData();
    if (!data.storageAvailable) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
    if (isClosedParcelamentoMonth(month, data.closedMonths)) return Response.json({ error: "Este mês já foi finalizado." }, { status: 409 });
    const rows = data.rows.filter((row) => row.month === month);
    if (!rows.length) return Response.json({ error: "Não há parcelamentos neste mês." }, { status: 404 });
    const pending = rows.filter((row) => !parcelamentoDocumentationComplete(row, data.attachments, rows));
    if (pending.length) return Response.json({ error: `Ainda há ${pending.length} parcela${pending.length === 1 ? "" : "s"} sem guia ou lançamento financeiro completo.` }, { status: 409 });
    const nextMonth = nextParcelamentoMonth(month);
    const previousMonth = new Date(`${month}-01T12:00:00Z`);
    previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
    const previousRows = data.rows.filter((row) => row.month === previousMonth.toISOString().slice(0, 7));
    const existing = data.rows.filter((row) => row.month === nextMonth);
    const forecasts = forecastParcelamentos(rows, previousRows, nextMonth).filter((forecast) => !existing.some((row) => row.id === forecast.id || (row.agency === forecast.agency && row.branch === forecast.branch && row.reference === forecast.reference && row.installment === forecast.installment && row.principal === forecast.principal)));
    await finalizeParcelamentoMonth(month, nextMonth, forecasts, user.email);
    return Response.json({ ok: true, nextMonth, forecastCount: forecasts.length });
  } catch (error) {
    console.error("Falha ao finalizar mês de parcelamentos:", error);
    return Response.json({ error: "Não foi possível finalizar o mês. Atualize a página e tente novamente." }, { status: 500 });
  }
}

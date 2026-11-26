import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { confirmParcelamentoEstimate, getParcelamentoRow, getParcelamentosData, saveParcelamento } from "@/lib/parcelamentos";
import { GUIDE_URLS, isClosedParcelamentoMonth, type ParcelamentoRow } from "@/lib/parcelamentos-model";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode cadastrar parcelamentos." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const input = await request.json() as Partial<ParcelamentoRow>;
    const agency = typeof input.agency === "string" ? input.agency.trim().slice(0, 60) : "";
    const branch = typeof input.branch === "string" ? input.branch.trim().slice(0, 100) : "";
    const reference = typeof input.reference === "string" ? input.reference.trim().slice(0, 100) : "";
    const installment = typeof input.installment === "string" ? input.installment.trim() : "";
    const dueDate = typeof input.dueDate === "string" ? input.dueDate : "";
    const status = typeof input.status === "string" ? input.status.trim().slice(0, 60) : "";
    const guideUrl = typeof input.guideUrl === "string" ? input.guideUrl.trim().slice(0, 500) : "";
    const parts = /^([0-9]{1,3})\/([0-9]{1,3})$/.exec(installment);
    const amounts = [input.principal, input.interest, input.fine];
    const date = /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(dueDate) ? new Date(`${dueDate}T12:00:00Z`) : null;
    if (!agency || !branch || !reference || !parts || Number(parts[1]) < 1 || Number(parts[1]) > Number(parts[2]) || !date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate || !status || amounts.some((value) => !Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 1_000_000_000_00)) {
      return Response.json({ error: "Confira órgão, filial, referência, parcela, vencimento e valores." }, { status: 400 });
    }
    if (guideUrl) {
      try { if (new URL(guideUrl).protocol !== "https:") throw new Error(); }
      catch { return Response.json({ error: "O link da guia deve começar com https://." }, { status: 400 }); }
    }
    const row: ParcelamentoRow = {
      id: crypto.randomUUID(), month: dueDate.slice(0, 7), agency, branch, reference, installment,
      dueDate, principal: input.principal!, interest: input.interest!, fine: input.fine!, status,
      guideUrl: guideUrl || GUIDE_URLS[agency] || "", source: "cadastro",
    };
    const data = await getParcelamentosData();
    if (!data.storageAvailable) return Response.json({ error: "Parcelamentos indisponíveis." }, { status: 503 });
    if (isClosedParcelamentoMonth(row.month, data.closedMonths)) return Response.json({ error: "Este mês já foi finalizado. Cadastre parcelas de meses abertos." }, { status: 409 });
    await saveParcelamento(row, user.email);
    return Response.json({ ok: true, id: row.id });
  } catch (error) {
    console.error("Falha ao cadastrar parcelamento:", error);
    return Response.json({ error: "Não foi possível cadastrar o parcelamento." }, { status: 500 });
  }
}

export async function PUT(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode confirmar valores." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const input = await request.json() as { id?: unknown; dueDate?: unknown; principal?: unknown; interest?: unknown; fine?: unknown };
    if (typeof input.id !== "string" || !/^prev-\d{4}-(0[1-9]|1[0-2])-[a-zA-Z0-9-]{1,70}$/.test(input.id)) return Response.json({ error: "Estimativa inválida." }, { status: 400 });
    const row = await getParcelamentoRow(input.id);
    if (!row || !input.id.startsWith(`prev-${row.month}-`) || row.guideTotal != null) return Response.json({ error: "Estimativa não encontrada ou já possui guia." }, { status: 404 });
    const data = await getParcelamentosData();
    if (!data.storageAvailable) return Response.json({ error: "Parcelamentos indisponíveis." }, { status: 503 });
    if (isClosedParcelamentoMonth(row.month, data.closedMonths)) return Response.json({ error: "Este mês já foi finalizado." }, { status: 409 });
    const dueDate = input.dueDate;
    const date = typeof dueDate === "string" && dueDate.startsWith(`${row.month}-`) && /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(dueDate) ? new Date(`${dueDate}T12:00:00Z`) : null;
    const amounts = [input.principal, input.interest, input.fine];
    if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate || amounts.some((value) => !Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 1_000_000_000_00)) return Response.json({ error: "Confira vencimento e valores da parcela." }, { status: 400 });
    await confirmParcelamentoEstimate({ ...row, dueDate: dueDate as string, principal: input.principal as number, interest: input.interest as number, fine: input.fine as number, source: "ajustado" }, user.email);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Falha ao confirmar estimativa de parcelamento:", error);
    return Response.json({ error: "Não foi possível confirmar o valor. Tente novamente." }, { status: 500 });
  }
}

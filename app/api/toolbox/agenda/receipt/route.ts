import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, completeAgendaStep, getAgendaData, getFiscalData } from "@/lib/data-store";
import { agendaReadyForReceipt, agendaRows } from "@/lib/fiscal-agenda";
import { readSpedReceipt } from "@/lib/sped-receipt";

export const dynamic = "force-dynamic";

const maxBytes = 8_000_000;
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode validar o recibo." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Agenda indisponível." }, { status: 503 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie o recibo em PDF." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes + 64_000) return Response.json({ error: "O recibo deve ter até 8 MB." }, { status: 413 });
  try {
    const form = await request.formData();
    const month = form.get("month");
    const filial = form.get("filial");
    const file = form.get("file");
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof filial !== "string" || !branches[filial] || !(file instanceof File)) {
      return Response.json({ error: "Mês, filial ou arquivo inválido." }, { status: 400 });
    }
    if (!file.size || file.size > maxBytes) return Response.json({ error: "O recibo deve ter até 8 MB." }, { status: 413 });
    const [fiscal, agenda] = await Promise.all([getFiscalData(), getAgendaData()]);
    if (!fiscal.storageAvailable || !agenda.storageAvailable) return Response.json({ error: "Agenda indisponível." }, { status: 503 });
    const row = agendaRows(month, branches, fiscal.periods, fiscal.summaries, fiscal.balances, fiscal.spedResults, agenda.closures, agenda.steps)
      .find((item) => item.filial === filial);
    const step = agenda.steps.find((item) => item.month === month && item.filial === filial);
    const sped = fiscal.spedResults.find((item) => item.month === month && item.filial === filial);
    if (!row || !agendaReadyForReceipt(row, agenda.attachments, step) || !sped) {
      return Response.json({ error: "Conclua a apuração, confira o SPED e finalize a guia e o financeiro antes de validar o recibo." }, { status: 409 });
    }
    let receipt;
    try { receipt = await readSpedReceipt(new Uint8Array(await file.arrayBuffer()), month); }
    catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Não consegui ler o recibo." }, { status: 415 }); }
    if (receipt.cnpj !== sped.cnpj) return Response.json({ error: "O CNPJ do recibo não corresponde à filial do SPED." }, { status: 409 });
    if (receipt.payable !== sped.payable || receipt.credit !== sped.credit || receipt.credit - receipt.payable !== row.result) {
      return Response.json({ error: `Valores divergentes. Recibo: ICMS ${money(receipt.payable)} e saldo credor ${money(receipt.credit)}. Apuração: ICMS ${money(sped.payable)} e saldo credor ${money(sped.credit)}.` }, { status: 409 });
    }
    await completeAgendaStep(month, filial, "receipt");
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Falha ao validar recibo do SPED:", error);
    return Response.json({ error: "Não foi possível validar o recibo. Tente novamente." }, { status: 500 });
  }
}

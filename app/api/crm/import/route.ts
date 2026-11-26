import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { saveCrmMonth } from "@/lib/crm-store";
import type { CrmRow } from "@/lib/crm-analytics";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Somente o administrador pode atualizar o CRM." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  try {
    const body = await request.json() as { month?: unknown; rows?: unknown; filename?: unknown };
    const month = typeof body.month === "string" ? body.month : "";
    const filename = typeof body.filename === "string" ? body.filename.slice(0, 180) : "";
    if (!/^20\d{2}(0[1-9]|1[0-2])$/.test(month) || !/\.xlsx$/i.test(filename) || !Array.isArray(body.rows) || !body.rows.length || body.rows.length > 100_000) {
      return Response.json({ error: "Planilha ou mês inválido." }, { status: 400 });
    }
    const rows: CrmRow[] = [];
    for (const [index, value] of body.rows.entries()) {
      if (!Array.isArray(value) || value.length !== 10 || value.slice(0, 7).some((part) => typeof part !== "string" || part.length > 300) || value.slice(7).some((part) => typeof part !== "number" || !Number.isFinite(part))) {
        return Response.json({ error: `Linha ${index + 2} inválida.` }, { status: 400 });
      }
      if (!value[0] || !value[1] || !value[5] || !value[6] || Math.abs(value[7] + value[8] - value[9]) > .02) {
        return Response.json({ error: `Dados inconsistentes na linha ${index + 2}.` }, { status: 400 });
      }
      rows.push(value as CrmRow);
    }
    await saveCrmMonth(month, rows, filename, user.email);
    return Response.json({ ok: true, month, rows: rows.length, message: `Mês ${month.slice(4)}/${month.slice(0, 4)} substituído por ${rows.length.toLocaleString("pt-BR")} linhas. Nenhum registro do envio anterior desse mês foi somado; os demais meses foram preservados.` }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao atualizar o CRM:", error);
    return Response.json({ error: "Não foi possível salvar a planilha. Tente novamente." }, { status: 503 });
  }
}

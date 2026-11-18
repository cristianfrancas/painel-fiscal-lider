import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { commitStagedSft, lastSftSync, stageSftBranch } from "@/lib/sft-api-sync";
import { compareCrmApiMonth } from "@/lib/crm-api-compare";

export const dynamic = "force-dynamic";

const tools = [
  { name: "sft_sync_status", description: "Consulta quando a SFT foi atualizada automaticamente pela última vez.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "sft_sync_branch", description: "Consulta todas as páginas da API da SFT de uma filial e guarda temporariamente os movimentos do mês. Chame uma vez para cada filial 0101 a 0112 antes de concluir o mês.",
    inputSchema: { type: "object", properties: { month: { type: "string", pattern: "^20[0-9]{2}-(0[1-9]|1[0-2])$" }, branch: { type: "string", enum: ["0101", "0102", "0103", "0104", "0105", "0106", "0107", "0108", "0109", "0110", "0111", "0112"] } }, required: ["month", "branch"], additionalProperties: false } },
  { name: "sft_commit_month", description: "Atualiza Cancelamentos, Apuração Fiscal e Transferências com todas as filiais consultadas hoje para um mês. Só chame após sft_sync_branch retornar sucesso para as 12 filiais.",
    inputSchema: { type: "object", properties: { month: { type: "string", pattern: "^20[0-9]{2}-(0[1-9]|1[0-2])$" } }, required: ["month"], additionalProperties: false } },
  { name: "crm_compare_api_month", description: "Conferência somente leitura entre as vendas da API e o CRM de uma filial e mês. Não altera o CRM.",
    inputSchema: { type: "object", properties: { month: { type: "string", pattern: "^20[0-9]{2}(0[1-9]|1[0-2])$" }, through: { type: "string", pattern: "^20[0-9]{6}$" }, branch: { type: "string", enum: ["0102", "0103", "0104", "0105", "0107", "0108", "0110", "0111", "0112"] } }, required: ["month", "branch"], additionalProperties: false } },
];

function reply(id: unknown, result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  let message: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: Record<string, unknown> } };
  try { message = await request.json(); } catch { return Response.json({ error: "JSON inválido." }, { status: 400 }); }
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") return Response.json({ error: "Solicitação inválida." }, { status: 400 });
  if (message.method === "server/discover") return reply(message.id, { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
  if (message.method === "tools/list") return reply(message.id, { tools });
  if (message.method !== "tools/call") return Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Método desconhecido." } }, { status: 404 });
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32001, message: "Somente o administrador pode atualizar a SFT." } }, { status: 403 });
  const name = message.params?.name;
  const args = message.params?.arguments;
  try {
    let result: unknown;
    if (name === "sft_sync_status") result = await lastSftSync();
    else if (name === "sft_sync_branch" && typeof args?.month === "string" && typeof args.branch === "string") result = await stageSftBranch(args.month, args.branch);
    else if (name === "sft_commit_month" && typeof args?.month === "string") result = await commitStagedSft(args.month);
    else if (name === "crm_compare_api_month" && typeof args?.month === "string" && typeof args.branch === "string") result = await compareCrmApiMonth(args.branch, args.month,
      { through: typeof args.through === "string" ? args.through : undefined });
    else throw new Error("Ferramenta ou parâmetros inválidos.");
    return reply(message.id, { content: [{ type: "text", text: JSON.stringify(result) }] });
  } catch (error) {
    return reply(message.id, { content: [{ type: "text", text: error instanceof Error ? error.message : "Falha na atualização da SFT." }], isError: true });
  }
}

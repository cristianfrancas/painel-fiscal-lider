import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { saveTransferBranch, saveTransferCfops } from "@/lib/transfer-store";
import type { TransferBranch, TransferCfops } from "@/lib/transfers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode alterar a configuração." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const body = await request.json() as { action?: string; cfops?: TransferCfops; branch?: TransferBranch };
    if (body.action === "cfops" && body.cfops && Array.isArray(body.cfops.outgoing) && Array.isArray(body.cfops.incoming)) {
      await saveTransferCfops(body.cfops);
    } else if (body.action === "branch" && body.branch && typeof body.branch.code === "string" && typeof body.branch.cnpj === "string" &&
      typeof body.branch.city === "string" && typeof body.branch.uf === "string" && typeof body.branch.ie === "string" && typeof body.branch.active === "boolean") {
      await saveTransferBranch(body.branch);
    } else return Response.json({ error: "Configuração inválida." }, { status: 400 });
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && /^(Informe|Confira|Este)/.test(error.message)) return Response.json({ error: error.message }, { status: 400 });
    console.error("Falha ao configurar transferências:", error);
    return Response.json({ error: "Não foi possível salvar a configuração." }, { status: 500 });
  }
}

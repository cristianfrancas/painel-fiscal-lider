import { getXmlFlowActor } from "@/lib/fiscal-access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { canSeeFlowInvoice, protectedSuppliers } from "@/lib/xml-flow-privacy";
import { isValidFaturaCnpj, lookupFaturaSupplier } from "@/lib/xml-fatura-supplier";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlFlowActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const query = new URL(request.url).searchParams;
  const branch = query.get("branch") ?? "";
  const cnpj = (query.get("cnpj") ?? "").replace(/\D/g, "");
  if (!fiscalBookBranches.some((code) => code === branch) || !isValidFaturaCnpj(cnpj)) {
    return Response.json({ error: "Informe uma filial e um CNPJ válidos." }, { status: 400 });
  }
  if (!canSeeFlowInvoice(actor, { branch, supplierCnpj: cnpj, accessKey: "" }, await protectedSuppliers())) {
    return Response.json({ error: "Fornecedor não encontrado." }, { status: 404 });
  }
  try {
    const supplier = await lookupFaturaSupplier(branch, cnpj);
    return supplier ? Response.json({ supplier }, { headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "Fornecedor não encontrado nesta filial." }, { status: 404 });
  } catch (error) {
    console.error("Falha na consulta do fornecedor para fatura:", error instanceof Error ? error.message : error);
    const message = error instanceof Error && error.message.startsWith("A consulta do cadastro de fornecedores demorou demais")
      ? error.message : "Não foi possível consultar o fornecedor no Protheus. Tente novamente.";
    return Response.json({ error: message }, { status: 502 });
  }
}

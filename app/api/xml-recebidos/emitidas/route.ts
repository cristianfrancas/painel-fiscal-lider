import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { getTransferConfig } from "@/lib/transfer-store";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { findInvoiceOrders } from "@/lib/invoice-api";
import { listIssuedHeadersPage } from "@/lib/issued-nfe-api";
import { validNfeKey } from "@/lib/nfe-keys";
import { todayInBrazil } from "@/lib/fiscal-agenda";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor) return Response.json({ error: "Acesso aos XMLs não autorizado." }, { status: 403 });
  const query = new URL(request.url).searchParams;
  const requestedBranch = query.get("branch") ?? "";
  const month = query.get("month") ?? todayInBrazil().slice(0, 7);
  const number = query.get("number")?.trim() ?? "";
  const page = Number(query.get("page") ?? "1");
  if (requestedBranch && (!/^01\d{2}$/.test(requestedBranch) || !branchAllowed(actor.portalAccess, requestedBranch)) ||
    !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || (number && !/^\d{1,12}$/.test(number)) ||
    !Number.isSafeInteger(page) || page < 1 || page > 2000) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  try {
    const config = await getTransferConfig();
    const branches = config.branches.filter((item) => item.active && branchAllowed(actor.portalAccess, item.code));
    const branch = requestedBranch || branches[0]?.code || "";
    const filial = branches.find((item) => item.code === branch);
    const base = env.SFT_API_BASE_URL?.trim();
    const credentials = await getStoredSftCredentials();
    if (!filial) return Response.json({ error: "Filial não disponível." }, { status: 404 });
    if (!base || !credentials) return Response.json({ error: "Acesso guardado ao Protheus indisponível." }, { status: 503 });
    if (number) {
      const matches = await findInvoiceOrders(base, branch, number, credentials);
      const records = matches.filter((note) => !note.canceled && note.issueDate.replace(/\D/g, "").startsWith(month.replace("-", "")) &&
        validNfeKey(note.accessKey) && note.accessKey.slice(6, 20) === filial.cnpj).map((note) => ({
          branch, invoice: note.invoice, series: note.series, issueDate: note.issueDate, accessKey: note.accessKey,
          customerName: note.customerName, totalValue: note.totalValue,
        }));
      return Response.json({ records, branch, branches: branches.map(({ code, city, uf }) => ({ code, name: code === "0101" ? "Matriz" : city, uf })),
        totalPages: 1, totalItems: records.length, page: 1, month, source: "SF2" }, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await listIssuedHeadersPage(base, branch, month, page, credentials);
    const records = result.records.filter((note) => note.accessKey.slice(6, 20) === filial.cnpj)
      .map(({ invoice, series, issueDate, accessKey, customerName, totalValue }) => ({ branch, invoice, series, issueDate,
        accessKey, customerName: customerName ?? "", totalValue }));
    return Response.json({ records, branch, branches: branches.map(({ code, city, uf }) => ({ code, name: code === "0101" ? "Matriz" : city, uf })),
      totalPages: result.totalPages, totalItems: result.totalItems, page, month, source: "SF2" },
    { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao listar NF-e emitidas:", error);
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível consultar as NF-e emitidas." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

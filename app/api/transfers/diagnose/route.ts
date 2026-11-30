import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { fetchFiscalBookPage, fiscalBookBranches } from "@/lib/fiscal-book-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  const url = new URL(request.url);
  const branch = url.searchParams.get("branch") ?? "";
  const invoice = url.searchParams.get("invoice") ?? "";
  const series = url.searchParams.get("series") ?? "";
  const month = url.searchParams.get("month") ?? "";
  const page = Number(url.searchParams.get("page") ?? "1");
  if (!fiscalBookBranches.some((code) => code === branch) || !/^\d{1,12}$/.test(invoice) ||
    !/^[A-Za-z0-9]{1,5}$/.test(series) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
    !Number.isSafeInteger(page) || page < 1 || page > 20) {
    return Response.json({ error: "Filial, NF, série, mês ou página inválidos." }, { status: 400 });
  }
  try {
    const credentials = await getStoredSftCredentials();
    const base = env.SFT_API_BASE_URL?.trim();
    if (!credentials || !base) return Response.json({ error: "Acesso à SFT indisponível." }, { status: 503 });
    const [year, monthNumber] = month.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const result = await fetchFiscalBookPage(base, branch, {
      dateFrom: `${year}${String(monthNumber).padStart(2, "0")}01`,
      dateTo: `${year}${String(monthNumber).padStart(2, "0")}${String(lastDay).padStart(2, "0")}`,
    }, page, credentials, fetch, { invoice, series });
    return Response.json({ meta: result.meta,
      rows: result.data.map((row) => ({ branch: row.branch, entryDate: row.entryDate, issueDate: row.issueDate,
        invoice: row.invoice, series: row.series, cfop: row.cfop, accessKey: row.accessKey,
        movementType: row.movementType, accountingValue: row.accountingValue, total: row.total,
        canceled: Boolean(row.cancelDate), deleted: Boolean(row.deleted) })) },
    { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Falha ao consultar a SFT." },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

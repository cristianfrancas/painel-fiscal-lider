import { analyzeCrm } from "@/lib/crm-analytics";
import { crmColumns, crmValue } from "@/lib/crm-columns";
import { crmFilters } from "@/lib/crm-query";
import { getCrmData } from "@/lib/crm-store";
import { getCrmActor } from "@/lib/fiscal-access";
import { crmBranchAllowed, scopeCrmEntries, scopeCrmFilters } from "@/lib/crm-scope";

export const dynamic = "force-dynamic";
const csvCell = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;

export async function GET(request: Request): Promise<Response> {
  const actor = await getCrmActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Acesso ao CRM não autorizado." }, { status: 403 });
  try {
    const requested = crmFilters(new URL(request.url), true);
    if (!crmBranchAllowed(actor.crmBranches, requested.filial)) return Response.json({ error: "Esta filial não pertence ao seu acesso." }, { status: 403 });
    const { entries } = await getCrmData();
    const scopedEntries = scopeCrmEntries(entries, actor.crmBranches);
    const filters = scopeCrmFilters(requested, actor.crmBranches, scopedEntries);
    if (filters.aba === "executivo") return Response.json({ error: "Selecione uma tabela para exportar." }, { status: 400 });
    const report = analyzeCrm(scopedEntries, filters);
    const columns = crmColumns(filters.aba, report.selectedMonths ?? []);
    const body = [columns.map((column) => csvCell(column.label)).join(";"),
      ...report.table.rows.map((row) => columns.map((column) => {
        const value = crmValue(row, column.key);
        return csvCell(typeof value === "number" ? value.toString().replace(".", ",") : value);
      }).join(";"))].join("\r\n");
    return new Response(`\uFEFF${body}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="crm-${filters.aba}-${filters.de || "inicio"}-${filters.ate || "atual"}.csv"`, "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao exportar o CRM:", error);
    return Response.json({ error: "Não foi possível exportar o CRM." }, { status: 503 });
  }
}

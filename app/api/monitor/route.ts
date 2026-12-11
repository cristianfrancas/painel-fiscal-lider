import { env } from "cloudflare:workers";
import { getMonitorActor } from "@/lib/fiscal-access";
import { branchAllowed, BRANCH_NAMES } from "@/lib/portal-access";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { readMonitorSnapshot, validMonitorDate, type MonitorRecord } from "@/lib/nfe-monitor";

export const dynamic = "force-dynamic";

const BRANCH_UF: Record<string, string> = {
  "0101": "PR", "0102": "RS", "0103": "SC", "0104": "PR", "0105": "SC", "0106": "MS",
  "0107": "PR", "0108": "PR", "0109": "SC", "0110": "SP", "0111": "SC", "0112": "PR",
};

export async function GET(request: Request): Promise<Response> {
  const actor = await getMonitorActor();
  if (!actor) return Response.json({ error: "Acesso ao Monitor não autorizado." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const query = new URL(request.url).searchParams;
  const date = query.get("date") ?? todayInBrazil();
  const requestedBranch = query.get("branch") ?? "";
  if (!validMonitorDate(date) || (requestedBranch && !fiscalBookBranches.some((code) => code === requestedBranch))) {
    return Response.json({ error: "Filtros inválidos." }, { status: 400 });
  }
  if (requestedBranch && !branchAllowed(actor.portalAccess, requestedBranch)) {
    return Response.json({ error: "Filial não autorizada." }, { status: 403 });
  }
  const codes = fiscalBookBranches.filter((code) => (!requestedBranch || code === requestedBranch) &&
    branchAllowed(actor.portalAccess, code));
  try {
    const snapshots = await Promise.all(codes.map((code) => readMonitorSnapshot(date, code)));
    const branches = codes.map((code, index) => {
      const snapshot = snapshots[index];
      return { code, name: BRANCH_NAMES[code] ?? code, uf: BRANCH_UF[code] ?? "",
        status: snapshot?.status ?? "not_checked", checkedAt: snapshot?.checkedAt ?? null,
        error: snapshot?.error ?? null, errorAt: snapshot?.errorAt ?? null,
        total: snapshot?.total ?? 0, green: snapshot?.green ?? 0, blue: snapshot?.blue ?? 0 };
    });
    const records: MonitorRecord[] = snapshots.flatMap((snapshot) => snapshot?.records ?? []);
    records.sort((a, b) => b.issueDate.localeCompare(a.issueDate) || a.branch.localeCompare(b.branch) ||
      b.invoice.localeCompare(a.invoice));
    return Response.json({ date, branches, records }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao listar Monitor:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Não foi possível carregar o Monitor." }, { status: 503 });
  }
}

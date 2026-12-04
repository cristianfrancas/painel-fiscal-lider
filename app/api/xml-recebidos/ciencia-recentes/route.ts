import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getTransferConfig } from "@/lib/transfer-store";
import { CienciaError, registerCiencia } from "@/lib/xml-ciencia";

export const dynamic = "force-dynamic";

function brazilDay(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function dateRange(): { from: string; to: string } {
  const to = brazilDay();
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

async function candidates(limit: number): Promise<{ ids: string[]; count: number; from: string; to: string }> {
  const { from, to } = dateRange();
  const config = await getTransferConfig();
  const branches = config.branches.filter((item) => item.active && /^\d{4}$/.test(item.code) && /^\d{14}$/.test(item.cnpj));
  if (!branches.length) return { ids: [], count: 0, from, to };
  const branchWhere = branches.map(() => "(i.branch = ? AND i.recipient_cnpj = ?)").join(" OR ");
  const where = `i.has_summary = 1 AND i.has_full_xml = 0 AND i.canceled = 0
    AND i.issue_date BETWEEN ? AND ? AND (${branchWhere})
    AND substr(i.access_key, 7, 14) <> i.recipient_cnpj
    AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia:' || i.id)
    AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_nao_realizada:' || i.id)
    AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia_retry:' || i.id AND s.value > ?)`;
  const bindings = [from, to, ...branches.flatMap((branch) => [branch.code, branch.cnpj]), new Date().toISOString()];
  const [count, rows] = await Promise.all([
    env.DB!.prepare(`SELECT COUNT(*) AS count FROM received_xml_invoices AS i WHERE ${where}`).bind(...bindings).first<{ count: number }>(),
    env.DB!.prepare(`SELECT i.id FROM received_xml_invoices AS i WHERE ${where} ORDER BY i.issue_date DESC, i.id LIMIT ?`).bind(...bindings, limit).all<{ id: string }>(),
  ]);
  return { ids: rows.results.map((row) => row.id), count: count?.count ?? 0, from, to };
}

function page(data: { count: number; from: string; to: string }, result?: string): Response {
  const message = result ? `<p role="status">${escapeHtml(result)}</p>` : "";
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ciência NF-e recentes</title><body style="font:16px system-ui;max-width:640px;margin:40px auto;padding:0 20px"><h1>Ciência das NF-e recentes</h1><p>Notas emitidas de ${data.from} a ${data.to}, somente resumo, ativas e ainda sem Ciência ou manifestação final.</p><p><strong>${data.count} nota(s) apta(s)</strong> para tentativa agora.</p>${message}${data.count ? '<form method="post"><button style="font:inherit;padding:12px 18px;cursor:pointer">Registrar próximas 20 na SEFAZ</button></form>' : ""}<p><a href="/xml-recebidos">Voltar aos XMLs</a></p></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(): Promise<Response> {
  if (!(await getXmlActor())?.owner) return new Response(null, { status: 403 });
  if (!env.DB) return new Response("Banco indisponível.", { status: 503 });
  try { return page(await candidates(20)); }
  catch (error) { console.error("Falha ao contar resumos recentes:", error); return new Response("Não foi possível conferir as notas.", { status: 503 }); }
}

export async function POST(request: Request): Promise<Response> {
  if (!(await getXmlActor())?.owner) return new Response(null, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Origem não permitida.", { status: 403 });
  if (!env.DB) return new Response("Banco indisponível.", { status: 503 });
  try {
    const selection = await candidates(20);
    if (!selection.ids.length) return page(selection, "Não há mais notas aptas neste período.");
    const results = await registerCiencia(selection.ids);
    const accepted = results.filter((result) => result.status === "135" && result.protocol).length;
    const rejected = results.filter((result) => result.status !== "135" || !result.protocol);
    const retryAfter = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    for (const item of rejected) {
      await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(`xml_ciencia_retry:${item.id}`, retryAfter).run();
    }
    const remaining = await candidates(20);
    const reasons = [...new Set(rejected.map((item) => `${item.status}: ${item.message}`))].join("; ").slice(0, 400);
    return page(remaining, `${accepted} Ciência(s) registrada(s) pela SEFAZ; ${rejected.length} recusada(s) nesta tentativa.${reasons ? ` Motivo: ${reasons}` : ""}`);
  } catch (error) {
    console.error("Falha na Ciência recente:", error);
    const current = await candidates(20).catch(() => ({ count: 0, from: dateRange().from, to: dateRange().to }));
    return page(current, error instanceof CienciaError ? `${error.message} Confira o status antes de repetir.` : "Não foi possível confirmar o resultado. Confira o status antes de repetir.");
  }
}

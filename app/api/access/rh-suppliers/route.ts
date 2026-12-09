import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { normalizeCnpj, protectedSuppliers, setProtectedSupplier } from "@/lib/xml-flow-privacy";

export const dynamic = "force-dynamic";

async function authorized() {
  const user = await getChatGPTUser();
  return !!user && isOwner(user.email);
}

export async function GET(): Promise<Response> {
  if (!await authorized()) return new Response(null, { status: 403 });
  if (!env.DB) return new Response(null, { status: 503 });
  const cnpjs = [...await protectedSuppliers()].sort();
  const names = new Map<string, string>();
  if (cnpjs.length) {
    const rows = await env.DB.prepare(`SELECT supplier_cnpj AS cnpj, MAX(supplier_name) AS name FROM received_nfse_documents WHERE supplier_cnpj IN (${cnpjs.map(() => "?").join(",")}) GROUP BY supplier_cnpj`)
      .bind(...cnpjs).all<{ cnpj: string; name: string | null }>();
    for (const row of rows.results) if (row.name) names.set(row.cnpj, row.name);
  }
  return Response.json({ suppliers: cnpjs.map((cnpj) => ({ cnpj, name: names.get(cnpj) ?? "" })) }, { headers: { "Cache-Control": "no-store" } });
}

async function change(request: Request, active: boolean): Promise<Response> {
  if (!await authorized()) return new Response(null, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null) as { cnpj?: unknown } | null;
  const cnpj = typeof body?.cnpj === "string" ? normalizeCnpj(body.cnpj) : "";
  if (!/^\d{14}$/.test(cnpj)) return Response.json({ error: "Informe um CNPJ com 14 dígitos." }, { status: 400 });
  try { await setProtectedSupplier(cnpj, active); return Response.json({ ok: true }); }
  catch { return Response.json({ error: "Não foi possível atualizar a lista." }, { status: 503 }); }
}

export async function POST(request: Request) { return change(request, true); }
export async function DELETE(request: Request) { return change(request, false); }

import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";

export const dynamic = "force-dynamic";

// Entrega uma lista estável por ID. A tela reúne todas as páginas antes de
// manifestar, para que notas concluídas não desloquem as páginas seguintes.
export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return Response.json({ error: "Somente o administrador pode registrar Ciência da Operação." }, { status: 403 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const after = new URL(request.url).searchParams.get("after") ?? "";
  if (after && !/^\d{4}:\d{44}$/.test(after)) return Response.json({ error: "Continuação inválida." }, { status: 400 });
  try {
    const rows = await env.DB.prepare(`SELECT id FROM received_xml_invoices AS i
      WHERE i.id > ? AND i.has_summary = 1 AND i.has_full_xml = 0 AND i.canceled = 0
        AND i.recipient_cnpj LIKE '21615084%' AND length(i.recipient_cnpj) = 14
        AND substr(i.access_key, 7, 14) <> i.recipient_cnpj
        AND NOT EXISTS (SELECT 1 FROM site_state AS s WHERE s.key = 'xml_ciencia:' || i.id)
      ORDER BY i.id LIMIT 501`).bind(after).all<{ id: string }>();
    const ids = rows.results.slice(0, 500).map((row) => row.id);
    return Response.json({ ids, nextCursor: rows.results.length > 500 ? ids.at(-1) : null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao listar Ciência pendente:", error);
    return Response.json({ error: "Não foi possível listar as notas aptas para Ciência." }, { status: 503 });
  }
}

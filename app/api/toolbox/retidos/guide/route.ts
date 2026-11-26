import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { readSicalcGuide } from "@/lib/retidos-guide";
import { saveRetidosGuide } from "@/lib/retidos-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode validar as guias." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return Response.json({ error: "Envie o PDF das guias." }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > 10_500_000) return Response.json({ error: "O PDF deve ter até 10 MB." }, { status: 413 });
  try {
    const form = await request.formData();
    const month = form.get("month");
    const file = form.get("file");
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !(file instanceof File) || !file.size || file.size > 10_000_000) {
      return Response.json({ error: "Selecione o mês e um PDF de até 10 MB." }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") return Response.json({ error: "Envie um arquivo PDF válido." }, { status: 415 });
    const period = await env.DB.prepare("SELECT active_import_id AS importId, finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
      .bind(month).first<{ importId: string; finalizedAt: string | null }>();
    if (!period?.finalizedAt) return Response.json({ error: "Finalize a apuração antes de anexar as guias." }, { status: 409 });
    const totals = await env.DB.prepare("SELECT tributo, SUM(amount) AS amount FROM retidos_entries WHERE import_id = ? AND tributo IN ('IRRF', 'CSRF') GROUP BY tributo")
      .bind(period.importId).all<{ tributo: "IRRF" | "CSRF"; amount: number }>();
    const expected = { IRRF: 0, CSRF: 0 };
    for (const row of totals.results) expected[row.tributo] = row.amount;
    if (!expected.IRRF && !expected.CSRF) return Response.json({ error: "Este mês não possui IRRF ou CSRF para conferir." }, { status: 409 });
    const actual = await readSicalcGuide(bytes);
    for (const tributo of ["IRRF", "CSRF"] as const) {
      if (expected[tributo] && actual[tributo] === null) return Response.json({ error: `Não encontrei a guia de ${tributo} no PDF.` }, { status: 422 });
      if (!expected[tributo] && actual[tributo] !== null) return Response.json({ error: `O PDF contém ${tributo}, mas a apuração do mês não tem esse tributo.` }, { status: 422 });
      if (expected[tributo] !== (actual[tributo] ?? 0)) return Response.json({ error: `Valor de ${tributo} divergente: apuração R$ ${(expected[tributo] / 100).toFixed(2).replace(".", ",")} e guia R$ ${((actual[tributo] ?? 0) / 100).toFixed(2).replace(".", ",")}.` }, { status: 422 });
    }
    const objectKey = `retidos/${month}/sicalc/${crypto.randomUUID()}.pdf`;
    await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
    let previous: string | null;
    try {
      previous = await saveRetidosGuide(month, objectKey, file.name.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 180) || "sicalc.pdf", expected.CSRF, expected.IRRF, user.email);
    } catch (error) {
      await env.BUCKET.delete(objectKey).catch(() => undefined);
      throw error;
    }
    if (previous && previous !== objectKey) await env.BUCKET.delete(previous).catch((error) => console.error("Falha ao remover guia substituída:", error));
    return Response.json({ ok: true, csrfAmount: expected.CSRF, irrfAmount: expected.IRRF }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && /PDF|guia|valor principal|valores diferentes|1708|5952/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 422 });
    }
    console.error("Falha ao validar guias de Retidos Federais:", error);
    return Response.json({ error: "Não foi possível validar as guias. Tente novamente." }, { status: 500 });
  }
}

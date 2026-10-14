import { env } from "cloudflare:workers";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";

export const dynamic = "force-dynamic";

type ReportEntry = { invoiceKey: string; filial: string; documento: string; serie: string; tributo: "ISS" | "IRRF" | "CSRF"; codigo: string; amount: number; companyName: string; issCity: string; issCompletedAt: string | null; issIgnoredAt: string | null };

const ascii = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, " ");
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

export async function GET(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) return Response.json({ error: "Apenas o administrador pode gerar o PDF." }, { status: 403 });
  if (!env.DB || !env.BUCKET) return Response.json({ error: "Armazenamento indisponível." }, { status: 503 });
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Response.json({ error: "Mês inválido." }, { status: 400 });
  try {
    const period = await env.DB.prepare("SELECT active_import_id AS importId, finalized_at AS finalizedAt, inss_amount AS inssAmount, inss_dctf_at AS inssDctfAt FROM retidos_periods WHERE month = ?")
      .bind(month).first<{ importId: string; finalizedAt: string | null; inssAmount: number; inssDctfAt: string | null }>();
    if (!period?.finalizedAt) return Response.json({ error: "Finalize a apuração antes de gerar o resumo." }, { status: 409 });
    if (period.inssAmount > 0 && !period.inssDctfAt) return Response.json({ error: "Marque a DCTF como entregue antes de gerar o PDF final." }, { status: 409 });
    const [entryRows, combined, issRows] = await Promise.all([
      env.DB.prepare("SELECT invoice_key AS invoiceKey, filial, documento, serie, tributo, codigo, amount, company_name AS companyName, iss_city AS issCity, iss_completed_at AS issCompletedAt, iss_ignored_at AS issIgnoredAt FROM retidos_entries WHERE import_id = ? AND tributo IN ('ISS', 'IRRF', 'CSRF') ORDER BY tributo, filial, documento")
        .bind(period.importId).all<ReportEntry>(),
      env.DB.prepare("SELECT object_key AS objectKey, csrf_amount AS csrfAmount, irrf_amount AS irrfAmount FROM retidos_guides WHERE month = ?")
        .bind(month).first<{ objectKey: string; csrfAmount: number; irrfAmount: number }>(),
      env.DB.prepare("SELECT invoice_key AS invoiceKey, object_key AS objectKey FROM retidos_iss_guides WHERE month = ?")
        .bind(month).all<{ invoiceKey: string; objectKey: string }>(),
    ]);
    const entries = entryRows.results.filter((entry) => entry.tributo !== "ISS" || !entry.issIgnoredAt);
    const totals = { ISS: 0, IRRF: 0, CSRF: 0 };
    for (const entry of entries) totals[entry.tributo] += entry.amount;
    if ((totals.IRRF || totals.CSRF) && (!combined || combined.irrfAmount !== totals.IRRF || combined.csrfAmount !== totals.CSRF)) {
      return Response.json({ error: "Conclua a conferência das guias IRRF e CSRF antes de gerar o PDF." }, { status: 409 });
    }
    const issGuideByInvoice = new Map(issRows.results.map((row) => [row.invoiceKey, row.objectKey]));
    const issEntries = entries.filter((entry) => entry.tributo === "ISS");
    if (issEntries.some((entry) => !entry.issCompletedAt || !entry.issCity || !issGuideByInvoice.has(entry.invoiceKey))) {
      return Response.json({ error: "Conclua a cidade e a guia de cada ISS antes de gerar o PDF." }, { status: 409 });
    }
    const pdf = await PDFDocument.create();
    const normal = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const navy = rgb(0.08, 0.16, 0.28);
    const header = (page: ReturnType<typeof pdf.addPage>, title: string) => {
      page.drawText(ascii(title), { x: 38, y: 795, size: 15, font: bold, color: navy });
      page.drawText(`Competencia: ${month.slice(5)}/${month.slice(0, 4)}`, { x: 38, y: 775, size: 9, font: normal, color: navy });
      page.drawLine({ start: { x: 38, y: 765 }, end: { x: 557, y: 765 }, thickness: 1, color: navy });
    };
    let page = pdf.addPage([595, 842]);
    header(page, "RETIDOS FEDERAIS - RESUMO");
    let y = 742;
    const totalText = `ISS ${money(totals.ISS)}   CSRF ${money(totals.CSRF)}   IRRF ${money(totals.IRRF)}`;
    page.drawText(ascii(totalText), { x: 38, y, size: 10, font: bold, color: navy });
    y -= 25;
    const columns = [38, 87, 132, 220, 270, 380, 492];
    const heading = ["Codigo", "Tributo", "NF / serie", "Filial", "Empresa da NF", "Cidade ISS", "Valor"];
    heading.forEach((label, index) => page.drawText(ascii(label), { x: columns[index], y, size: 8, font: bold, color: navy }));
    y -= 17;
    for (const entry of entries) {
      if (y < 55) { page = pdf.addPage([595, 842]); header(page, "RETIDOS FEDERAIS - RESUMO (CONT.)"); y = 740; }
      const values = [entry.codigo, entry.tributo, `${entry.documento}/${entry.serie}`, entry.filial, entry.companyName.slice(0, 20), entry.issCity.slice(0, 18), money(entry.amount)];
      values.forEach((value, index) => page.drawText(ascii(value), { x: columns[index], y, size: 7.5, font: normal, color: navy }));
      page.drawLine({ start: { x: 38, y: y - 5 }, end: { x: 557, y: y - 5 }, thickness: 0.3, color: rgb(0.7, 0.75, 0.8) });
      y -= 19;
    }
    const keys = [combined?.objectKey, ...issEntries.map((entry) => issGuideByInvoice.get(entry.invoiceKey))].filter((key): key is string => Boolean(key));
    let totalBytes = 0;
    for (const key of keys) {
      const object = await env.BUCKET.get(key);
      if (!object) return Response.json({ error: "Uma guia anexada não foi encontrada. Reanexe a guia e tente novamente." }, { status: 409 });
      totalBytes += object.size;
      if (totalBytes > 20_000_000) return Response.json({ error: "As guias ultrapassam 20 MB para o PDF final. Reduza o tamanho dos anexos." }, { status: 413 });
      const source = await PDFDocument.load(await object.arrayBuffer());
      const pages = await pdf.copyPages(source, source.getPageIndices());
      for (const copy of pages) pdf.addPage(copy);
    }
    const bytes = await pdf.save();
    return new Response(new Uint8Array(bytes).buffer, { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="RETIDOS_${month}_RESUMO_E_GUIAS.pdf"`, "cache-control": "no-store" } });
  } catch (error) {
    console.error("Falha ao gerar PDF de Retidos Federais:", error);
    return Response.json({ error: "Não foi possível gerar o PDF. Confira os anexos e tente novamente." }, { status: 500 });
  }
}

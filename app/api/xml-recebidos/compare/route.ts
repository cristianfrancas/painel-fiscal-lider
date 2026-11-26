import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { listSf1HeadersPage, type Sf1Header } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { getTransferConfig } from "@/lib/transfer-store";
import { compareXmlWithSf1, type ReceivedXmlNote } from "@/lib/xml-sf1-comparison";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "Formato inválido." }, { status: 415 });
  if (!env.DB) return Response.json({ error: "Banco de dados indisponível." }, { status: 503 });
  const body = await request.json().catch(() => null) as { branch?: unknown; from?: unknown; to?: unknown } | null;
  const branch = body?.branch;
  const from = body?.from;
  const to = body?.to;
  if (typeof branch !== "string" || !/^\d{4}$/.test(branch) || !branchAllowed(actor.portalAccess, branch) || !validDate(from) || !validDate(to) || from > to) {
    return Response.json({ error: "Escolha uma filial e um período de emissão válidos." }, { status: 400 });
  }
  const maxTo = new Date(`${from}T12:00:00Z`);
  maxTo.setUTCMonth(maxTo.getUTCMonth() + 6);
  if (new Date(`${to}T12:00:00Z`) > maxTo) return Response.json({ error: "Selecione até seis meses por comparação." }, { status: 400 });
  try {
    const config = await getTransferConfig();
    const selectedBranch = config.branches.find((item) => item.code === branch && item.active);
    if (!selectedBranch) return Response.json({ error: "Filial não disponível." }, { status: 400 });
    const credentials = await getStoredSftCredentials();
    if (!credentials) return Response.json({ error: "Guarde o acesso ao Protheus em Administração para fazer a comparação." }, { status: 409 });
    const base = env.SFT_API_BASE_URL?.trim();
    if (!base) return Response.json({ error: "A API da SF1 ainda não está configurada." }, { status: 503 });
    const xmlQuery = await env.DB.prepare("SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName, supplier_cnpj AS supplierCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate, amount_cents AS amountCents, canceled, has_full_xml AS hasFullXml FROM received_xml_invoices WHERE branch = ? AND recipient_cnpj = ? AND issue_date BETWEEN ? AND ? AND (has_summary = 1 OR has_full_xml = 1) AND substr(access_key, 7, 14) <> recipient_cnpj ORDER BY issue_date DESC, id DESC LIMIT 2001")
      .bind(branch, selectedBranch.cnpj, from, to).all<ReceivedXmlNote>();
    if (xmlQuery.results.length > 2000) return Response.json({ error: "Há mais de 2.000 XMLs. Reduza o período para comparar sem omissões." }, { status: 413 });
    const first = await listSf1HeadersPage(base, branch, from, to, 1, credentials);
    if (first.totalPages > 20) return Response.json({ error: "Há mais de 4.000 notas na SF1. Reduza o período para comparar sem omissões." }, { status: 413 });
    const records: Sf1Header[] = [...first.records];
    for (let page = 2; page <= first.totalPages; page += 1) {
      const next = await listSf1HeadersPage(base, branch, from, to, page, credentials);
      if (next.totalPages !== first.totalPages || next.totalItems !== first.totalItems) {
        return Response.json({ error: "A SF1 mudou durante a consulta. Execute a comparação novamente." }, { status: 409 });
      }
      records.push(...next.records);
    }
    const comparison = compareXmlWithSf1(xmlQuery.results, records);
    return Response.json({ branch, from, to, checkedAt: new Date().toISOString(),
      xmlCount: xmlQuery.results.length, sf1Count: records.length, ...comparison }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha na comparação XML/SF1:", error);
    const message = error instanceof Error && /^(API SF1:|Resposta SF1)/.test(error.message) ? error.message : "Não foi possível concluir a comparação com a SF1.";
    return Response.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

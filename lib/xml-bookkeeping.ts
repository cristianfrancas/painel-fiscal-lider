import { env } from "cloudflare:workers";
import { listSf1HeadersPage, type Sf1Header } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { getTransferConfig } from "@/lib/transfer-store";
import { compareXmlWithSf1, type ComparisonRow, type ReceivedXmlNote } from "@/lib/xml-sf1-comparison";
import { refreshFaturaBookkeeping } from "@/lib/fatura-bookkeeping";

type BookkeepingStatus = "booked" | "unbooked" | "review";
type MonthResult = { month: string; compared: number; booked: number; unbooked: number; review: number };

export async function refreshXmlBookkeeping(branch: string): Promise<{
  branch: string; checkedAt: string; months: MonthResult[]; errors: { month: string; message: string }[];
}> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const config = await getTransferConfig();
  const selected = config.branches.find((item) => item.active && item.code === branch);
  if (!selected || !/^\d{14}$/.test(selected.cnpj)) throw new Error("Filial não disponível para conferência.");
  const credentials = await getStoredSftCredentials();
  if (!credentials) throw new Error("Acesso guardado ao Protheus não disponível.");
  const base = env.SFT_API_BASE_URL?.trim();
  if (!base) throw new Error("API da SF1 não configurada.");

  const monthRows = await env.DB.prepare(`SELECT DISTINCT substr(issue_date, 1, 7) AS month
    FROM received_xml_invoices WHERE branch = ? AND recipient_cnpj = ?
      AND issue_date GLOB '????-??-??' AND (has_summary = 1 OR has_full_xml = 1)
      AND substr(access_key, 7, 14) <> recipient_cnpj ORDER BY month DESC LIMIT 121`)
    .bind(branch, selected.cnpj).all<{ month: string }>();
  if (monthRows.results.length > 120) throw new Error("Histórico de XMLs acima do limite para conferência automática.");
  const checkedAt = new Date().toISOString();
  const months: MonthResult[] = [];
  const errors: { month: string; message: string }[] = [];
  try {
    const faturas = await refreshFaturaBookkeeping(branch);
    if (faturas.errors) errors.push({ month: "faturas",
      message: `${faturas.errors} fatura(s) não puderam ser conferidas na SF1 nesta execução.` });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na conferência de faturas.";
    console.error(`Conferência de faturas/SF1 ${branch}:`, error);
    errors.push({ month: "faturas", message });
  }
  for (const { month } of monthRows.results) {
    try {
      const from = `${month}-01`;
      const to = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
      const xmlQuery: D1Result<ReceivedXmlNote> = await env.DB.prepare(`SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName,
        supplier_cnpj AS supplierCnpj, invoice_number AS invoiceNumber, issue_date AS issueDate,
        amount_cents AS amountCents, canceled, has_full_xml AS hasFullXml
        FROM received_xml_invoices WHERE branch = ? AND recipient_cnpj = ? AND issue_date BETWEEN ? AND ?
        AND (has_summary = 1 OR has_full_xml = 1) AND substr(access_key, 7, 14) <> recipient_cnpj
        ORDER BY issue_date DESC, id DESC LIMIT 2001`)
        .bind(branch, selected.cnpj, from, to).all<ReceivedXmlNote>();
      if (xmlQuery.results.length > 2000) throw new Error("Mais de 2.000 XMLs neste mês; conferência preservada até ampliar a paginação.");
      const first = await listSf1HeadersPage(base, branch, from, to, 1, credentials);
      if (first.totalPages > 20) throw new Error("Mais de 4.000 notas na SF1 neste mês; conferência preservada.");
      const sf1: Sf1Header[] = [...first.records];
      for (let page = 2; page <= first.totalPages; page++) {
        const next = await listSf1HeadersPage(base, branch, from, to, page, credentials);
        if (next.totalPages !== first.totalPages || next.totalItems !== first.totalItems) throw new Error("SF1 mudou durante a consulta; conferência preservada.");
        sf1.push(...next.records);
      }
      const rows: ComparisonRow[] = compareXmlWithSf1(xmlQuery.results, sf1).rows;
      const result: MonthResult = { month, compared: 0, booked: 0, unbooked: 0, review: 0 };
      const statements: D1PreparedStatement[] = [];
      for (const row of rows) {
        if (row.status === "cancelada") continue;
        const status: BookkeepingStatus = row.status === "conferida" ? "booked"
          : row.status === "nao_localizada" ? "unbooked" : "review";
        result.compared++;
        result[status]++;
        const entryTime = (row.sf1 as Sf1Header & { entryTime?: unknown } | null)?.entryTime;
        const value = JSON.stringify({ status, detail: row.detail, sf1Status: row.status,
          entryDate: row.sf1?.entryDate ?? null,
          entryTime: typeof entryTime === "string" && /^([01]\d|2[0-3]):?[0-5]\d(?::?[0-5]\d)?$/.test(entryTime) ? entryTime : null,
          checkedAt });
        statements.push(env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .bind(`xml_sf1:${row.invoice.id}`, value));
      }
      for (let start = 0; start < statements.length; start += 100) await env.DB.batch(statements.slice(start, start + 100));
      months.push(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha na consulta à SF1.";
      console.error(`Conferência XML/SF1 ${branch}/${month}:`, error);
      errors.push({ month, message });
    }
  }
  return { branch, checkedAt, months, errors };
}

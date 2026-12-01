import { env } from "cloudflare:workers";
import { listSf1HeadersPage, type Sf1Header } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { getTransferConfig } from "@/lib/transfer-store";
import { nfseRecentStart } from "@/lib/nfse-period";
import { compareNfseWithSf1, normalizeSf1Date, type ReceivedNfseNote } from "@/lib/nfse-sf1-comparison";

type MonthResult = { month: string; compared: number; booked: number; unbooked: number; review: number };

export async function refreshNfseBookkeeping(branch: string): Promise<{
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
  const cutoff = nfseRecentStart();
  const monthRows = await env.DB.prepare(`SELECT DISTINCT substr(issue_date, 1, 7) AS month
    FROM received_nfse_documents WHERE branch = ? AND recipient_cnpj = ? AND issue_date >= ?
    ORDER BY month DESC LIMIT 4`).bind(branch, selected.cnpj, cutoff).all<{ month: string }>();
  const checkedAt = new Date().toISOString();
  const months: MonthResult[] = [];
  const errors: { month: string; message: string }[] = [];
  for (const { month } of monthRows.results) {
    try {
      const from = `${month}-01`;
      const to = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
      const notes = await env.DB.prepare(`SELECT id, invoice_number AS invoiceNumber, supplier_cnpj AS supplierCnpj,
        issue_date AS issueDate, amount_cents AS amountCents, canceled FROM received_nfse_documents
        WHERE branch = ? AND recipient_cnpj = ? AND issue_date BETWEEN ? AND ? ORDER BY id LIMIT 2001`)
        .bind(branch, selected.cnpj, from, to).all<ReceivedNfseNote>();
      if (notes.results.length > 2000) throw new Error("Mais de 2.000 NFS-e neste mês; conferência preservada.");
      const first = await listSf1HeadersPage(base, branch, from, to, 1, credentials);
      if (first.totalPages > 20) throw new Error("Mais de 4.000 entradas na SF1 neste mês; conferência preservada.");
      const sf1: Sf1Header[] = [...first.records];
      for (let page = 2; page <= first.totalPages; page++) {
        const next = await listSf1HeadersPage(base, branch, from, to, page, credentials);
        if (next.totalPages !== first.totalPages || next.totalItems !== first.totalItems) throw new Error("SF1 mudou durante a consulta; conferência preservada.");
        sf1.push(...next.records);
      }
      const result: MonthResult = { month, compared: 0, booked: 0, unbooked: 0, review: 0 };
      const statements: D1PreparedStatement[] = [];
      for (const row of compareNfseWithSf1(notes.results, sf1)) {
        result.compared++; result[row.status]++;
        const value = JSON.stringify({ status: row.status, detail: row.detail,
          entryDate: normalizeSf1Date(row.sf1?.entryDate), checkedAt });
        statements.push(env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .bind(`nfse_sf1:${row.note.id}`, value));
      }
      for (let start = 0; start < statements.length; start += 100) await env.DB.batch(statements.slice(start, start + 100));
      months.push(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha na consulta à SF1.";
      console.error(`Conferência NFS-e/SF1 ${branch}/${month}:`, error);
      errors.push({ month, message });
    }
  }
  return { branch, checkedAt, months, errors };
}

import { env } from "cloudflare:workers";
import { listSf1HeadersPage, type Sf1Header } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { getTransferConfig } from "@/lib/transfer-store";
import { nfseRecentStart } from "@/lib/nfse-period";
import { compareNfseWithSf1, normalizeSf1Date, type ReceivedNfseNote } from "@/lib/nfse-sf1-comparison";
import { parseNfseAmounts, type NfseAmounts } from "@/lib/nfse-distribution";

type MonthResult = { month: string; compared: number; booked: number; unbooked: number; review: number };
type StoredNote = Omit<ReceivedNfseNote, "grossAmountCents" | "netAmountCents"> & {
  monetaryValues: string | null; objectKey: string | null;
};
function cachedAmounts(value: string | null): NfseAmounts | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as NfseAmounts & { version?: number };
    const valid = (amount: unknown) => amount === null || Number.isSafeInteger(amount) && Number(amount) >= 0;
    return parsed.version === 1 && valid(parsed.grossAmountCents) && valid(parsed.netAmountCents)
      ? { grossAmountCents: parsed.grossAmountCents, netAmountCents: parsed.netAmountCents } : null;
  } catch { return null; }
}

export async function refreshNfseBookkeeping(branch: string): Promise<{
  branch: string; checkedAt: string; months: MonthResult[]; errors: { month: string; message: string }[];
}> {
  if (!env.DB || !env.BUCKET) throw new Error("Armazenamento indisponível.");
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
      const notes = await env.DB.prepare(`SELECT d.id, d.invoice_number AS invoiceNumber, d.supplier_cnpj AS supplierCnpj,
        d.issue_date AS issueDate, d.canceled, m.value AS monetaryValues,
        (SELECT object_key FROM received_nfse_files WHERE document_id = d.id AND kind = 'nfse'
          ORDER BY received_at DESC LIMIT 1) AS objectKey
        FROM received_nfse_documents AS d LEFT JOIN site_state AS m ON m.key = 'nfse_values:' || d.id
        WHERE d.branch = ? AND d.recipient_cnpj = ? AND d.issue_date BETWEEN ? AND ? AND d.canceled = 0
        ORDER BY d.id LIMIT 2001`).bind(branch, selected.cnpj, from, to).all<StoredNote>();
      if (notes.results.length > 2000) throw new Error("Mais de 2.000 NFS-e neste mês; conferência preservada.");
      const resolved: ReceivedNfseNote[] = [];
      const amountStatements: D1PreparedStatement[] = [];
      for (let start = 0; start < notes.results.length; start += 20) {
        const batch = await Promise.all(notes.results.slice(start, start + 20).map(async (note) => {
          let amounts = cachedAmounts(note.monetaryValues);
          if (!amounts && note.objectKey) {
            const file = await env.BUCKET!.get(note.objectKey);
            if (file) {
              try {
                amounts = parseNfseAmounts(await file.text());
                amountStatements.push(env.DB!.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
                  .bind(`nfse_values:${note.id}`, JSON.stringify({ version: 1, ...amounts })));
              } catch (error) { console.error(`Valores NFS-e ${note.id}:`, error); }
            }
          }
          return { id: note.id, invoiceNumber: note.invoiceNumber, supplierCnpj: note.supplierCnpj,
            issueDate: note.issueDate, canceled: note.canceled,
            grossAmountCents: amounts?.grossAmountCents ?? null, netAmountCents: amounts?.netAmountCents ?? null };
        }));
        resolved.push(...batch);
      }
      for (let start = 0; start < amountStatements.length; start += 100) await env.DB.batch(amountStatements.slice(start, start + 100));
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
      for (const row of compareNfseWithSf1(resolved, sf1)) {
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

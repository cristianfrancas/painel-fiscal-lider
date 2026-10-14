import { env } from "cloudflare:workers";
import type { ParsedSd1, RetidoEntry } from "@/lib/retidos-sd1";

export type RetidosPeriod = {
  month: string;
  filename: string;
  importedAt: string;
  sourceRows: number;
  invoiceCount: number;
  inssRows: number;
  inssAmount: number;
  finalizedAt: string | null;
};

export type RetidosData = {
  periods: RetidosPeriod[];
  entries: RetidoEntry[];
  storageAvailable: boolean;
};

export class RetidosStoreError extends Error {}

export async function getRetidosData(): Promise<RetidosData> {
  if (!env.DB) return { periods: [], entries: [], storageAvailable: false };
  try {
    const [periods, entries] = await Promise.all([
      env.DB.prepare("SELECT month, filename, imported_at AS importedAt, source_rows AS sourceRows, invoice_count AS invoiceCount, inss_rows AS inssRows, inss_amount AS inssAmount, finalized_at AS finalizedAt FROM retidos_periods ORDER BY month DESC").all<RetidosPeriod>(),
      env.DB.prepare("SELECT e.invoice_key AS invoiceKey, e.month, e.filial, e.fornecedor, e.loja, e.documento, e.serie, e.data_emissao AS dataEmissao, e.data_digitacao AS dataDigitacao, e.tributo, e.codigo, e.amount, e.company_name AS companyName FROM retidos_entries e JOIN retidos_periods p ON p.month = e.month AND p.active_import_id = e.import_id ORDER BY e.month DESC, e.filial, e.documento, e.tributo").all<RetidoEntry>(),
    ]);
    return { periods: periods.results, entries: entries.results, storageAvailable: true };
  } catch (error) {
    console.error("Falha ao ler Retidos Federais:", error);
    return { periods: [], entries: [], storageAvailable: false };
  }
}

export async function saveSd1Import(parsed: ParsedSd1, filename: string, uploadedBy: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const existing = await env.DB.prepare("SELECT active_import_id AS activeImportId, finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
    .bind(parsed.month).first<{ activeImportId: string; finalizedAt: string | null }>();
  if (existing?.finalizedAt) throw new RetidosStoreError("A apuração deste mês já foi finalizada. O SD1 não pode substituí-la.");
  const importId = crypto.randomUUID();
  try {
    for (let offset = 0; offset < parsed.entries.length; offset += 80) {
      const statements = parsed.entries.slice(offset, offset + 80).map((entry) => env.DB!.prepare(
        "INSERT INTO retidos_entries (key, import_id, month, invoice_key, filial, fornecedor, loja, documento, serie, data_emissao, data_digitacao, tributo, codigo, amount, company_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')"
      ).bind(`${importId}|${entry.invoiceKey}|${entry.tributo}`, importId, entry.month, entry.invoiceKey, entry.filial, entry.fornecedor, entry.loja, entry.documento, entry.serie, entry.dataEmissao, entry.dataDigitacao, entry.tributo, entry.codigo, entry.amount));
      await env.DB.batch(statements);
    }
    const importedAt = new Date().toISOString();
    const committed = await env.DB.prepare("INSERT INTO retidos_periods (month, active_import_id, filename, imported_at, imported_by, source_rows, invoice_count, inss_rows, inss_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET active_import_id=excluded.active_import_id, filename=excluded.filename, imported_at=excluded.imported_at, imported_by=excluded.imported_by, source_rows=excluded.source_rows, invoice_count=excluded.invoice_count, inss_rows=excluded.inss_rows, inss_amount=excluded.inss_amount WHERE retidos_periods.finalized_at IS NULL")
      .bind(parsed.month, importId, filename, importedAt, uploadedBy, parsed.sourceRows, parsed.invoiceCount, parsed.inssRows, parsed.inssAmount).run();
    if (!committed.meta.changes) throw new RetidosStoreError("A apuração deste mês já foi finalizada. O SD1 não pode substituí-la.");
  } catch (error) {
    const current = await env.DB.prepare("SELECT active_import_id AS activeImportId FROM retidos_periods WHERE month = ?")
      .bind(parsed.month).first<{ activeImportId: string }>();
    if (current?.activeImportId !== importId) await env.DB.prepare("DELETE FROM retidos_entries WHERE import_id = ?").bind(importId).run().catch(console.error);
    throw error;
  }
  await env.DB.prepare("DELETE FROM retidos_entries WHERE month = ? AND import_id != ?").bind(parsed.month, importId).run()
    .catch((error) => console.error("Falha ao remover importação anterior do SD1:", error));
}

export async function finalizeRetidos(month: string, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const period = await env.DB.prepare("SELECT finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
    .bind(month).first<{ finalizedAt: string | null }>();
  if (!period) throw new RetidosStoreError("Envie o SD1 deste mês antes de finalizar.");
  if (period.finalizedAt) return;
  await env.DB.prepare("UPDATE retidos_periods SET finalized_at = ?, finalized_by = ? WHERE month = ? AND finalized_at IS NULL")
    .bind(new Date().toISOString(), username, month).run();
}

export async function saveRetidoCompany(month: string, invoiceKey: string, companyName: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const period = await env.DB.prepare("SELECT active_import_id AS activeImportId, finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
    .bind(month).first<{ activeImportId: string; finalizedAt: string | null }>();
  if (!period?.finalizedAt) throw new RetidosStoreError("Finalize a apuração antes de preencher as empresas do resumo.");
  const result = await env.DB.prepare("UPDATE retidos_entries SET company_name = ? WHERE import_id = ? AND invoice_key = ?")
    .bind(companyName, period.activeImportId, invoiceKey).run();
  if (!result.meta.changes) throw new RetidosStoreError("Nota fiscal não encontrada nesta apuração.");
}

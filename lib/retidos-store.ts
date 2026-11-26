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
  inssDctfAt: string | null;
};

export type RetidosGuide = { month: string; filename: string; csrfAmount: number; irrfAmount: number; verifiedAt: string };
export type RetidosIssGuide = { month: string; invoiceKey: string; filename: string; uploadedAt: string };

export type RetidosData = {
  periods: RetidosPeriod[];
  entries: RetidoEntry[];
  guides: RetidosGuide[];
  issGuides: RetidosIssGuide[];
  storageAvailable: boolean;
  scoped?: boolean;
};

export class RetidosStoreError extends Error {}

export async function getRetidosData(): Promise<RetidosData> {
  if (!env.DB) return { periods: [], entries: [], guides: [], issGuides: [], storageAvailable: false };
  try {
    const [periods, entries, guides, issGuides] = await Promise.all([
      env.DB.prepare("SELECT month, filename, imported_at AS importedAt, source_rows AS sourceRows, invoice_count AS invoiceCount, inss_rows AS inssRows, inss_amount AS inssAmount, finalized_at AS finalizedAt, inss_dctf_at AS inssDctfAt FROM retidos_periods ORDER BY month DESC").all<RetidosPeriod>(),
      env.DB.prepare("SELECT e.invoice_key AS invoiceKey, e.month, e.filial, e.fornecedor, e.loja, e.documento, e.serie, e.data_emissao AS dataEmissao, e.data_digitacao AS dataDigitacao, e.tributo, e.codigo, e.amount, e.company_name AS companyName, e.iss_city AS issCity, e.iss_completed_at AS issCompletedAt, e.iss_ignored_at AS issIgnoredAt FROM retidos_entries e JOIN retidos_periods p ON p.month = e.month AND p.active_import_id = e.import_id ORDER BY e.month DESC, e.filial, e.documento, e.tributo").all<RetidoEntry>(),
      env.DB.prepare("SELECT month, filename, csrf_amount AS csrfAmount, irrf_amount AS irrfAmount, verified_at AS verifiedAt FROM retidos_guides ORDER BY month DESC").all<RetidosGuide>(),
      env.DB.prepare("SELECT month, invoice_key AS invoiceKey, filename, uploaded_at AS uploadedAt FROM retidos_iss_guides ORDER BY month DESC").all<RetidosIssGuide>(),
    ]);
    return { periods: periods.results, entries: entries.results, guides: guides.results, issGuides: issGuides.results, storageAvailable: true };
  } catch (error) {
    console.error("Falha ao ler Retidos Federais:", error);
    return { periods: [], entries: [], guides: [], issGuides: [], storageAvailable: false };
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

export async function markInssDctf(month: string, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const period = await env.DB.prepare("SELECT finalized_at AS finalizedAt, inss_amount AS inssAmount FROM retidos_periods WHERE month = ?")
    .bind(month).first<{ finalizedAt: string | null; inssAmount: number }>();
  if (!period?.finalizedAt || period.inssAmount <= 0) throw new RetidosStoreError("Finalize a apuração com INSS antes de marcar a DCTF como entregue.");
  await env.DB.prepare("UPDATE retidos_periods SET inss_dctf_at = COALESCE(inss_dctf_at, ?), inss_dctf_by = COALESCE(inss_dctf_by, ?) WHERE month = ?")
    .bind(new Date().toISOString(), username, month).run();
}

export async function completeRetidoIss(month: string, invoiceKey: string, city: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const period = await env.DB.prepare("SELECT active_import_id AS activeImportId, finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
    .bind(month).first<{ activeImportId: string; finalizedAt: string | null }>();
  if (!period?.finalizedAt) throw new RetidosStoreError("Finalize a apuração antes de concluir o ISS.");
  const guide = await env.DB.prepare("SELECT invoice_key FROM retidos_iss_guides WHERE month = ? AND invoice_key = ?")
    .bind(month, invoiceKey).first();
  if (!guide) throw new RetidosStoreError("Anexe a guia de ISS desta nota antes de concluí-la.");
  const result = await env.DB.prepare("UPDATE retidos_entries SET iss_city = ?, iss_completed_at = COALESCE(iss_completed_at, ?) WHERE import_id = ? AND invoice_key = ? AND tributo = 'ISS' AND iss_ignored_at IS NULL")
    .bind(city, new Date().toISOString(), period.activeImportId, invoiceKey).run();
  if (!result.meta.changes) throw new RetidosStoreError("Linha de ISS não encontrada ou já ignorada nesta apuração.");
}

export async function setRetidoIssIgnored(month: string, invoiceKey: string, ignored: boolean, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const period = await env.DB.prepare("SELECT active_import_id AS activeImportId, finalized_at AS finalizedAt FROM retidos_periods WHERE month = ?")
    .bind(month).first<{ activeImportId: string; finalizedAt: string | null }>();
  if (!period?.finalizedAt) throw new RetidosStoreError("Finalize a apuração antes de alterar o ISS.");
  const result = await env.DB.prepare("UPDATE retidos_entries SET iss_ignored_at = ?, iss_ignored_by = ?, iss_completed_at = NULL WHERE import_id = ? AND invoice_key = ? AND tributo = 'ISS'")
    .bind(ignored ? new Date().toISOString() : null, ignored ? username : null, period.activeImportId, invoiceKey).run();
  if (!result.meta.changes) throw new RetidosStoreError("Linha de ISS não encontrada nesta apuração.");
}

export async function saveRetidoIssGuide(month: string, invoiceKey: string, objectKey: string, filename: string, username: string): Promise<string | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const previous = await env.DB.prepare("SELECT object_key AS objectKey FROM retidos_iss_guides WHERE invoice_key = ?")
    .bind(invoiceKey).first<{ objectKey: string }>();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO retidos_iss_guides (invoice_key, month, object_key, filename, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(invoice_key) DO UPDATE SET object_key=excluded.object_key, filename=excluded.filename, uploaded_at=excluded.uploaded_at, uploaded_by=excluded.uploaded_by")
      .bind(invoiceKey, month, objectKey, filename, new Date().toISOString(), username),
    env.DB.prepare("UPDATE retidos_entries SET iss_completed_at = NULL WHERE month = ? AND invoice_key = ? AND tributo = 'ISS'")
      .bind(month, invoiceKey),
  ]);
  return previous?.objectKey ?? null;
}

export async function saveRetidosGuide(month: string, objectKey: string, filename: string, csrfAmount: number, irrfAmount: number, username: string): Promise<string | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const previous = await env.DB.prepare("SELECT object_key AS objectKey FROM retidos_guides WHERE month = ?")
    .bind(month).first<{ objectKey: string }>();
  const now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO retidos_guides (month, object_key, filename, csrf_amount, irrf_amount, verified_at, verified_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET object_key=excluded.object_key, filename=excluded.filename, csrf_amount=excluded.csrf_amount, irrf_amount=excluded.irrf_amount, verified_at=excluded.verified_at, verified_by=excluded.verified_by")
    .bind(month, objectKey, filename, csrfAmount, irrfAmount, now, username).run();
  return previous?.objectKey ?? null;
}

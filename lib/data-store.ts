import { env } from "cloudflare:workers";
import seed from "@/data/seed.json";
import type { Cancellation } from "@/lib/dashboard";
import type { FiscalSummary } from "@/lib/parse-unified-sft";

export const branches = seed.branches as Record<string, string>;

export type ImportLog = {
  id: string;
  filename: string;
  uploadedAt: string;
  sourceRows: number;
  documents: number;
  inserted: number;
  updated: number;
};

export async function getMergedRecords(): Promise<{
  records: Cancellation[];
  storageAvailable: boolean;
}> {
  if (!env.DB) return { records: [], storageAvailable: false };
  try {
    const state = await env.DB.prepare(
      "SELECT value FROM site_state WHERE key = 'data_cleared' LIMIT 1",
    ).first<{ value: string }>();
    const merged = new Map<string, Cancellation>(
      state?.value === "1" ? [] : (seed.records as Cancellation[]).map((record) => [record.chave, record]),
    );
    const result = await env.DB.prepare("SELECT payload FROM uploaded_documents").all<{
      payload: string;
    }>();
    for (const row of result.results) {
      const record = JSON.parse(row.payload) as Cancellation;
      merged.set(record.chave, record);
    }
    return { records: [...merged.values()], storageAvailable: true };
  } catch (error) {
    console.error("Não foi possível ler os documentos enviados:", error);
    return { records: [], storageAvailable: false };
  }
}

export async function clearCancellationData(): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM uploaded_documents"),
    env.DB.prepare("DELETE FROM imports"),
    env.DB.prepare(
      "INSERT INTO site_state (key, value) VALUES ('data_cleared', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
    ),
  ]);
}

export async function getRecentImports(): Promise<ImportLog[]> {
  if (!env.DB) return [];
  try {
    const result = await env.DB.prepare(
      "SELECT id, filename, uploaded_at AS uploadedAt, source_rows AS sourceRows, documents, inserted, updated FROM imports ORDER BY uploaded_at DESC LIMIT 8",
    ).all<ImportLog>();
    return result.results;
  } catch (error) {
    console.error("Não foi possível ler o histórico de importações:", error);
    return [];
  }
}

export async function saveImport(
  records: Cancellation[],
  info: Omit<ImportLog, "id" | "uploadedAt"> & { uploadedBy: string },
): Promise<ImportLog> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const uploadedAt = new Date().toISOString();
  const id = crypto.randomUUID();
  const statements = records.map((record) =>
    env.DB!.prepare(
      "INSERT INTO uploaded_documents (key, payload, source_filename, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload, source_filename=excluded.source_filename, updated_at=excluded.updated_at",
    ).bind(record.chave, JSON.stringify(record), info.filename, uploadedAt),
  );
  statements.push(
    env.DB.prepare(
      "INSERT INTO imports (id, filename, uploaded_at, source_rows, documents, inserted, updated, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      id,
      info.filename,
      uploadedAt,
      info.sourceRows,
      info.documents,
      info.inserted,
      info.updated,
      info.uploadedBy,
    ),
  );
  await env.DB.batch(statements);
  return {
    id,
    filename: info.filename,
    uploadedAt,
    sourceRows: info.sourceRows,
    documents: info.documents,
    inserted: info.inserted,
    updated: info.updated,
  };
}

export type FiscalPeriod = { month: string; filename: string; importedAt: string; rows: number };
export type FiscalBalance = { month: string; filial: string; amount: number };

export async function getFiscalData(): Promise<{
  summaries: FiscalSummary[];
  periods: FiscalPeriod[];
  balances: FiscalBalance[];
  storageAvailable: boolean;
}> {
  if (!env.DB) return { summaries: [], periods: [], balances: [], storageAvailable: false };
  try {
    const [summaryRows, periodRows, balanceRows] = await Promise.all([
      env.DB.prepare("SELECT month, filial, direction, cfop, lines, accounting, icms_base AS icmsBase, icms, icms_exempt AS icmsExempt, icms_other AS icmsOther, icms_complement AS icmsComplement, ipi_base AS ipiBase, ipi FROM fiscal_summaries ORDER BY month DESC, filial, direction, cfop").all<FiscalSummary>(),
      env.DB.prepare("SELECT month, filename, imported_at AS importedAt, rows FROM fiscal_periods ORDER BY month DESC").all<FiscalPeriod>(),
      env.DB.prepare("SELECT month, filial, amount FROM fiscal_balances").all<FiscalBalance>(),
    ]);
    return { summaries: summaryRows.results, periods: periodRows.results, balances: balanceRows.results, storageAvailable: true };
  } catch (error) {
    console.error("Não foi possível ler a apuração fiscal:", error);
    return { summaries: [], periods: [], balances: [], storageAvailable: false };
  }
}

export async function saveFiscalBalance(month: string, filial: string, amount: number, user: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare(
    "INSERT INTO fiscal_balances (key, month, filial, amount, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount, updated_at=excluded.updated_at, updated_by=excluded.updated_by",
  ).bind(`${month}|${filial}`, month, filial, amount, new Date().toISOString(), user).run();
}

export async function saveUnifiedImport(
  records: Cancellation[],
  fiscal: FiscalSummary[],
  fiscalMonth: string | null,
  fiscalRows: number,
  info: Omit<ImportLog, "id" | "uploadedAt"> & { uploadedBy: string },
): Promise<ImportLog> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const uploadedAt = new Date().toISOString();
  const id = crypto.randomUUID();
  const statements = records.map((record) => env.DB!.prepare(
    "INSERT INTO uploaded_documents (key, payload, source_filename, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload, source_filename=excluded.source_filename, updated_at=excluded.updated_at",
  ).bind(record.chave, JSON.stringify(record), info.filename, uploadedAt));
  if (fiscalMonth) {
    // A SFT mensal é uma fotografia completa: substitui apenas a apuração daquele mês.
    statements.push(env.DB.prepare("DELETE FROM fiscal_summaries WHERE month = ?").bind(fiscalMonth));
    for (const row of fiscal) {
      statements.push(env.DB.prepare(
        "INSERT INTO fiscal_summaries (key, month, filial, direction, cfop, lines, accounting, icms_base, icms, icms_exempt, icms_other, icms_complement, ipi_base, ipi) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(`${row.month}|${row.filial}|${row.direction}|${row.cfop}`, row.month, row.filial, row.direction, row.cfop, row.lines, row.accounting, row.icmsBase, row.icms, row.icmsExempt, row.icmsOther, row.icmsComplement, row.ipiBase, row.ipi));
    }
    statements.push(env.DB.prepare(
      "INSERT INTO fiscal_periods (month, filename, imported_at, rows) VALUES (?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET filename=excluded.filename, imported_at=excluded.imported_at, rows=excluded.rows",
    ).bind(fiscalMonth, info.filename, uploadedAt, fiscalRows));
  }
  statements.push(env.DB.prepare(
    "INSERT INTO imports (id, filename, uploaded_at, source_rows, documents, inserted, updated, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, info.filename, uploadedAt, info.sourceRows, info.documents, info.inserted, info.updated, info.uploadedBy));
  await env.DB.batch(statements);
  return { id, filename: info.filename, uploadedAt, sourceRows: info.sourceRows, documents: info.documents, inserted: info.inserted, updated: info.updated };
}

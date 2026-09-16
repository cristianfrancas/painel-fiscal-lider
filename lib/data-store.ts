import { env } from "cloudflare:workers";
import seed from "@/data/seed.json";
import type { Cancellation } from "@/lib/dashboard";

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

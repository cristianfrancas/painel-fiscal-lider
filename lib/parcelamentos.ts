import { env } from "cloudflare:workers";
import { SEED_PARCELAMENTOS, type ParcelamentoAttachment, type ParcelamentoRow, type ParcelamentosData } from "@/lib/parcelamentos-model";

export async function getParcelamentosData(): Promise<ParcelamentosData> {
  if (!env.DB) return { rows: SEED_PARCELAMENTOS, attachments: [], storageAvailable: false };
  try {
    const [saved, attachments] = await Promise.all([
      env.DB.prepare("SELECT id, month, agency, branch, reference, installment, due_date AS dueDate, principal, interest, fine, status, guide_url AS guideUrl FROM parcelamentos ORDER BY month DESC, due_date, branch, reference").all<Omit<ParcelamentoRow, "source">>(),
      env.DB.prepare("SELECT key, row_id AS rowId, kind, object_key AS objectKey, filename, mime_type AS mimeType, size, uploaded_at AS uploadedAt, uploaded_by AS uploadedBy FROM parcelamento_attachments").all<ParcelamentoAttachment>(),
    ]);
    return { rows: [...SEED_PARCELAMENTOS, ...saved.results.map((row) => ({ ...row, source: "cadastro" as const }))], attachments: attachments.results, storageAvailable: true };
  } catch (error) {
    console.error("Falha ao ler Parcelamentos:", error);
    return { rows: SEED_PARCELAMENTOS, attachments: [], storageAvailable: false };
  }
}

export async function saveParcelamento(row: ParcelamentoRow, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("INSERT INTO parcelamentos (id, month, agency, branch, reference, installment, due_date, principal, interest, fine, status, guide_url, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.month, row.agency, row.branch, row.reference, row.installment, row.dueDate, row.principal, row.interest, row.fine, row.status, row.guideUrl, new Date().toISOString(), username).run();
}

export async function getParcelamentoRow(id: string): Promise<ParcelamentoRow | null> {
  const seed = SEED_PARCELAMENTOS.find((row) => row.id === id);
  if (seed) return seed;
  if (!env.DB) return null;
  const row = await env.DB.prepare("SELECT id, month, agency, branch, reference, installment, due_date AS dueDate, principal, interest, fine, status, guide_url AS guideUrl FROM parcelamentos WHERE id = ?")
    .bind(id).first<Omit<ParcelamentoRow, "source">>();
  return row ? { ...row, source: "cadastro" } : null;
}

export async function getParcelamentoAttachment(rowId: string, kind: "guide" | "finance"): Promise<ParcelamentoAttachment | null> {
  if (!env.DB) return null;
  return env.DB.prepare("SELECT key, row_id AS rowId, kind, object_key AS objectKey, filename, mime_type AS mimeType, size, uploaded_at AS uploadedAt, uploaded_by AS uploadedBy FROM parcelamento_attachments WHERE key = ?")
    .bind(`${rowId}|${kind}`).first<ParcelamentoAttachment>();
}

export async function saveParcelamentoAttachment(attachment: ParcelamentoAttachment): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("INSERT INTO parcelamento_attachments (key, row_id, kind, object_key, filename, mime_type, size, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET object_key=excluded.object_key, filename=excluded.filename, mime_type=excluded.mime_type, size=excluded.size, uploaded_at=excluded.uploaded_at, uploaded_by=excluded.uploaded_by")
    .bind(attachment.key, attachment.rowId, attachment.kind, attachment.objectKey, attachment.filename, attachment.mimeType, attachment.size, attachment.uploadedAt, attachment.uploadedBy).run();
}

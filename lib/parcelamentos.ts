import { env } from "cloudflare:workers";
import { normalizeParcelamentoBranch, OCTOBER_ESTIMATES, SEED_PARCELAMENTOS, type ParcelamentoAttachment, type ParcelamentoRow, type ParcelamentosData } from "@/lib/parcelamentos-model";

function savedRow(row: ParcelamentoRow): ParcelamentoRow {
  return { ...row, branch: normalizeParcelamentoBranch(row.branch), source: row.source === "cadastro" && row.id.startsWith("prev-2026-10-") ? "ajustado" : row.source };
}

export async function getParcelamentosData(): Promise<ParcelamentosData> {
  const baseline = [...SEED_PARCELAMENTOS, ...OCTOBER_ESTIMATES];
  if (!env.DB) return { rows: baseline, attachments: [], closedMonths: [], storageAvailable: false };
  try {
    const [saved, attachments, closures] = await Promise.all([
      env.DB.prepare("SELECT id, month, agency, branch, reference, installment, due_date AS dueDate, principal, interest, fine, guide_total AS guideTotal, guide_total_source AS guideTotalSource, status, guide_url AS guideUrl, source FROM parcelamentos ORDER BY month DESC, due_date, branch, reference").all<ParcelamentoRow>(),
      env.DB.prepare("SELECT key, row_id AS rowId, kind, object_key AS objectKey, filename, mime_type AS mimeType, size, uploaded_at AS uploadedAt, uploaded_by AS uploadedBy FROM parcelamento_attachments").all<ParcelamentoAttachment>(),
      env.DB.prepare("SELECT month FROM parcelamento_month_closures").all<{ month: string }>(),
    ]);
    const rows = new Map<string, ParcelamentoRow>(baseline.map((row) => [row.id, row]));
    for (const row of saved.results) rows.set(row.id, savedRow(row));
    return { rows: [...rows.values()], attachments: attachments.results, closedMonths: closures.results.map((item) => item.month), storageAvailable: true };
  } catch (error) {
    console.error("Falha ao ler Parcelamentos:", error);
    return { rows: baseline, attachments: [], closedMonths: [], storageAvailable: false };
  }
}

export async function saveParcelamento(row: ParcelamentoRow, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("INSERT INTO parcelamentos (id, month, agency, branch, reference, installment, due_date, principal, interest, fine, status, guide_url, source, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.month, row.agency, normalizeParcelamentoBranch(row.branch), row.reference, row.installment, row.dueDate, row.principal, row.interest, row.fine, row.status, row.guideUrl, row.source, new Date().toISOString(), username).run();
}

export async function confirmParcelamentoEstimate(row: ParcelamentoRow, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("INSERT INTO parcelamentos (id, month, agency, branch, reference, installment, due_date, principal, interest, fine, status, guide_url, source, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ajustado', ?, ?) ON CONFLICT(id) DO UPDATE SET due_date=excluded.due_date, principal=excluded.principal, interest=excluded.interest, fine=excluded.fine, status=excluded.status, source='ajustado', created_at=excluded.created_at, created_by=excluded.created_by")
    .bind(row.id, row.month, row.agency, normalizeParcelamentoBranch(row.branch), row.reference, row.installment, row.dueDate, row.principal, row.interest, row.fine, row.status, row.guideUrl, new Date().toISOString(), username).run();
}

export async function finalizeParcelamentoMonth(month: string, nextMonth: string, forecasts: ParcelamentoRow[], username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO parcelamento_month_closures (month, closed_at, closed_by, next_month) VALUES (?, ?, ?, ?)").bind(month, now, username, nextMonth),
    ...forecasts.map((row) => env.DB!.prepare("INSERT INTO parcelamentos (id, month, agency, branch, reference, installment, due_date, principal, interest, fine, status, guide_url, source, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'estimativa', ?, ?) ON CONFLICT(id) DO NOTHING")
      .bind(row.id, row.month, row.agency, normalizeParcelamentoBranch(row.branch), row.reference, row.installment, row.dueDate, row.principal, row.interest, row.fine, row.status, row.guideUrl, now, username)),
  ]);
}

export async function getParcelamentoRow(id: string): Promise<ParcelamentoRow | null> {
  if (env.DB) {
    const row = await env.DB.prepare("SELECT id, month, agency, branch, reference, installment, due_date AS dueDate, principal, interest, fine, guide_total AS guideTotal, guide_total_source AS guideTotalSource, status, guide_url AS guideUrl, source FROM parcelamentos WHERE id = ?")
      .bind(id).first<ParcelamentoRow>();
    if (row) return savedRow(row);
  }
  return [...SEED_PARCELAMENTOS, ...OCTOBER_ESTIMATES].find((row) => row.id === id) ?? null;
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

export async function saveParcelamentoGuide(row: ParcelamentoRow, attachment: ParcelamentoAttachment, amount: number, source: "pdf" | "informado", username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO parcelamentos (id, month, agency, branch, reference, installment, due_date, principal, interest, fine, guide_total, guide_total_source, status, guide_url, source, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET guide_total=excluded.guide_total, guide_total_source=excluded.guide_total_source")
      .bind(row.id, row.month, row.agency, row.branch, row.reference, row.installment, row.dueDate, row.principal, row.interest, row.fine, amount, source, row.status, row.guideUrl, row.source, new Date().toISOString(), username),
    env.DB.prepare("INSERT INTO parcelamento_attachments (key, row_id, kind, object_key, filename, mime_type, size, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET object_key=excluded.object_key, filename=excluded.filename, mime_type=excluded.mime_type, size=excluded.size, uploaded_at=excluded.uploaded_at, uploaded_by=excluded.uploaded_by")
      .bind(attachment.key, attachment.rowId, attachment.kind, attachment.objectKey, attachment.filename, attachment.mimeType, attachment.size, attachment.uploadedAt, attachment.uploadedBy),
  ]);
}

export async function saveParcelamentoGuideGroup(rows: ParcelamentoRow[], attachment: ParcelamentoAttachment, amounts: number[], username: string): Promise<void> {
  if (!env.DB || rows.length !== 2 || amounts.length !== 2 || rows[0].id !== attachment.rowId) throw new Error("Grupo de guias inválido.");
  const now = new Date().toISOString();
  const statements = rows.map((row, index) => env.DB!.prepare("INSERT INTO parcelamentos (id, month, agency, branch, reference, installment, due_date, principal, interest, fine, guide_total, guide_total_source, status, guide_url, source, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pdf', ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET guide_total=excluded.guide_total, guide_total_source=excluded.guide_total_source")
    .bind(row.id, row.month, row.agency, row.branch, row.reference, row.installment, row.dueDate, row.principal, row.interest, row.fine, amounts[index], row.status, row.guideUrl, row.source, now, username));
  statements.push(env.DB.prepare("INSERT INTO parcelamento_attachments (key, row_id, kind, object_key, filename, mime_type, size, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET object_key=excluded.object_key, filename=excluded.filename, mime_type=excluded.mime_type, size=excluded.size, uploaded_at=excluded.uploaded_at, uploaded_by=excluded.uploaded_by")
    .bind(attachment.key, attachment.rowId, attachment.kind, attachment.objectKey, attachment.filename, attachment.mimeType, attachment.size, attachment.uploadedAt, attachment.uploadedBy));
  await env.DB.batch(statements);
}

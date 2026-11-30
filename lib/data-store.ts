import { env } from "cloudflare:workers";
import seed from "@/data/seed.json";
import { isActiveCancellation, type Cancellation } from "@/lib/dashboard";
import type { FiscalLine, FiscalSummary } from "@/lib/parse-unified-sft";
import { consolidateModalityErrors, type ModalityError, type SeriesRLine } from "@/lib/modality-errors";
import { getCfopAlert, type CfopAlert } from "@/lib/cfop-alerts";
import { agendaGroupClosedAt, agendaGroupForState, branchStates, carriedFiscalBalances, type AgendaAttachment, type AgendaAttachmentKind, type AgendaGroup, type AgendaPeriod, type AgendaStep } from "@/lib/fiscal-agenda";
import type { NfeKeyRecord } from "@/lib/nfe-keys";
import { sd2LookupKey, type Sd2ImportInfo, type Sd2OrderContext, type Sd2OrderRecord } from "@/lib/sd2-orders";
import type { ModalityOrderSnapshot } from "@/lib/modality-order-api";
import { datedDocumentIdentity, type TransferDocument } from "@/lib/transfers";

export const branches: Record<string, string> = {
  ...seed.branches,
  "0112": "LONDRINA",
};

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

export async function getTransferCancellationRecords(): Promise<{
  records: Pick<Cancellation, "filial" | "serie" | "documento" | "dataEmissao" | "dataCancelamento" | "chaveNfe">[];
  storageAvailable: boolean;
}> {
  if (!env.DB) return { records: [], storageAvailable: false };
  try {
    const [state, uploaded] = await Promise.all([
      env.DB.prepare("SELECT value FROM site_state WHERE key = 'data_cleared' LIMIT 1").first<{ value: string }>(),
      env.DB.prepare(`SELECT key,
        json_extract(payload, '$.filial') AS filial,
        json_extract(payload, '$.serie') AS serie,
        json_extract(payload, '$.documento') AS documento,
        json_extract(payload, '$.dataEmissao') AS dataEmissao,
        json_extract(payload, '$.dataCancelamento') AS dataCancelamento,
        json_extract(payload, '$.chaveNfe') AS chaveNfe
        FROM uploaded_documents`).all<Pick<Cancellation, "filial" | "serie" | "documento" | "dataEmissao" | "dataCancelamento" | "chaveNfe"> & { key: string }>(),
    ]);
    const merged = new Map<string, Pick<Cancellation, "filial" | "serie" | "documento" | "dataEmissao" | "dataCancelamento" | "chaveNfe">>(
      state?.value === "1" ? [] : (seed.records as Cancellation[]).map((record) => [record.chave, record]),
    );
    for (const row of uploaded.results) merged.set(row.key, row);
    return { records: [...merged.values()].filter((record) => Boolean(record.dataCancelamento)), storageAvailable: true };
  } catch (error) {
    console.error("Não foi possível ler os cancelamentos das transferências:", error);
    return { records: [], storageAvailable: false };
  }
}

export type CancellationExclusion = {
  key: string;
  record: Pick<Cancellation, "filial" | "nomeFilial" | "documento" | "serie" | "dataCancelamento">;
  excludedAt: string;
};

export async function getCancellationView(): Promise<{
  records: Cancellation[];
  exclusions: CancellationExclusion[];
  storageAvailable: boolean;
}> {
  const merged = await getMergedRecords();
  if (!merged.storageAvailable || !env.DB) return { records: [], exclusions: [], storageAvailable: false };
  try {
    const result = await env.DB.prepare("SELECT key, payload, excluded_at AS excludedAt FROM cancellation_exclusions ORDER BY excluded_at DESC")
      .all<{ key: string; payload: string; excludedAt: string }>();
    const keys = new Set(result.results.map((row) => row.key));
    return {
      records: merged.records.filter((record) => !keys.has(record.chave)),
      exclusions: result.results.map((row) => ({ key: row.key, record: JSON.parse(row.payload) as CancellationExclusion["record"], excludedAt: row.excludedAt })),
      storageAvailable: true,
    };
  } catch (error) {
    console.error("Não foi possível ler as exclusões de cancelamentos:", error);
    return { records: [], exclusions: [], storageAvailable: false };
  }
}

export async function excludeCancellation(key: string, user: string): Promise<boolean> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const merged = await getMergedRecords();
  if (!merged.storageAvailable) throw new Error("Base de cancelamentos indisponível.");
  const record = merged.records.find((item) => item.chave === key && isActiveCancellation(item));
  if (!record) return false;
  await env.DB.prepare("INSERT INTO cancellation_exclusions (key, payload, excluded_at, excluded_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO NOTHING")
    .bind(key, JSON.stringify({ filial: record.filial, nomeFilial: record.nomeFilial, documento: record.documento, serie: record.serie, dataCancelamento: record.dataCancelamento }), new Date().toISOString(), user).run();
  return true;
}

export async function restoreCancellation(key: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("DELETE FROM cancellation_exclusions WHERE key = ?").bind(key).run();
}

export async function clearCancellationData(): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM uploaded_documents"),
    env.DB.prepare("DELETE FROM imports"),
    env.DB.prepare("DELETE FROM cancellation_exclusions"),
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
export type FiscalBalance = { month: string; filial: string; amount: number; source?: "automatic"; previousMonth?: string };
export type SpedResult = { month: string; filial: string; payable: number; credit: number; cnpj: string; filename: string; objectKey: string | null; importedAt: string };
export type ReviewedFiscalLine = FiscalLine & { cfopAlert: CfopAlert | null; cfopConfirmed: boolean };
export type FiscalLinePage = { rows: ReviewedFiscalLine[]; total: number; pendingAlerts: number; monthPendingAlerts: number; page: number; pageSize: number; pages: number; available: boolean };
export type ModalityPeriod = { month: string; filename: string; importedAt: string; rows: number };
export type ModalityData = { alerts: ModalityError[]; periods: ModalityPeriod[]; sd2: Sd2OrderContext; storageAvailable: boolean };

export type StoredAgendaAttachment = AgendaAttachment & { objectKey: string; uploadedBy: string };

export async function getAgendaData(): Promise<{ closures: AgendaPeriod[]; steps: AgendaStep[]; attachments: AgendaAttachment[]; storageAvailable: boolean }> {
  if (!env.DB) return { closures: [], steps: [], attachments: [], storageAvailable: false };
  try {
    const [closureRows, stepRows, attachmentRows] = await Promise.all([
      env.DB.prepare("SELECT month, closed_at AS closedAt, closed_by AS closedBy, scsp_closed_at AS scspClosedAt, prrs_closed_at AS prrsClosedAt FROM agenda_periods ORDER BY month DESC").all<AgendaPeriod>(),
      env.DB.prepare("SELECT month, filial, apuracao_at AS apuracaoAt, guide_at AS guideAt, finance_at AS financeAt, receipt_verified_at AS receiptVerifiedAt FROM agenda_steps ORDER BY month DESC, filial").all<AgendaStep>(),
      env.DB.prepare("SELECT month, filial, kind, filename, mime_type AS mimeType, size, uploaded_at AS uploadedAt, validated_amount AS validatedAmount, amount_source AS amountSource FROM agenda_attachments ORDER BY month DESC, filial").all<AgendaAttachment>(),
    ]);
    return { closures: closureRows.results, steps: stepRows.results, attachments: attachmentRows.results, storageAvailable: true };
  } catch (error) {
    console.error("Não foi possível ler a agenda fiscal:", error);
    return { closures: [], steps: [], attachments: [], storageAvailable: false };
  }
}

export async function getAgendaAttachment(month: string, filial: string, kind: AgendaAttachmentKind): Promise<StoredAgendaAttachment | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  return env.DB.prepare("SELECT month, filial, kind, object_key AS objectKey, filename, mime_type AS mimeType, size, uploaded_at AS uploadedAt, uploaded_by AS uploadedBy, validated_amount AS validatedAmount, amount_source AS amountSource FROM agenda_attachments WHERE key = ?")
    .bind(`${month}|${filial}|${kind}`).first<StoredAgendaAttachment>();
}

export async function saveAgendaAttachment(attachment: StoredAgendaAttachment): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO agenda_attachments (key, month, filial, kind, object_key, filename, mime_type, size, uploaded_at, uploaded_by, validated_amount, amount_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET object_key=excluded.object_key, filename=excluded.filename, mime_type=excluded.mime_type, size=excluded.size, uploaded_at=excluded.uploaded_at, uploaded_by=excluded.uploaded_by, validated_amount=excluded.validated_amount, amount_source=excluded.amount_source")
      .bind(`${attachment.month}|${attachment.filial}|${attachment.kind}`, attachment.month, attachment.filial, attachment.kind, attachment.objectKey, attachment.filename, attachment.mimeType, attachment.size, attachment.uploadedAt, attachment.uploadedBy, attachment.validatedAmount, attachment.amountSource),
    env.DB.prepare("UPDATE agenda_steps SET finance_at = NULL WHERE key = ?")
      .bind(`${attachment.month}|${attachment.filial}`),
  ]);
}

export async function closeAgendaGroup(month: string, group: AgendaGroup, user: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const existing = await env.DB.prepare("SELECT month, closed_at AS closedAt, closed_by AS closedBy, scsp_closed_at AS scspClosedAt, prrs_closed_at AS prrsClosedAt FROM agenda_periods WHERE month = ?")
    .bind(month).first<AgendaPeriod>();
  const now = new Date().toISOString();
  const scspClosedAt = (existing && agendaGroupClosedAt(month, "SC_SP", [existing])) || (group === "SC_SP" ? now : null);
  const prrsClosedAt = (existing && agendaGroupClosedAt(month, "PR_RS", [existing])) || (group === "PR_RS" ? now : null);
  await env.DB.prepare("INSERT INTO agenda_periods (month, closed_at, closed_by, scsp_closed_at, prrs_closed_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET scsp_closed_at = COALESCE(agenda_periods.scsp_closed_at, excluded.scsp_closed_at), prrs_closed_at = COALESCE(agenda_periods.prrs_closed_at, excluded.prrs_closed_at)")
    .bind(month, existing?.closedAt ?? now, existing?.closedBy ?? user, scspClosedAt, prrsClosedAt).run();
}

export async function completeAgendaStep(month: string, filial: string, step: "apuracao" | "guide" | "finance" | "receipt"): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const now = new Date().toISOString();
  if (step === "apuracao") {
    await env.DB.prepare("INSERT INTO agenda_steps (key, month, filial, apuracao_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET apuracao_at = excluded.apuracao_at")
      .bind(`${month}|${filial}`, month, filial, now).run();
  } else {
    const column = step === "guide" ? "guide_at" : step === "finance" ? "finance_at" : "receipt_verified_at";
    await env.DB.prepare(`UPDATE agenda_steps SET ${column} = ? WHERE key = ?`)
      .bind(now, `${month}|${filial}`).run();
  }
}

export async function getFiscalData(): Promise<{
  summaries: FiscalSummary[];
  periods: FiscalPeriod[];
  balances: FiscalBalance[];
  spedResults: SpedResult[];
  storageAvailable: boolean;
}> {
  if (!env.DB) return { summaries: [], periods: [], balances: [], spedResults: [], storageAvailable: false };
  try {
    const [summaryRows, periodRows, balanceRows, spedRows] = await Promise.all([
      env.DB.prepare("SELECT month, filial, direction, cfop, lines, accounting, icms_base AS icmsBase, icms, icms_exempt AS icmsExempt, icms_other AS icmsOther, icms_complement AS icmsComplement, ipi_base AS ipiBase, ipi FROM fiscal_summaries ORDER BY month DESC, filial, direction, cfop").all<FiscalSummary>(),
      env.DB.prepare("SELECT month, filename, imported_at AS importedAt, rows FROM fiscal_periods ORDER BY month DESC").all<FiscalPeriod>(),
      env.DB.prepare("SELECT month, filial, amount FROM fiscal_balances").all<FiscalBalance>(),
      env.DB.prepare("SELECT month, filial, payable, credit, cnpj, filename, object_key AS objectKey, imported_at AS importedAt FROM sped_results ORDER BY month DESC, filial").all<SpedResult>(),
    ]);
    return { summaries: summaryRows.results, periods: periodRows.results, balances: carriedFiscalBalances(periodRows.results, summaryRows.results, balanceRows.results), spedResults: spedRows.results, storageAvailable: true };
  } catch (error) {
    console.error("Não foi possível ler a apuração fiscal:", error);
    return { summaries: [], periods: [], balances: [], spedResults: [], storageAvailable: false };
  }
}

export async function getModalityData(): Promise<ModalityData> {
  if (!env.DB) return { alerts: [], periods: [], sd2: { import: null, apiUpdatedAt: null, apiFailures: [], ordersByDocument: {}, sellersByDocument: {} }, storageAvailable: false };
  try {
    const [chunks, periodRows] = await Promise.all([
      env.DB.prepare("SELECT month, payload FROM series_r_line_chunks ORDER BY month DESC, chunk_index")
        .all<{ month: string; payload: string }>(),
      env.DB.prepare("SELECT month, filename, imported_at AS importedAt, rows FROM series_r_periods ORDER BY month DESC")
        .all<ModalityPeriod>(),
    ]);
    const lines: SeriesRLine[] = [];
    for (const chunk of chunks.results) {
      const parsed = JSON.parse(chunk.payload) as unknown;
      if (!Array.isArray(parsed)) throw new Error("Bloco de série R inválido.");
      lines.push(...parsed as SeriesRLine[]);
    }
    const alerts = consolidateModalityErrors(lines);
    return { alerts, periods: periodRows.results, sd2: await getSd2OrderContext(alerts), storageAvailable: true };
  } catch (error) {
    console.error("Não foi possível ler os alertas de modalidade:", error);
    return { alerts: [], periods: [], sd2: { import: null, apiUpdatedAt: null, apiFailures: [], ordersByDocument: {}, sellersByDocument: {} }, storageAvailable: false };
  }
}

async function getSd2OrderContext(alerts: ModalityError[]): Promise<Sd2OrderContext> {
  if (!env.DB) return { import: null, apiUpdatedAt: null, apiFailures: [], ordersByDocument: {}, sellersByDocument: {} };
  const state = await env.DB.prepare("SELECT value FROM site_state WHERE key = 'sd2_active_import' LIMIT 1")
    .first<{ value: string }>();
  const info = state?.value ? JSON.parse(state.value) as Sd2ImportInfo : null;
  if (info && !info.importId) throw new Error("Importação ativa da SD2 inválida.");
  const lookupKeys = [...new Set(alerts.map((alert) => sd2LookupKey(alert.filial, alert.serie, alert.documento)))];
  const orders = new Map<string, Set<string>>();
  for (let index = 0; info && index < lookupKeys.length; index += 80) {
    const chunk = lookupKeys.slice(index, index + 80);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(", ");
    const result = await env.DB.prepare(
      `SELECT lookup_key AS lookupKey, pedido FROM sd2_orders WHERE import_id = ? AND lookup_key IN (${placeholders})`,
    ).bind(info.importId, ...chunk).all<{ lookupKey: string; pedido: string }>();
    for (const row of result.results) {
      const values = orders.get(row.lookupKey) ?? new Set<string>();
      values.add(row.pedido);
      orders.set(row.lookupKey, values);
    }
  }
  const ordersByDocument: Record<string, string[]> = Object.fromEntries([...orders.entries()].map(([key, values]) => [key, [...values].sort()]));
  const sellersByDocument: Sd2OrderContext["sellersByDocument"] = {};
  const snapshotKeys = [...new Set(alerts.map((alert) => `sd2_api:${alert.month}:${alert.filial}`))];
  let apiUpdatedAt: string | null = null;
  const apiFailures: string[] = [];
  for (let index = 0; index < snapshotKeys.length; index += 80) {
    const chunk = snapshotKeys.slice(index, index + 80);
    const placeholders = chunk.map(() => "?").join(", ");
    const result = await env.DB.prepare(`SELECT key, value FROM site_state WHERE key IN (${placeholders})`)
      .bind(...chunk).all<{ key: string; value: string }>();
    for (const row of result.results) {
      const snapshot = JSON.parse(row.value) as ModalityOrderSnapshot;
      if (row.key !== `sd2_api:${snapshot.month}:${snapshot.branch}` || !snapshot.ordersByDocument || !Array.isArray(snapshot.failures)) continue;
      if (!apiUpdatedAt || snapshot.updatedAt > apiUpdatedAt) apiUpdatedAt = snapshot.updatedAt;
      for (const [key, values] of Object.entries(snapshot.ordersByDocument)) {
        if (key.startsWith(`${snapshot.branch}|R|`) && lookupKeys.includes(key) && Array.isArray(values) && values.length) {
          ordersByDocument[key] = values.filter((value) => typeof value === "string").sort();
        }
      }
      for (const [key, values] of Object.entries(snapshot.sellersByDocument ?? {})) {
        if (key.startsWith(`${snapshot.branch}|R|`) && lookupKeys.includes(key) && Array.isArray(values)) {
          sellersByDocument[key] = values.filter((value) => value && typeof value.code === "string" && typeof value.name === "string");
        }
      }
      apiFailures.push(...snapshot.failures.map((invoice) => `${snapshot.branch}/${invoice}`));
    }
  }
  return { import: info, apiUpdatedAt, apiFailures, ordersByDocument, sellersByDocument };
}

export async function saveSd2Orders(
  rows: Sd2OrderRecord[],
  info: Omit<Sd2ImportInfo, "importId" | "importedAt" | "records">,
): Promise<Sd2ImportInfo> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const importId = crypto.randomUUID();
  const importedAt = new Date().toISOString();
  for (let index = 0; index < rows.length; index += 80) {
    await env.DB.batch(rows.slice(index, index + 80).map((row) => env.DB!.prepare(
      "INSERT INTO sd2_orders (key, import_id, lookup_key, filial, serie, numero, pedido, source_filename, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(`${importId}|${row.key}`, importId, row.lookupKey, row.filial, row.serie, row.numero, row.pedido, info.filename, importedAt)));
  }
  const saved: Sd2ImportInfo = { ...info, importId, importedAt, records: rows.length };
  await env.DB.prepare(
    "INSERT INTO site_state (key, value) VALUES ('sd2_active_import', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).bind(JSON.stringify(saved)).run();
  await env.DB.prepare("DELETE FROM sd2_orders WHERE import_id <> ?").bind(importId).run();
  return saved;
}

export async function saveFiscalBalance(month: string, filial: string, amount: number, user: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO fiscal_balances (key, month, filial, amount, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount, updated_at=excluded.updated_at, updated_by=excluded.updated_by")
      .bind(`${month}|${filial}`, month, filial, amount, new Date().toISOString(), user),
    env.DB.prepare("DELETE FROM agenda_steps WHERE key = ?").bind(`${month}|${filial}`),
  ]);
}

export async function getSpedResult(month: string, filial: string): Promise<SpedResult | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  return env.DB.prepare("SELECT month, filial, payable, credit, cnpj, filename, object_key AS objectKey, imported_at AS importedAt FROM sped_results WHERE key = ?")
    .bind(`${month}|${filial}`).first<SpedResult>();
}

export async function saveSpedResult(result: Omit<SpedResult, "importedAt">, user: string, resetGuide = true): Promise<SpedResult> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const importedAt = new Date().toISOString();
  const statements = [
    env.DB.prepare("INSERT INTO sped_results (key, month, filial, payable, credit, cnpj, filename, object_key, imported_at, imported_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payable=excluded.payable, credit=excluded.credit, cnpj=excluded.cnpj, filename=excluded.filename, object_key=excluded.object_key, imported_at=excluded.imported_at, imported_by=excluded.imported_by")
      .bind(`${result.month}|${result.filial}`, result.month, result.filial, result.payable, result.credit, result.cnpj, result.filename, result.objectKey, importedAt, user),
  ];
  if (resetGuide) statements.push(env.DB.prepare("UPDATE agenda_steps SET guide_at = NULL, finance_at = NULL WHERE key = ?").bind(`${result.month}|${result.filial}`));
  await env.DB.batch(statements);
  return { ...result, importedAt };
}

export async function getFiscalLinePage(filters: {
  month: string;
  filial?: string;
  direction?: "Entradas" | "Saídas";
  cfop?: string;
  query?: string;
  review?: "pending" | "confirmed";
  page?: number;
  allowedBranches?: string[];
}): Promise<FiscalLinePage> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const [result, reviewed] = await Promise.all([
    env.DB.prepare("SELECT payload FROM fiscal_line_chunks WHERE month = ? ORDER BY chunk_index")
      .bind(filters.month).all<{ payload: string }>(),
    env.DB.prepare("SELECT id FROM fiscal_cfop_reviews WHERE month = ? AND confirmed = 1")
      .bind(filters.month).all<{ id: string }>(),
  ]);
  const all: FiscalLine[] = [];
  for (const chunk of result.results) {
    const parsed = JSON.parse(chunk.payload) as unknown;
    if (!Array.isArray(parsed)) throw new Error("Bloco fiscal inválido.");
    all.push(...parsed as FiscalLine[]);
  }
  const confirmedIds = new Set(reviewed.results.map((row) => row.id));
  const assessed: ReviewedFiscalLine[] = all.filter((line) => !filters.allowedBranches || filters.allowedBranches.includes(line.filial)).map((line) => ({ ...line, cfopAlert: getCfopAlert(line), cfopConfirmed: confirmedIds.has(line.id) }));
  const monthPendingAlerts = assessed.filter((line) => line.cfopAlert && !line.cfopConfirmed).length;
  const query = filters.query?.trim().toLocaleLowerCase("pt-BR") ?? "";
  const matching = assessed.filter((line) =>
    (!filters.filial || line.filial === filters.filial) &&
    (!filters.direction || line.direction === filters.direction) &&
    (!filters.cfop || line.cfop === filters.cfop) &&
    (!query || `${line.documento} ${line.serie} ${line.cliente} ${line.item} ${line.produto} ${line.chaveNfe} ${line.observacao}`.toLocaleLowerCase("pt-BR").includes(query)),
  );
  const pendingAlerts = matching.filter((line) => line.cfopAlert && !line.cfopConfirmed).length;
  const filtered = matching.filter((line) => !filters.review || (line.cfopAlert && (filters.review === "confirmed" ? line.cfopConfirmed : !line.cfopConfirmed)));
  const pageSize = 50;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(0, filters.page ?? 0), pages - 1);
  return { rows: filtered.slice(page * pageSize, page * pageSize + pageSize), total: filtered.length, pendingAlerts, monthPendingAlerts, page, pageSize, pages, available: result.results.length > 0 };
}

export async function setFiscalCfopReview(id: string, confirmed: boolean, reviewedBy: string): Promise<boolean> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  if (!/^\d{4}-(0[1-9]|1[0-2])\|[0-9a-f]{16}$/.test(id)) return false;
  const month = id.slice(0, 7);
  const chunks = await env.DB.prepare("SELECT payload FROM fiscal_line_chunks WHERE month = ? ORDER BY chunk_index")
    .bind(month).all<{ payload: string }>();
  const line = chunks.results.flatMap((chunk) => JSON.parse(chunk.payload) as FiscalLine[]).find((item) => item.id === id);
  if (!line || !getCfopAlert(line)) return false;
  await env.DB.prepare("INSERT INTO fiscal_cfop_reviews (id, month, confirmed, reviewed_at, reviewed_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET confirmed=excluded.confirmed, reviewed_at=excluded.reviewed_at, reviewed_by=excluded.reviewed_by")
    .bind(id, month, confirmed ? 1 : 0, new Date().toISOString(), reviewedBy).run();
  return true;
}

export async function deleteFiscalLine(id: string): Promise<FiscalLine | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  if (!/^\d{4}-(0[1-9]|1[0-2])\|[0-9a-f]{16}$/.test(id)) return null;
  const month = id.slice(0, 7);
  const chunks = await env.DB.prepare(
    "SELECT key, payload FROM fiscal_line_chunks WHERE month = ? ORDER BY chunk_index",
  ).bind(month).all<{ key: string; payload: string }>();
  let found: FiscalLine | null = null;
  let foundChunk: { key: string; lines: FiscalLine[] } | null = null;
  for (const chunk of chunks.results) {
    const lines = JSON.parse(chunk.payload) as FiscalLine[];
    const line = lines.find((item) => item.id === id);
    if (line) { found = line; foundChunk = { key: chunk.key, lines }; break; }
  }
  if (!found || !foundChunk) return null;
  const summaryKey = `${found.month}|${found.filial}|${found.direction}|${found.cfop}`;
  const summary = await env.DB.prepare("SELECT lines FROM fiscal_summaries WHERE key = ?").bind(summaryKey).first<{ lines: number }>();
  if (!summary) throw new Error("Resumo fiscal da linha não encontrado.");
  const remaining = foundChunk.lines.filter((item) => item.id !== id);
  const statements = [remaining.length
    ? env.DB.prepare("UPDATE fiscal_line_chunks SET payload = ?, line_count = ? WHERE key = ?").bind(JSON.stringify(remaining), remaining.length, foundChunk.key)
    : env.DB.prepare("DELETE FROM fiscal_line_chunks WHERE key = ?").bind(foundChunk.key)];
  if (summary.lines <= 1) statements.push(env.DB.prepare("DELETE FROM fiscal_summaries WHERE key = ?").bind(summaryKey));
  else statements.push(env.DB.prepare(
    "UPDATE fiscal_summaries SET lines = lines - 1, accounting = accounting - ?, icms_base = icms_base - ?, icms = icms - ?, icms_exempt = icms_exempt - ?, icms_other = icms_other - ?, icms_complement = icms_complement - ?, ipi_base = ipi_base - ?, ipi = ipi - ? WHERE key = ?",
  ).bind(found.accounting, found.icmsBase, found.icms, found.icmsExempt, found.icmsOther, found.icmsComplement, found.ipiBase, found.ipi, summaryKey));
  statements.push(env.DB.prepare("UPDATE fiscal_periods SET rows = CASE WHEN rows > 0 THEN rows - 1 ELSE 0 END WHERE month = ?").bind(month));
  statements.push(env.DB.prepare("DELETE FROM fiscal_cfop_reviews WHERE id = ?").bind(id));
  statements.push(env.DB.prepare("DELETE FROM agenda_steps WHERE key = ?").bind(`${month}|${found.filial}`));
  statements.push(env.DB.prepare("DELETE FROM transfer_month_docs WHERE month = ?").bind(month));
  await env.DB.batch(statements);
  return found;
}

export async function saveUnifiedImport(
  records: Cancellation[],
  fiscal: FiscalSummary[],
  fiscalLines: FiscalLine[],
  seriesRLines: SeriesRLine[],
  fiscalMonth: string | null,
  fiscalRows: number,
  info: Omit<ImportLog, "id" | "uploadedAt"> & { uploadedBy: string },
  transfer?: { month: string | null; extraLines: FiscalLine[]; canceledExtra: Cancellation[];
    documents: TransferDocument[]; branches: string[]; cfopsSignature: string },
): Promise<ImportLog & { preservedBranches: string[] }> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const uploadedAt = new Date().toISOString();
  const id = crypto.randomUUID();
  let preservedBranches: string[] = [];
  const statements = Array.from({ length: Math.ceil(records.length / 20) }, (_, groupIndex) => {
    const group = records.slice(groupIndex * 20, groupIndex * 20 + 20);
    return env.DB!.prepare(`INSERT INTO uploaded_documents (key, payload, source_filename, updated_at) VALUES ${group.map(() => "(?, ?, ?, ?)").join(", ")} ON CONFLICT(key) DO UPDATE SET payload=excluded.payload, source_filename=excluded.source_filename, updated_at=excluded.updated_at`)
      .bind(...group.flatMap((record) => [record.chave, JSON.stringify(record), info.filename, uploadedAt]));
  });
  const seriesRMonths = new Set(seriesRLines.map((line) => line.month));
  if (fiscalMonth) seriesRMonths.add(fiscalMonth);
  for (const month of seriesRMonths) {
    statements.push(env.DB.prepare("DELETE FROM series_r_line_chunks WHERE month = ?").bind(month));
    const monthLines = seriesRLines.filter((line) => line.month === month);
    const seriesChunks = Array.from({ length: Math.ceil(monthLines.length / 150) }, (_, chunkIndex) => {
      const chunk = monthLines.slice(chunkIndex * 150, chunkIndex * 150 + 150);
      return [`${month}|${chunkIndex}`, month, chunkIndex, chunk.length, JSON.stringify(chunk)];
    });
    for (let index = 0; index < seriesChunks.length; index += 8) {
      const group = seriesChunks.slice(index, index + 8);
      statements.push(env.DB.prepare(`INSERT INTO series_r_line_chunks (key, month, chunk_index, line_count, payload) VALUES ${group.map(() => "(?, ?, ?, ?, ?)").join(", ")}`)
        .bind(...group.flat()));
    }
    statements.push(env.DB.prepare(
      "INSERT INTO series_r_periods (month, filename, imported_at, rows) VALUES (?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET filename=excluded.filename, imported_at=excluded.imported_at, rows=excluded.rows",
    ).bind(month, info.filename, uploadedAt, monthLines.length));
  }
  if (fiscalMonth) {
    const month = fiscalMonth;
    const closure = await env.DB.prepare("SELECT month, closed_at AS closedAt, closed_by AS closedBy, scsp_closed_at AS scspClosedAt, prrs_closed_at AS prrsClosedAt FROM agenda_periods WHERE month = ?")
      .bind(month).first<AgendaPeriod>();
    const branchCodes = Object.keys(branches);
    const closedCodes = branchCodes.filter((filial) =>
      closure && agendaGroupClosedAt(month, agendaGroupForState(branchStates[filial] ?? ""), [closure]));
    preservedBranches = closedCodes;
    // Reenvios do mesmo mês atualizam só filiais abertas; a SFT do mês seguinte cria outra apuração.
    if (closedCodes.length < branchCodes.length) {
      const closedSet = new Set(closedCodes);
      const openClause = closedCodes.length ? ` AND filial NOT IN (${closedCodes.map(() => "?").join(", ")})` : "";
      const openBindings = [month, ...closedCodes];
      statements.push(env.DB.prepare(`DELETE FROM agenda_steps WHERE month = ?${openClause}`).bind(...openBindings));
      statements.push(env.DB.prepare(`DELETE FROM fiscal_summaries WHERE month = ?${openClause}`).bind(...openBindings));
      statements.push(env.DB.prepare("DELETE FROM fiscal_line_chunks WHERE month = ?").bind(month));
      const summaryRows = fiscal.filter((item) => item.month === month && !closedSet.has(item.filial));
      for (let index = 0; index < summaryRows.length; index += 6) {
        const group = summaryRows.slice(index, index + 6);
        statements.push(env.DB.prepare(`INSERT INTO fiscal_summaries (key, month, filial, direction, cfop, lines, accounting, icms_base, icms, icms_exempt, icms_other, icms_complement, ipi_base, ipi) VALUES ${group.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`)
          .bind(...group.flatMap((row) => [`${row.month}|${row.filial}|${row.direction}|${row.cfop}`, row.month, row.filial, row.direction, row.cfop, row.lines, row.accounting, row.icmsBase, row.icms, row.icmsExempt, row.icmsOther, row.icmsComplement, row.ipiBase, row.ipi])));
      }
      let monthLines = fiscalLines.filter((line) => line.month === month && !closedSet.has(line.filial));
      if (closedCodes.length) {
        const oldChunks = await env.DB.prepare("SELECT payload FROM fiscal_line_chunks WHERE month = ? ORDER BY chunk_index")
          .bind(month).all<{ payload: string }>();
        const preserved: FiscalLine[] = [];
        for (const oldChunk of oldChunks.results) {
          const lines = JSON.parse(oldChunk.payload) as FiscalLine[];
          preserved.push(...lines.filter((line) => closedSet.has(line.filial)));
        }
        monthLines = [...preserved, ...monthLines];
      }
      const fiscalChunks = Array.from({ length: Math.ceil(monthLines.length / 150) }, (_, chunkIndex) => {
        const chunk = monthLines.slice(chunkIndex * 150, chunkIndex * 150 + 150);
        return [`${month}|${chunkIndex}`, month, chunkIndex, chunk.length, JSON.stringify(chunk)];
      });
      for (let index = 0; index < fiscalChunks.length; index += 8) {
        const group = fiscalChunks.slice(index, index + 8);
        statements.push(env.DB.prepare(`INSERT INTO fiscal_line_chunks (key, month, chunk_index, line_count, payload) VALUES ${group.map(() => "(?, ?, ?, ?, ?)").join(", ")}`)
          .bind(...group.flat()));
      }
      statements.push(env.DB.prepare(
        "INSERT INTO fiscal_periods (month, filename, imported_at, rows) VALUES (?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET filename=excluded.filename, imported_at=excluded.imported_at, rows=excluded.rows",
      ).bind(month, info.filename, uploadedAt, closedCodes.length ? monthLines.length : fiscalRows));
    }
  }
  if (transfer?.month) {
    const month = transfer.month;
    const extraLines = transfer.extraLines.filter((line) => line.month === month);
    statements.push(env.DB.prepare("DELETE FROM transfer_extra_line_chunks WHERE month = ?").bind(month));
    const transferChunks = Array.from({ length: Math.ceil(extraLines.length / 150) }, (_, chunkIndex) => {
      const chunk = extraLines.slice(chunkIndex * 150, chunkIndex * 150 + 150);
      return [`${month}|${chunkIndex}`, month, chunkIndex, JSON.stringify(chunk)];
    });
    for (let index = 0; index < transferChunks.length; index += 8) {
      const group = transferChunks.slice(index, index + 8);
      statements.push(env.DB.prepare(`INSERT INTO transfer_extra_line_chunks (key, month, chunk_index, payload) VALUES ${group.map(() => "(?, ?, ?, ?)").join(", ")}`)
        .bind(...group.flat()));
    }
    // A conciliação precisa receber entradas escrituradas posteriormente, mesmo quando
    // a competência fiscal já foi fechada e suas linhas originais são preservadas.
    const previous = await env.DB.prepare("SELECT payload FROM transfer_month_docs WHERE month = ?")
      .bind(month).first<{ payload: string }>();
    const old = previous ? JSON.parse(previous.payload) as { cfops?: string; documents?: TransferDocument[]; branches?: string[] } : null;
    const incomingBranches = new Set(transfer.branches);
    const preserved = old?.cfops === transfer.cfopsSignature
      ? (old.documents ?? []).filter((doc) => !incomingBranches.has(doc.filial)) : [];
    const documents = [...preserved, ...transfer.documents];
    const coverage = [...new Set([...(old?.cfops === transfer.cfopsSignature ? old.branches ?? [] : []), ...transfer.branches])].sort();
    statements.push(env.DB.prepare("INSERT INTO transfer_month_docs (month, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(month) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at")
      .bind(month, JSON.stringify({ cfops: transfer.cfopsSignature, documents, branches: coverage }), uploadedAt));
  }
  for (const record of transfer?.canceledExtra ?? []) {
    const identity = datedDocumentIdentity(record.filial, record.serie, record.documento, record.dataEmissao);
    if (!identity) continue;
    statements.push(env.DB.prepare("INSERT INTO transfer_canceled_documents (key, nfe_key, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET nfe_key=CASE WHEN excluded.nfe_key <> '' THEN excluded.nfe_key ELSE transfer_canceled_documents.nfe_key END, updated_at=excluded.updated_at")
      .bind(identity, record.chaveNfe ?? "", uploadedAt));
  }
  statements.push(env.DB.prepare(
    "INSERT INTO imports (id, filename, uploaded_at, source_rows, documents, inserted, updated, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, info.filename, uploadedAt, info.sourceRows, info.documents, info.inserted, info.updated, info.uploadedBy));
  await env.DB.batch(statements);
  return { id, filename: info.filename, uploadedAt, sourceRows: info.sourceRows, documents: info.documents, inserted: info.inserted, updated: info.updated, preservedBranches };
}

export async function getNfeKeyCounts(): Promise<Record<string, number>> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("SELECT filial, COUNT(*) AS count FROM nfe_keys GROUP BY filial").all<{ filial: string; count: number }>();
  return Object.fromEntries(result.results.map((row) => [row.filial, row.count]));
}

export async function saveNfeKeys(rows: NfeKeyRecord[], filename: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const updatedAt = new Date().toISOString();
  for (let index = 0; index < rows.length; index += 100) {
    await env.DB.batch(rows.slice(index, index + 100).map((row) => env.DB!.prepare(
      "INSERT INTO nfe_keys (key, filial, serie, numero, chave, source_filename, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET chave=excluded.chave, source_filename=excluded.source_filename, updated_at=excluded.updated_at",
    ).bind(row.key, row.filial, row.serie, row.numero, row.chave, filename, updatedAt)));
  }
}

export async function findNfeKeys(ids: string[]): Promise<Map<string, string>> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const found = new Map<string, string>();
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    const placeholders = chunk.map(() => "?").join(", ");
    const result = await env.DB.prepare(`SELECT key, chave FROM nfe_keys WHERE key IN (${placeholders})`)
      .bind(...chunk).all<{ key: string; chave: string }>();
    for (const row of result.results) found.set(row.key, row.chave);
  }
  return found;
}

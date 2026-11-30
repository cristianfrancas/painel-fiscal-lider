import { env } from "cloudflare:workers";
import { fiscalBookBranches, fetchFiscalBookPage, type FiscalBookCredentials, type FiscalBookPeriod } from "@/lib/fiscal-book-api";
import { todayInBrazil } from "@/lib/fiscal-agenda";
import { fiscalBookRowsToSftCsv, type FiscalBookRow } from "@/lib/sft-api-format";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { importUnifiedSft } from "@/lib/unified-sft-import";
import { modalityCandidatesFromSft, syncModalityOrders } from "@/lib/modality-order-api";

const maximumCsvBytes = 30 * 1024 * 1024;
const stagingPrefix = "sft-api/staging";
type StagedBranch = { month: string; branch: string; runDay: string; runId?: string; rows: FiscalBookRow[] };

function syncPeriod(month: string): FiscalBookPeriod {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Mês inválido para a atualização automática.");
  const today = todayInBrazil();
  if (month > today.slice(0, 7)) throw new Error("Não é possível atualizar um mês futuro.");
  const [year, monthNumber] = month.split("-").map(Number);
  const finalDay = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { dateFrom: `${year}${String(monthNumber).padStart(2, "0")}01`,
    dateTo: `${year}${String(monthNumber).padStart(2, "0")}${String(finalDay).padStart(2, "0")}` };
}

function stagingKey(month: string, branch: string, runDay: string, scope = ""): string {
  if (scope && !/^[a-z0-9._-]{1,80}$/.test(scope)) throw new Error("Identificação da atualização inválida.");
  return `${stagingPrefix}/${scope ? `${scope}/` : ""}${runDay}/${month}/${branch}.json`;
}

function configuredBase(): string {
  const base = env.SFT_API_BASE_URL?.trim();
  if (!base) throw new Error("Configure primeiro o domínio próprio da API da SFT.");
  return base;
}

async function reportSyncProgress(month: string, stage: string, rows?: number): Promise<void> {
  if (!env.DB) return;
  await env.DB.prepare("INSERT INTO site_state (key, value) VALUES ('sft_api_progress', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify({ month, stage, rows, at: new Date().toISOString() })).run();
}

export async function stageSftBranch(month: string, branch: string, options: { credentials?: FiscalBookCredentials; scope?: string; runId?: string } = {}): Promise<{ branch: string; rows: number; pages: number; runDay: string }> {
  if (!fiscalBookBranches.some((value) => value === branch)) throw new Error("Filial inválida para a API da SFT.");
  if (!env.BUCKET) throw new Error("Armazenamento temporário da SFT indisponível.");
  const base = configuredBase();
  const period = syncPeriod(month);
  const credentials = options.credentials ?? await getStoredSftCredentials();
  if (!credentials) throw new Error("Guarde o acesso do Protheus no painel antes de ativar a atualização diária.");
  const rows: FiscalBookRow[] = [];
  let totalPages = 1;
  let totalItems: number | null = null;
  for (let page = 1; page <= totalPages; page++) {
    const result = await fetchFiscalBookPage(base, branch, period, page, credentials);
    if (totalItems !== null && totalItems !== result.meta.totalItems) throw new Error(`A filial ${branch} mudou durante a consulta; tente novamente.`);
    totalItems = result.meta.totalItems;
    totalPages = Math.max(1, result.meta.totalPages);
    if (totalPages > 500) throw new Error(`A filial ${branch} excedeu o limite de páginas da atualização automática.`);
    for (const row of result.data) {
      if (String(row.entryDate ?? "").replace(/\D/g, "").slice(0, 6) !== month.replace("-", "")) {
        throw new Error(`A filial ${branch} retornou uma data de entrada fora de ${month}.`);
      }
      rows.push(row);
    }
  }
  if (rows.length !== totalItems) throw new Error(`A contagem de itens da filial ${branch} não confere.`);
  const runDay = todayInBrazil();
  const staged: StagedBranch = { month, branch, runDay, runId: options.runId, rows };
  await env.BUCKET.put(stagingKey(month, branch, runDay, options.scope), JSON.stringify(staged), { httpMetadata: { contentType: "application/json" } });
  try {
    await syncModalityOrders(month, branch, modalityCandidatesFromSft(rows), base, credentials);
  } catch (error) {
    console.error(`A SFT da filial ${branch} foi consultada, mas os pedidos não foram atualizados:`, error);
  }
  return { branch, rows: rows.length, pages: totalPages, runDay };
}

export async function commitStagedSft(month: string, options: { scope?: string; actor?: string; runId?: string } = {}) {
  syncPeriod(month);
  if (!env.BUCKET || !env.DB) throw new Error("Armazenamento da SFT indisponível.");
  configuredBase();
  await reportSyncProgress(month, "Carregando filiais");
  const runDay = todayInBrazil();
  const rows: FiscalBookRow[] = [];
  for (const branch of fiscalBookBranches) {
    await reportSyncProgress(month, `Abrindo filial ${branch}`, rows.length);
    const object = await env.BUCKET.get(stagingKey(month, branch, runDay, options.scope));
    if (!object) throw new Error(`A filial ${branch} ainda não foi consultada hoje; a base não foi alterada.`);
    const item = JSON.parse(await object.text()) as StagedBranch;
    if (item.month !== month || item.runDay !== runDay || item.branch !== branch || item.runId !== options.runId || !Array.isArray(item.rows)) {
      throw new Error("Dados temporários de filial inválidos; a base não foi alterada.");
    }
    rows.push(...item.rows);
  }
  if (!rows.length) throw new Error("A API não retornou movimentos para o mês; a base não foi alterada.");
  const csv = fiscalBookRowsToSftCsv(rows);
  if (csv.byteLength > maximumCsvBytes) throw new Error("A SFT recebida excede 30 MB; a base não foi alterada.");
  await reportSyncProgress(month, "Validando dados", rows.length);
  const result = await importUnifiedSft(csv, `SFT-API-${month}.csv`, options.actor ?? "atualização automática da API",
    async () => reportSyncProgress(month, "Gravando no painel", rows.length));
  await env.DB.prepare("INSERT INTO site_state (key, value) VALUES ('sft_api_last_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify({ month, runDay, completedAt: new Date().toISOString(), rows: rows.length, fiscalRows: result.fiscalRows, documents: result.documents })).run();
  await Promise.all(fiscalBookBranches.map((branch) => env.BUCKET!.delete(stagingKey(month, branch, runDay, options.scope))));
  await reportSyncProgress(month, "Concluído", rows.length);
  return { month, runDay, rows: rows.length, fiscalRows: result.fiscalRows, documents: result.documents, preservedBranches: result.preservedBranches };
}

export async function lastSftSync(): Promise<{ month: string; runDay: string; completedAt: string; rows: number } | null> {
  if (!env.DB) return null;
  const row = await env.DB.prepare("SELECT value FROM site_state WHERE key = 'sft_api_last_sync' LIMIT 1").first<{ value: string }>();
  return row ? JSON.parse(row.value) as { month: string; runDay: string; completedAt: string; rows: number } : null;
}

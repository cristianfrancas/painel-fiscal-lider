import { env } from "cloudflare:workers";
import { getTransferCancellationRecords } from "@/lib/data-store";
import type { FiscalLine } from "@/lib/parse-unified-sft";
import { mergeTransferDocuments, parseTransferHistory, type HistoryMonth, type TransferHistoryInfo } from "@/lib/transfer-history";
import {
  DEFAULT_TRANSFER_BRANCHES, DEFAULT_TRANSFER_CFOPS, consolidateTransferDocuments,
  datedDocumentIdentity, normalizeCfop, transferExclusionKey, validNfeKey, visibleTransferDocuments,
  type TransferBranch, type TransferCfops, type TransferDocument,
} from "@/lib/transfers";

export type TransferData = {
  branches: TransferBranch[]; cfops: TransferCfops; documents: TransferDocument[];
  canceledKeys: string[]; canceledDocuments: string[]; months: string[]; coverage: Record<string, string[]>;
  remainingMonths: number; storageAvailable: boolean; lastUpdatedAt: string | null;
  history: TransferHistoryInfo | null;
};

export type TransferExclusion = {
  key: string; filial: string; documento: string; serie: string; dataEmissao: string | null;
  chaveNfe: string; excludedAt: string; excludedBy: string;
};

export async function getTransferExclusions(): Promise<TransferExclusion[]> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const rows = await env.DB.prepare("SELECT payload FROM transfer_settings WHERE key LIKE 'hidden:%' ORDER BY updated_at DESC")
    .all<{ payload: string }>();
  return rows.results.map((row) => JSON.parse(row.payload) as TransferExclusion);
}

export async function excludeTransfer(doc: TransferDocument, user: string): Promise<void> {
  if (!env.DB || doc.direction !== "out") throw new Error("Transferência inválida.");
  const key = transferExclusionKey(doc);
  const exclusion: TransferExclusion = { key, filial: doc.filial, documento: doc.documento, serie: doc.serie,
    dataEmissao: doc.dataEmissao, chaveNfe: doc.chaveNfe, excludedAt: new Date().toISOString(), excludedBy: user };
  await env.DB.prepare("INSERT INTO transfer_settings (key, payload, updated_at) VALUES (?, ?, ?)")
    .bind(`hidden:${key}`, JSON.stringify(exclusion), exclusion.excludedAt).run();
}

export async function restoreTransfer(key: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("DELETE FROM transfer_settings WHERE key = ?").bind(`hidden:${key}`).run();
}

export async function getTransferHistoryInfo(): Promise<TransferHistoryInfo | null> {
  if (!env.DB) return null;
  const row = await env.DB.prepare("SELECT filename, imported_at AS importedAt, source_rows AS sourceRows, transfer_rows AS transferRows, documents FROM transfer_history_import WHERE id = 1")
    .first<Omit<TransferHistoryInfo, "months">>();
  if (!row) return null;
  const months = await env.DB.prepare("SELECT month FROM transfer_history_months ORDER BY month").all<{ month: string }>();
  return { ...row, months: months.results.map((item) => item.month) };
}

export async function saveTransferHistory(input: string, filename: string, sourceRows: number, reprocess = false): Promise<TransferHistoryInfo> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const existing = await getTransferHistoryInfo();
  if (existing && (!reprocess || existing.filename !== filename)) throw new Error("A base histórica já existe. Reprocesse apenas o mesmo arquivo.");
  if (!existing && reprocess) throw new Error("Ainda não há base histórica para reprocessar.");
  const config = await getTransferConfig();
  if (!config.storageAvailable) throw new Error("Configuração de transferências indisponível.");
  const parsed = parseTransferHistory(input, config.cfops, new Set(config.branches.map((branch) => branch.code)));
  const importedAt = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM transfer_history_months"), ...[...parsed.months.entries()].map(([month, payload]) => env.DB!.prepare(
    "INSERT INTO transfer_history_months (month, payload, updated_at) VALUES (?, ?, ?)",
  ).bind(month, JSON.stringify(payload), importedAt))];
  statements.push(env.DB.prepare("INSERT INTO transfer_history_import (id, filename, imported_at, source_rows, transfer_rows, documents, canceled_payload) VALUES (1, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET filename=excluded.filename, imported_at=excluded.imported_at, source_rows=excluded.source_rows, transfer_rows=excluded.transfer_rows, documents=excluded.documents, canceled_payload=excluded.canceled_payload")
    .bind(filename.slice(0, 180), importedAt, sourceRows, parsed.transferRows, parsed.documents,
      JSON.stringify({ keys: parsed.canceledKeys, documents: parsed.canceledDocuments })));
  await env.DB.batch(statements);
  return { filename: filename.slice(0, 180), importedAt, sourceRows, transferRows: parsed.transferRows,
    documents: parsed.documents, months: [...parsed.months.keys()].sort() };
}

export async function getTransferConfig(): Promise<{ branches: TransferBranch[]; cfops: TransferCfops; storageAvailable: boolean }> {
  if (!env.DB) return { branches: DEFAULT_TRANSFER_BRANCHES, cfops: DEFAULT_TRANSFER_CFOPS, storageAvailable: false };
  try {
    const [branchRows, setting] = await Promise.all([
      env.DB.prepare("SELECT code, cnpj, city, uf, ie, active FROM transfer_branches ORDER BY code").all<Omit<TransferBranch, "active"> & { active: number }>(),
      env.DB.prepare("SELECT payload FROM transfer_settings WHERE key = 'cfops'").first<{ payload: string }>(),
    ]);
    const merged = new Map(DEFAULT_TRANSFER_BRANCHES.map((branch) => [branch.code, branch]));
    for (const row of branchRows.results) merged.set(row.code, { ...row, active: row.active === 1 });
    const cfops = setting ? JSON.parse(setting.payload) as TransferCfops : DEFAULT_TRANSFER_CFOPS;
    return { branches: [...merged.values()].sort((a, b) => a.code.localeCompare(b.code)), cfops, storageAvailable: true };
  } catch (error) {
    console.error("Falha ao ler cadastro de transferências:", error);
    return { branches: DEFAULT_TRANSFER_BRANCHES, cfops: DEFAULT_TRANSFER_CFOPS, storageAvailable: false };
  }
}

export async function saveTransferCfops(cfops: TransferCfops): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const clean = {
    outgoing: [...new Set(cfops.outgoing.map(normalizeCfop))].sort(),
    incoming: [...new Set(cfops.incoming.map(normalizeCfop))].sort(),
  };
  if (!clean.outgoing.length || !clean.incoming.length ||
    clean.outgoing.some((code) => !/^[56]\d{3}$/.test(code)) ||
    clean.incoming.some((code) => !/^[12]\d{3}$/.test(code)) ||
    clean.outgoing.length > 30 || clean.incoming.length > 30) throw new Error("Informe CFOPs de quatro dígitos: saídas 5/6 e entradas 1/2.");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO transfer_settings (key, payload, updated_at) VALUES ('cfops', ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at")
      .bind(JSON.stringify(clean), new Date().toISOString()),
    env.DB.prepare("DELETE FROM transfer_month_docs"),
  ]);
}

export async function saveTransferBranch(branch: TransferBranch): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const clean = { ...branch, code: branch.code.trim(), cnpj: branch.cnpj.replace(/\D/g, ""), city: branch.city.trim(), uf: branch.uf.trim().toUpperCase(), ie: branch.ie.replace(/\D/g, "") };
  if (!/^\d{4}$/.test(clean.code) || !/^\d{14}$/.test(clean.cnpj) || !clean.city || clean.city.length > 80 || !/^[A-Z]{2}$/.test(clean.uf) || !/^\d{2,14}$/.test(clean.ie)) {
    throw new Error("Confira código, CNPJ, cidade, UF e inscrição estadual da filial.");
  }
  const config = await getTransferConfig();
  if (!config.storageAvailable) throw new Error("Cadastro indisponível.");
  if (config.branches.some((other) => other.code !== clean.code && other.cnpj === clean.cnpj)) throw new Error("Este CNPJ já pertence a outra filial.");
  await env.DB.prepare("INSERT INTO transfer_branches (code, cnpj, city, uf, ie, active) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET cnpj=excluded.cnpj, city=excluded.city, uf=excluded.uf, ie=excluded.ie, active=excluded.active")
    .bind(clean.code, clean.cnpj, clean.city, clean.uf, clean.ie, clean.active ? 1 : 0).run();
}

async function readMonthTransferLines(month: string, cfops: TransferCfops, transferBranches: TransferBranch[]): Promise<{ lines: FiscalLine[]; branches: string[] }> {
  const selected = new Set([...cfops.outgoing, ...cfops.incoming].map(normalizeCfop));
  const companyCnpjs = new Set(transferBranches.map((branch) => branch.cnpj));
  const lines: FiscalLine[] = [];
  const branches = new Set<string>();
  for (const table of ["fiscal_line_chunks", "transfer_extra_line_chunks"] as const) {
    let nextIndex = 0;
    for (;;) {
      const result = await env.DB!.prepare(`SELECT chunk_index AS chunkIndex, payload FROM ${table} WHERE month = ? AND chunk_index >= ? ORDER BY chunk_index LIMIT 20`)
        .bind(month, nextIndex).all<{ chunkIndex: number; payload: string }>();
      if (!result.results.length) break;
      for (const chunk of result.results) {
        const parsed = JSON.parse(chunk.payload) as FiscalLine[];
        for (const line of parsed) branches.add(line.filial);
        lines.push(...parsed.filter((line) => selected.has(normalizeCfop(line.cfop)) ||
          (line.direction === "Entradas" && validNfeKey(line.chaveNfe) && companyCnpjs.has(line.chaveNfe.slice(6, 20)))));
      }
      nextIndex = result.results.at(-1)!.chunkIndex + 1;
      if (result.results.length < 20) break;
    }
  }
  return { lines, branches: [...branches].sort() };
}

export async function getTransferData(maxBackfillMonths = 2): Promise<TransferData> {
  const config = await getTransferConfig();
  const empty = { ...config, documents: [], canceledKeys: [], canceledDocuments: [], months: [], coverage: {}, remainingMonths: 0, storageAvailable: false, lastUpdatedAt: null, history: null };
  if (!config.storageAvailable || !env.DB) return empty;
  try {
    const [sourceMonths, cacheRows, canceledExtra, cancellations, historyMonths, historyImport, excludedRows] = await Promise.all([
      env.DB.prepare("SELECT month FROM fiscal_line_chunks UNION SELECT month FROM transfer_extra_line_chunks ORDER BY month DESC").all<{ month: string }>(),
      env.DB.prepare("SELECT month, payload, updated_at AS updatedAt FROM transfer_month_docs ORDER BY month DESC").all<{ month: string; payload: string; updatedAt: string }>(),
      env.DB.prepare("SELECT key, nfe_key AS nfeKey FROM transfer_canceled_documents").all<{ key: string; nfeKey: string }>(),
      getTransferCancellationRecords(),
      env.DB.prepare("SELECT month, payload FROM transfer_history_months ORDER BY month DESC").all<{ month: string; payload: string }>(),
      env.DB.prepare("SELECT filename, imported_at AS importedAt, source_rows AS sourceRows, transfer_rows AS transferRows, documents, canceled_payload AS canceledPayload FROM transfer_history_import WHERE id = 1")
        .first<Omit<TransferHistoryInfo, "months"> & { canceledPayload: string }>(),
      env.DB.prepare("SELECT key FROM transfer_settings WHERE key LIKE 'hidden:%'").all<{ key: string }>(),
    ]);
    if (!cancellations.storageAvailable) return empty;
    const signature = JSON.stringify(config.cfops);
    const cached = new Map(cacheRows.results.filter((row) => {
      try { return (JSON.parse(row.payload) as { cfops?: string }).cfops === signature; }
      catch { return false; }
    }).map((row) => [row.month, row.payload]));
    const liveMonths = sourceMonths.results.map((row) => row.month);
    const history = new Map(historyMonths.results.map((row) => [row.month, JSON.parse(row.payload) as HistoryMonth]));
    const months = [...new Set([...liveMonths, ...history.keys()])].sort().reverse();
    const missing = liveMonths.filter((month) => !cached.has(month));
    let lastUpdatedAt = cacheRows.results.map((row) => row.updatedAt).sort().at(-1) ?? null;
    for (const month of missing.slice(0, maxBackfillMonths)) {
      const source = await readMonthTransferLines(month, config.cfops, config.branches);
      const payload = JSON.stringify({ cfops: signature, documents: consolidateTransferDocuments(source.lines, config.cfops, config.branches), branches: source.branches });
      const updatedAt = new Date().toISOString();
      await env.DB.prepare("INSERT INTO transfer_month_docs (month, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(month) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at")
        .bind(month, payload, updatedAt).run();
      cached.set(month, payload);
      lastUpdatedAt = updatedAt;
    }
    const canceledKeys = new Set<string>();
    const canceledDocuments = new Set<string>();
    for (const record of cancellations.records) {
      if (!record.dataCancelamento) continue;
      const identity = datedDocumentIdentity(record.filial, record.serie, record.documento, record.dataEmissao);
      if (identity) canceledDocuments.add(identity);
      if (validNfeKey(record.chaveNfe ?? "")) canceledKeys.add(record.chaveNfe!);
    }
    for (const record of canceledExtra.results) {
      if (record.key.split("|").length === 4) canceledDocuments.add(record.key);
      if (validNfeKey(record.nfeKey)) canceledKeys.add(record.nfeKey);
    }
    if (historyImport) {
      const canceled = JSON.parse(historyImport.canceledPayload) as { keys: string[]; documents: string[] };
      for (const key of canceled.keys) if (validNfeKey(key)) canceledKeys.add(key);
      for (const identity of canceled.documents) canceledDocuments.add(identity);
    }
    const parsedMonths = Object.fromEntries(months.map((month) => {
      const parsed = JSON.parse(cached.get(month) ?? "{}") as { documents?: TransferDocument[]; branches?: string[] };
      return [month, parsed];
    }));
    return {
      ...config,
      documents: visibleTransferDocuments(
        months.flatMap((month) => mergeTransferDocuments(parsedMonths[month].documents ?? [], history.get(month)?.documents ?? [])),
        new Set(excludedRows.results.map((row) => row.key.slice("hidden:".length)))),
      canceledKeys: [...canceledKeys], canceledDocuments: [...canceledDocuments], months,
      coverage: Object.fromEntries(months.map((month) => [month, [...new Set([...(parsedMonths[month].branches ?? []), ...(history.get(month)?.branches ?? [])])].sort()])),
      remainingMonths: Math.max(0, missing.length - maxBackfillMonths), storageAvailable: true,
      lastUpdatedAt,
      history: historyImport ? { filename: historyImport.filename, importedAt: historyImport.importedAt,
        sourceRows: historyImport.sourceRows, transferRows: historyImport.transferRows, documents: historyImport.documents,
        months: [...history.keys()].sort() } : null,
    };
  } catch (error) {
    console.error("Falha ao carregar transferências:", error);
    return empty;
  }
}

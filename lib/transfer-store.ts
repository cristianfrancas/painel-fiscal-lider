import { env } from "cloudflare:workers";
import { getMergedRecords } from "@/lib/data-store";
import type { FiscalLine } from "@/lib/parse-unified-sft";
import {
  DEFAULT_TRANSFER_BRANCHES, DEFAULT_TRANSFER_CFOPS, consolidateTransferDocuments,
  datedDocumentIdentity, normalizeCfop, validNfeKey,
  type TransferBranch, type TransferCfops, type TransferDocument,
} from "@/lib/transfers";

export type TransferData = {
  branches: TransferBranch[]; cfops: TransferCfops; documents: TransferDocument[];
  canceledKeys: string[]; canceledDocuments: string[]; months: string[]; coverage: Record<string, string[]>;
  remainingMonths: number; storageAvailable: boolean;
};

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

async function readMonthTransferLines(month: string, cfops: TransferCfops): Promise<{ lines: FiscalLine[]; branches: string[] }> {
  const selected = new Set([...cfops.outgoing, ...cfops.incoming].map(normalizeCfop));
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
        lines.push(...parsed.filter((line) => selected.has(normalizeCfop(line.cfop))));
      }
      nextIndex = result.results.at(-1)!.chunkIndex + 1;
      if (result.results.length < 20) break;
    }
  }
  return { lines, branches: [...branches].sort() };
}

export async function getTransferData(maxBackfillMonths = 2): Promise<TransferData> {
  const config = await getTransferConfig();
  const empty = { ...config, documents: [], canceledKeys: [], canceledDocuments: [], months: [], coverage: {}, remainingMonths: 0, storageAvailable: false };
  if (!config.storageAvailable || !env.DB) return empty;
  try {
    const [sourceMonths, cacheRows, canceledExtra, cancellations] = await Promise.all([
      env.DB.prepare("SELECT month FROM fiscal_line_chunks UNION SELECT month FROM transfer_extra_line_chunks ORDER BY month DESC").all<{ month: string }>(),
      env.DB.prepare("SELECT month, payload FROM transfer_month_docs ORDER BY month DESC").all<{ month: string; payload: string }>(),
      env.DB.prepare("SELECT key, nfe_key AS nfeKey FROM transfer_canceled_documents").all<{ key: string; nfeKey: string }>(),
      getMergedRecords(),
    ]);
    if (!cancellations.storageAvailable) return empty;
    const signature = JSON.stringify(config.cfops);
    const cached = new Map(cacheRows.results.filter((row) => {
      try { return (JSON.parse(row.payload) as { cfops?: string }).cfops === signature; }
      catch { return false; }
    }).map((row) => [row.month, row.payload]));
    const months = sourceMonths.results.map((row) => row.month);
    const missing = months.filter((month) => !cached.has(month));
    for (const month of missing.slice(0, maxBackfillMonths)) {
      const source = await readMonthTransferLines(month, config.cfops);
      const payload = JSON.stringify({ cfops: signature, documents: consolidateTransferDocuments(source.lines, config.cfops), branches: source.branches });
      await env.DB.prepare("INSERT INTO transfer_month_docs (month, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(month) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at")
        .bind(month, payload, new Date().toISOString()).run();
      cached.set(month, payload);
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
    const parsedMonths = Object.fromEntries(months.map((month) => {
      const parsed = JSON.parse(cached.get(month) ?? "{}") as { documents?: TransferDocument[]; branches?: string[] };
      return [month, parsed];
    }));
    return {
      ...config,
      documents: months.flatMap((month) => parsedMonths[month].documents ?? []),
      canceledKeys: [...canceledKeys], canceledDocuments: [...canceledDocuments], months,
      coverage: Object.fromEntries(months.map((month) => [month, parsedMonths[month].branches ?? []])),
      remainingMonths: Math.max(0, missing.length - maxBackfillMonths), storageAvailable: true,
    };
  } catch (error) {
    console.error("Falha ao carregar transferências:", error);
    return empty;
  }
}

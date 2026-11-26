import { env } from "cloudflare:workers";
import { crmSeed } from "@/lib/crm-seed";
import { canonicalCrmSeller, type CrmEntry, type CrmRow } from "@/lib/crm-analytics";

type MonthOverride = { month: string; payload: string; filename: string; rowCount: number; updatedAt: string };
let seedCache: Promise<Map<string, CrmRow[]>> | null = null;

async function unzipMonth(value: string): Promise<CrmRow[]> {
  const bytes = Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text()) as CrmRow[];
}

function historicalMonths(): Promise<Map<string, CrmRow[]>> {
  if (!seedCache) {
    seedCache = (async () => {
      const months = new Map<string, CrmRow[]>();
      for (const [month, payload] of Object.entries(crmSeed)) months.set(month, await unzipMonth(payload));
      return months;
    })();
  }
  return seedCache;
}

export async function getCrmData(): Promise<{ entries: CrmEntry[]; imports: Omit<MonthOverride, "payload">[]; storageAvailable: boolean }> {
  const byMonth = new Map(await historicalMonths());
  let overrides: MonthOverride[] = [];
  let storageAvailable = Boolean(env.DB);
  if (env.DB) {
    try {
      const result = await env.DB.prepare("SELECT month, payload, filename, row_count AS rowCount, updated_at AS updatedAt FROM crm_months ORDER BY month").all<MonthOverride>();
      overrides = result.results;
      for (const item of overrides) byMonth.set(item.month, JSON.parse(item.payload) as CrmRow[]);
    } catch (error) {
      console.error("Falha ao consultar atualizações do CRM:", error);
      storageAvailable = false;
    }
  }
  const entries: CrmEntry[] = [];
  for (const [month, rows] of [...byMonth].sort(([a], [b]) => a.localeCompare(b))) {
    for (const row of rows) entries.push({ mes: month, row });
  }
  return { entries, imports: overrides.map(({ month, filename, rowCount, updatedAt }) => ({ month, filename, rowCount, updatedAt })), storageAvailable };
}

export async function saveCrmMonth(month: string, rows: CrmRow[], filename: string, username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const normalized = rows.map((row) => {
    const name = canonicalCrmSeller(row[6]);
    if (name === row[6]) return row;
    const copy = [...row] as CrmRow;
    copy[6] = name;
    return copy;
  });
  await env.DB.prepare("INSERT INTO crm_months (month, payload, filename, row_count, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET payload=excluded.payload, filename=excluded.filename, row_count=excluded.row_count, updated_at=excluded.updated_at, updated_by=excluded.updated_by")
    .bind(month, JSON.stringify(normalized), filename, rows.length, new Date().toISOString(), username).run();
}

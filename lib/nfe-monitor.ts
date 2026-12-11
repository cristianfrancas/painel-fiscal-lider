import { env } from "cloudflare:workers";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { fetchIssuedNfe, listIssuedMonitorPage, type IssuedMonitorHeader } from "@/lib/issued-nfe-api";
import { validNfeKey } from "@/lib/nfe-keys";

export type MonitorRecord = {
  id: string; branch: string; invoice: string; series: string; issueDate: string;
  customerName: string; totalValue: number; accessKey: string; nfeStatusCode: "T";
  tssAuthorized: boolean | null; tssError: string | null; tssCheckedAt: string | null;
};
export type MonitorSnapshot = {
  branch: string; date: string; status: "ok" | "error"; checkedAt: string | null;
  error: string | null; errorAt: string | null; total: number; green: number; blue: number;
  records: MonitorRecord[];
};

export function validMonitorDate(date: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() + 1 === month && parsed.getUTCDate() === day;
}

export function monitorSnapshotKey(date: string, branch: string): string {
  return `nfe_monitor:${date}:${branch}`;
}

export function monitorStatus(row: IssuedMonitorHeader): "green" | "blue" | "other" | "skip" {
  if (row.deleted || row.cancelDate.trim() || row.species.trim().toUpperCase() !== "SPED") return "skip";
  const status = row.nfeStatusCode.trim().toUpperCase();
  return status === "S" ? "green" : status === "T" ? "blue" : "other";
}

function monitorRecord(row: IssuedMonitorHeader): MonitorRecord {
  return {
    id: `${row.branch}:${row.series.trim()}:${row.invoice.trim()}:${row.customerCode?.trim() ?? ""}:${row.customerStore?.trim() ?? ""}`,
    branch: row.branch, invoice: row.invoice.trim(), series: row.series.trim(), issueDate: row.issueDate,
    customerName: String(row.customerName ?? "").trim(), totalValue: row.totalValue,
    accessKey: validNfeKey(row.accessKey.trim()) ? row.accessKey.trim() : "",
    nfeStatusCode: "T", tssAuthorized: null, tssError: null, tssCheckedAt: null,
  };
}

export async function readMonitorSnapshot(date: string, branch: string): Promise<MonitorSnapshot | null> {
  if (!env.DB) return null;
  const stored = await env.DB.prepare("SELECT value FROM site_state WHERE key = ?")
    .bind(monitorSnapshotKey(date, branch)).first<{ value: string }>();
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored.value) as MonitorSnapshot;
    return parsed.date === date && parsed.branch === branch && Array.isArray(parsed.records) ? parsed : null;
  } catch { return null; }
}

async function saveMonitorSnapshot(snapshot: MonitorSnapshot): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(monitorSnapshotKey(snapshot.date, snapshot.branch), JSON.stringify(snapshot)).run();
}

export async function syncMonitorBranch(branch: string, date: string): Promise<MonitorSnapshot> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  if (!validMonitorDate(date)) throw new Error("Data inválida para o Monitor.");
  const previous = await readMonitorSnapshot(date, branch);
  try {
    const base = env.SFT_API_BASE_URL?.trim();
    const credentials = await getStoredSftCredentials();
    if (!base || !credentials) throw new Error("Acesso guardado ao Protheus indisponível.");
    let total = 0, green = 0, blue = 0;
    const records: MonitorRecord[] = [];
    let page = 1, totalPages = 1;
    do {
      const result = await listIssuedMonitorPage(base, branch, date, page, credentials);
      totalPages = result.totalPages;
      if (totalPages > 100) throw new Error("Consulta SF2 excedeu 100 páginas; nenhuma atualização parcial foi gravada.");
      for (const row of result.records) {
        const status = monitorStatus(row);
        if (status === "skip") continue;
        total++;
        if (status === "green") green++;
        if (status === "blue") { blue++; records.push(monitorRecord(row)); }
      }
      page++;
    } while (page <= totalPages);

    // Reaproveita confirmações recentes e distribui a cota horária entre as demais notas.
    // As não consultadas permanecem "sem confirmação", nunca "não autorizadas".
    const previousById = new Map(previous?.records.map((row) => [row.id, row]) ?? []);
    const now = Date.now();
    for (const row of records) {
      const old = previousById.get(row.id);
      const age = old?.tssCheckedAt ? now - Date.parse(old.tssCheckedAt) : Infinity;
      if (old && old.accessKey === row.accessKey && Number.isFinite(age) && age < 24 * 60 * 60_000) {
        row.tssAuthorized = old.tssAuthorized;
        row.tssError = old.tssError;
        row.tssCheckedAt = old.tssCheckedAt;
      }
    }
    const due = records.filter((row) => {
      if (!row.tssCheckedAt) return true;
      const age = now - Date.parse(row.tssCheckedAt);
      return !Number.isFinite(age) || age >= (row.tssAuthorized === true ? 6 : 1) * 60 * 60_000;
    });
    const unchecked = due.filter((row) => !row.tssCheckedAt);
    const expired = due.filter((row) => row.tssCheckedAt);
    const rotate = (rows: MonitorRecord[]) => {
      if (!rows.length) return rows;
      const offset = (Math.floor(now / 3_600_000) * 12) % rows.length;
      return [...rows.slice(offset), ...rows.slice(0, offset)];
    };
    const selected = [...rotate(unchecked), ...rotate(expired)].slice(0, 12);
    for (let start = 0; start < selected.length; start += 4) {
      await Promise.all(selected.slice(start, start + 4).map(async (row) => {
        try {
          const note = await fetchIssuedNfe(base, branch, row.invoice, row.series, credentials);
          row.tssCheckedAt = new Date().toISOString();
          if (!note) { row.tssAuthorized = null; row.tssError = "NF-e não localizada na consulta ao TSS."; return; }
          if (note.error?.trim()) { row.tssAuthorized = null; row.tssError = note.error.slice(0, 200); return; }
          if (row.accessKey && note.accessKey !== row.accessKey) {
            row.tssAuthorized = null;
            row.tssError = "A chave da SF2 difere da chave retornada pelo TSS.";
            return;
          }
          row.tssAuthorized = note.foundInTss && note.authorized && !note.canceled && !note.deletedInProtheus &&
            validNfeKey(note.accessKey) && Boolean(note.protocol?.trim());
          row.tssError = null;
        } catch (error) {
          row.tssAuthorized = null;
          row.tssCheckedAt = new Date().toISOString();
          row.tssError = error instanceof Error ? error.message.slice(0, 200) : "Falha na conferência com o TSS.";
        }
      }));
    }
    const snapshot: MonitorSnapshot = { branch, date, status: "ok", checkedAt: new Date().toISOString(),
      error: null, errorAt: null, total, green, blue, records };
    await saveMonitorSnapshot(snapshot);
    return snapshot;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 250) : "Falha na consulta SF2.";
    const snapshot: MonitorSnapshot = previous
      ? { ...previous, status: "error", error: message, errorAt: new Date().toISOString() }
      : { branch, date, status: "error", checkedAt: null, error: message, errorAt: new Date().toISOString(),
        total: 0, green: 0, blue: 0, records: [] };
    await saveMonitorSnapshot(snapshot);
    throw error;
  }
}

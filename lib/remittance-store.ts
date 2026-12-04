import { env } from "cloudflare:workers";
import type { FiscalActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import type { TrackedRemittance } from "@/lib/remittance-api";

function database() {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  return env.DB;
}

function canAccess(item: TrackedRemittance, actor: FiscalActor): boolean {
  return branchAllowed(actor.portalAccess, item.branch) &&
    (actor.owner || item.assignee === actor.username || item.coAssignee === actor.username);
}

export async function listTrackedRemittances(actor: FiscalActor): Promise<TrackedRemittance[]> {
  const rows = await database().prepare("SELECT value FROM site_state WHERE key LIKE 'remittance:%' ORDER BY key LIMIT 1000")
    .all<{ value: string }>();
  return rows.results.flatMap((row) => {
    try {
      const item = JSON.parse(row.value) as TrackedRemittance;
      return item && typeof item.key === "string" && typeof item.branch === "string" &&
        canAccess(item, actor) ? [item] : [];
    } catch { return []; }
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getTrackedRemittance(key: string, actor: FiscalActor): Promise<TrackedRemittance | null> {
  if (!/^remittance:01\d{2}:[A-Za-z0-9]{1,5}:\d{1,12}$/.test(key)) return null;
  const row = await database().prepare("SELECT value FROM site_state WHERE key = ?").bind(key).first<{ value: string }>();
  if (!row) return null;
  const item = JSON.parse(row.value) as TrackedRemittance;
  return item.key === key && canAccess(item, actor) ? item : null;
}

export async function insertTrackedRemittance(item: TrackedRemittance): Promise<boolean> {
  const result = await database().prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING")
    .bind(item.key, JSON.stringify(item)).run();
  return Boolean(result.meta.changes);
}

export async function mutateTrackedRemittance(key: string, actor: FiscalActor,
  change: (item: TrackedRemittance) => TrackedRemittance): Promise<TrackedRemittance | null> {
  if (!/^remittance:01\d{2}:[A-Za-z0-9]{1,5}:\d{1,12}$/.test(key)) return null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await database().prepare("SELECT value FROM site_state WHERE key = ?").bind(key).first<{ value: string }>();
    if (!row) return null;
    const current = JSON.parse(row.value) as TrackedRemittance;
    if (current.key !== key || !canAccess(current, actor)) return null;
    const updated = change(current);
    const result = await database().prepare("UPDATE site_state SET value = ? WHERE key = ? AND value = ?")
      .bind(JSON.stringify(updated), key, row.value).run();
    if (result.meta.changes) return updated;
  }
  throw new Error("A nota foi alterada simultaneamente. Tente salvar novamente.");
}

export async function deleteTrackedRemittance(key: string): Promise<void> {
  await database().prepare("DELETE FROM site_state WHERE key = ?").bind(key).run();
}

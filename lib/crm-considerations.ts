import { env } from "cloudflare:workers";

export type CrmConsideration = {
  key: string;
  seller: string;
  fromMonth: string;
  toMonth: string;
  branch: string;
  sellerFilter: string;
  comment: string;
  snapshot: Record<string, unknown>;
  updatedAt: string;
};

export type AdminCrmConsideration = CrmConsideration & { username: string };

type StoredConsideration = Omit<CrmConsideration, "snapshot"> & { snapshot: string };

export function crmConsiderationKey(username: string, seller: string, fromMonth: string, toMonth: string, branch: string, sellerFilter: string): string {
  return JSON.stringify([username, seller, fromMonth, toMonth, branch, sellerFilter]);
}

export async function listCrmConsiderations(username: string): Promise<CrmConsideration[]> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("SELECT key, seller, from_month AS fromMonth, to_month AS toMonth, branch, seller_filter AS sellerFilter, comment, snapshot, updated_at AS updatedAt FROM crm_considerations WHERE username = ? ORDER BY updated_at DESC")
    .bind(username).all<StoredConsideration>();
  return result.results.map((item) => ({ ...item, snapshot: JSON.parse(item.snapshot) as Record<string, unknown> }));
}

export async function listAllCrmConsiderations(): Promise<AdminCrmConsideration[]> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("SELECT key, username, seller, from_month AS fromMonth, to_month AS toMonth, branch, seller_filter AS sellerFilter, comment, snapshot, updated_at AS updatedAt FROM crm_considerations ORDER BY updated_at DESC")
    .all<StoredConsideration & { username: string }>();
  return result.results.map((item) => ({ ...item, snapshot: JSON.parse(item.snapshot) as Record<string, unknown> }));
}

export async function getCrmConsideration(username: string, key: string): Promise<CrmConsideration | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const item = await env.DB.prepare("SELECT key, seller, from_month AS fromMonth, to_month AS toMonth, branch, seller_filter AS sellerFilter, comment, snapshot, updated_at AS updatedAt FROM crm_considerations WHERE username = ? AND key = ?")
    .bind(username, key).first<StoredConsideration>();
  return item ? { ...item, snapshot: JSON.parse(item.snapshot) as Record<string, unknown> } : null;
}

export async function saveCrmConsideration(username: string, item: Omit<CrmConsideration, "key" | "updatedAt">): Promise<CrmConsideration> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const key = crmConsiderationKey(username, item.seller, item.fromMonth, item.toMonth, item.branch, item.sellerFilter);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare("INSERT INTO crm_considerations (key, username, seller, from_month, to_month, branch, seller_filter, comment, snapshot, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET comment=excluded.comment, snapshot=excluded.snapshot, updated_at=excluded.updated_at")
    .bind(key, username, item.seller, item.fromMonth, item.toMonth, item.branch, item.sellerFilter, item.comment, JSON.stringify(item.snapshot), updatedAt).run();
  return { ...item, key, updatedAt };
}

export async function deleteCrmConsideration(username: string, key: string): Promise<boolean> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("DELETE FROM crm_considerations WHERE username = ? AND key = ?")
    .bind(username, key).run();
  return result.meta.changes > 0;
}

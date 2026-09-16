import { env } from "cloudflare:workers";

export const ownerEmail = "cristian.silva@liderdrywall.com";

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isOwner(email: string): boolean {
  return normalizeEmail(email) === ownerEmail;
}

export type AllowedViewer = { email: string; addedAt: string };

export async function mayView(email: string): Promise<boolean> {
  if (isOwner(email)) return true;
  if (!env.DB) return false;
  try {
    const row = await env.DB.prepare(
      "SELECT email FROM allowed_viewers WHERE email = ? LIMIT 1",
    ).bind(normalizeEmail(email)).first<{ email: string }>();
    return Boolean(row);
  } catch (error) {
    console.error("Falha ao verificar permissão de consulta:", error);
    return false;
  }
}

export async function listAllowedViewers(): Promise<AllowedViewer[]> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare(
    "SELECT email, added_at AS addedAt FROM allowed_viewers ORDER BY email",
  ).all<AllowedViewer>();
  return result.results;
}

export async function addAllowedViewer(email: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare(
    "INSERT OR IGNORE INTO allowed_viewers (email, added_at, added_by) VALUES (?, ?, ?)",
  ).bind(normalizeEmail(email), new Date().toISOString(), ownerEmail).run();
}

export async function removeAllowedViewer(email: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("DELETE FROM allowed_viewers WHERE email = ?")
    .bind(normalizeEmail(email)).run();
}

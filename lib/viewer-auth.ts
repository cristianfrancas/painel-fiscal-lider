import { env } from "cloudflare:workers";
import { cookies } from "next/headers";
import { crmNamesForBranchCodes, parsePortalAccess, type PortalAccess } from "@/lib/portal-access";

const cookieName = "__Host-lider_viewer";
const sessionSeconds = 12 * 60 * 60;
// Cloudflare WebCrypto limits each PBKDF2 call to 100,000 iterations.
const passwordIterations = 100_000;
const passwordRounds = 4;
const passwordAlgorithm = "pbkdf2-sha256x4";
const encoder = new TextEncoder();

type AccountRow = {
  username: string;
  passwordHash: string;
  active: number;
  mustChangePassword: number;
  lockedUntil: string | null;
};

export type ViewerAccount = {
  username: string;
  active: boolean;
  fiscalAccess: boolean;
  adjustmentAccess: boolean;
  toolboxAccess: boolean;
  crmAccess: boolean;
  crmModalitiesAccess: boolean;
  crmBranches: string[];
  crmBranch: string | null;
  transfersAccess: boolean;
  orderInvoiceAccess: boolean;
  xmlAccess: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  portalAccess: PortalAccess;
};

export type ViewerSession = {
  username: string;
  fiscalAccess: boolean;
  adjustmentAccess: boolean;
  toolboxAccess: boolean;
  crmAccess: boolean;
  crmModalitiesAccess: boolean;
  crmBranches: string[];
  transfersAccess: boolean;
  orderInvoiceAccess: boolean;
  xmlAccess: boolean;
  mustChangePassword: boolean;
  portalAccess: PortalAccess;
};

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function validUsername(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(value);
}

export function validPassword(value: string): boolean {
  return /^\d{6}$/.test(value);
}

function parseCrmBranches(value: string | null): string[] {
  if (!value) return [];
  if (!value.startsWith("[")) return [value];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((branch) => typeof branch === "string" && branch.trim())) return parsed;
  } catch { /* An invalid saved scope must never become unrestricted access. */ }
  return [value];
}

function storedCrmBranches(branches: string[]): string | null {
  const normalized = [...new Set(branches)].sort((a, b) => a.localeCompare(b, "pt-BR"));
  return normalized.length === 0 ? null : normalized.length === 1 ? normalized[0] : JSON.stringify(normalized);
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function unbase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function derivePassword(password: string, salt: Uint8Array): Promise<Uint8Array> {
  let material = encoder.encode(password);
  for (let round = 0; round < passwordRounds; round += 1) {
    const key = await crypto.subtle.importKey("raw", material, "PBKDF2", false, ["deriveBits"]);
    material = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt).buffer, iterations: passwordIterations }, key, 256,
    ));
  }
  return material;
}

async function passwordHash(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${passwordAlgorithm}$${passwordIterations}$${base64(salt)}$${base64(await derivePassword(password, salt))}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, iterations, saltText, hashText] = stored.split("$");
  if (algorithm !== passwordAlgorithm || Number(iterations) !== passwordIterations || !saltText || !hashText) return false;
  try {
    const expected = unbase64(hashText);
    const actual = await derivePassword(password, unbase64(saltText));
    if (expected.length !== actual.length) return false;
    let difference = 0;
    for (let i = 0; i < expected.length; i += 1) difference |= expected[i] ^ actual[i];
    return difference === 0;
  } catch {
    return false;
  }
}

async function tokenHash(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  return base64(randomBytes(32)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function sessionCookie(token: string): string {
  return `${cookieName}=${token}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearSessionCookie(): string {
  return `${cookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

async function currentToken(): Promise<string | null> {
  const token = (await cookies()).get(cookieName)?.value ?? "";
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export async function getViewerSession(): Promise<ViewerSession | null> {
  const token = await currentToken();
  if (!token || !env.DB) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT a.username, a.fiscal_access AS fiscalAccess, a.adjustment_access AS adjustmentAccess, a.toolbox_access AS toolboxAccess, a.crm_access AS crmAccess, a.crm_modalities_access AS crmModalitiesAccess, a.crm_branch AS crmBranch, a.transfers_access AS transfersAccess, a.order_invoice_access AS orderInvoiceAccess, a.xml_access AS xmlAccess, a.must_change_password AS mustChangePassword FROM viewer_sessions s JOIN viewer_accounts a ON a.username = s.username WHERE s.token_hash = ? AND s.expires_at > ? AND a.active = 1 LIMIT 1",
    ).bind(await tokenHash(token), new Date().toISOString()).first<{ username: string; fiscalAccess: number; adjustmentAccess: number; toolboxAccess: number; crmAccess: number; crmModalitiesAccess: number; crmBranch: string | null; transfersAccess: number; orderInvoiceAccess: number; xmlAccess: number; mustChangePassword: number }>();
    if (!row) return null;
    const oldBranches = parseCrmBranches(row.crmBranch);
    const saved = await env.DB.prepare("SELECT value FROM site_state WHERE key = ? LIMIT 1")
      .bind(`viewer_access:${row.username}`).first<{ value: string }>();
    const portalAccess = parsePortalAccess(saved?.value ?? null, {
      fiscalAccess: Boolean(row.fiscalAccess), adjustmentAccess: Boolean(row.adjustmentAccess), toolboxAccess: Boolean(row.toolboxAccess),
      crmAccess: Boolean(row.crmAccess), crmModalitiesAccess: Boolean(row.crmModalitiesAccess), crmBranches: oldBranches,
      transfersAccess: Boolean(row.transfersAccess), orderInvoiceAccess: Boolean(row.orderInvoiceAccess), xmlAccess: Boolean(row.xmlAccess),
    });
    const modules = portalAccess.modules;
    return { username: row.username, fiscalAccess: modules.apuracao, adjustmentAccess: modules.ajustes,
      toolboxAccess: modules.agenda || modules.parcelamentos || modules.retidos,
      crmAccess: modules.crm, crmModalitiesAccess: modules.modalidadesCrm,
      crmBranches: saved ? crmNamesForBranchCodes(portalAccess.branchCodes) : oldBranches,
      transfersAccess: modules.transferencias, orderInvoiceAccess: modules.pedidoNf, xmlAccess: modules.xml,
      mustChangePassword: Boolean(row.mustChangePassword), portalAccess };
  } catch (error) {
    console.error("Falha ao verificar a sessão de consulta:", error);
    return null;
  }
}

export async function listViewerAccounts(): Promise<ViewerAccount[]> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare(
    "SELECT username, active, fiscal_access AS fiscalAccess, adjustment_access AS adjustmentAccess, toolbox_access AS toolboxAccess, crm_access AS crmAccess, crm_modalities_access AS crmModalitiesAccess, crm_branch AS crmBranch, transfers_access AS transfersAccess, order_invoice_access AS orderInvoiceAccess, xml_access AS xmlAccess, must_change_password AS mustChangePassword, created_at AS createdAt, last_login_at AS lastLoginAt FROM viewer_accounts ORDER BY username",
  ).all<{ username: string; active: number; fiscalAccess: number; adjustmentAccess: number; toolboxAccess: number; crmAccess: number; crmModalitiesAccess: number; crmBranch: string | null; transfersAccess: number; orderInvoiceAccess: number; xmlAccess: number; mustChangePassword: number; createdAt: string; lastLoginAt: string | null }>();
  const accessRows = await env.DB.prepare("SELECT key, value FROM site_state WHERE key LIKE 'viewer_access:%'").all<{ key: string; value: string }>();
  const accessByUser = new Map(accessRows.results.map((item) => [item.key.slice("viewer_access:".length), item.value]));
  return result.results.map((row) => {
    const crmBranches = parseCrmBranches(row.crmBranch);
    const saved = accessByUser.get(row.username) ?? null;
    const portalAccess = parsePortalAccess(saved, {
      fiscalAccess: Boolean(row.fiscalAccess), adjustmentAccess: Boolean(row.adjustmentAccess), toolboxAccess: Boolean(row.toolboxAccess),
      crmAccess: Boolean(row.crmAccess), crmModalitiesAccess: Boolean(row.crmModalitiesAccess), crmBranches,
      transfersAccess: Boolean(row.transfersAccess), orderInvoiceAccess: Boolean(row.orderInvoiceAccess), xmlAccess: Boolean(row.xmlAccess),
    });
    const modules = portalAccess.modules;
    const effectiveCrmBranches = saved ? crmNamesForBranchCodes(portalAccess.branchCodes) : crmBranches;
    return { ...row, crmBranch: effectiveCrmBranches.join(", ") || null, crmBranches: effectiveCrmBranches,
      active: Boolean(row.active), fiscalAccess: modules.apuracao, adjustmentAccess: modules.ajustes,
      toolboxAccess: modules.agenda || modules.parcelamentos || modules.retidos,
      crmAccess: modules.crm, crmModalitiesAccess: modules.modalidadesCrm,
      transfersAccess: modules.transferencias, orderInvoiceAccess: modules.pedidoNf, xmlAccess: modules.xml,
      mustChangePassword: Boolean(row.mustChangePassword), portalAccess };
  });
}

export async function setViewerPortalAccess(username: string, access: PortalAccess): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const modules = access.modules;
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(`viewer_access:${username}`, JSON.stringify(access)),
    env.DB.prepare("UPDATE viewer_accounts SET fiscal_access = ?, adjustment_access = ?, toolbox_access = ?, crm_access = ?, crm_modalities_access = ?, transfers_access = ?, order_invoice_access = ?, xml_access = ?, updated_at = ? WHERE username = ?")
      .bind(Number(modules.apuracao), Number(modules.ajustes), Number(modules.agenda || modules.parcelamentos || modules.retidos),
        Number(modules.crm), Number(modules.modalidadesCrm), Number(modules.transferencias), Number(modules.pedidoNf), Number(modules.xml), now, username),
  ]);
}

export async function createViewerAccount(username: string, password: string, crmBranches: string[] = []): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO viewer_accounts (username, password_hash, active, crm_access, crm_branch, transfers_access, must_change_password, failed_attempts, created_at, updated_at) VALUES (?, ?, 1, ?, ?, 0, 1, 0, ?, ?)",
  ).bind(username, await passwordHash(password), crmBranches.length ? 1 : 0, storedCrmBranches(crmBranches), now, now).run();
}

export async function setViewerCrmBranches(username: string, crmBranches: string[]): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET crm_branch = ?, updated_at = ? WHERE username = ?")
    .bind(storedCrmBranches(crmBranches), new Date().toISOString(), username).run();
}

export async function deleteViewerAccount(username: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM viewer_sessions WHERE username = ?").bind(username),
    env.DB.prepare("DELETE FROM crm_considerations WHERE username = ?").bind(username),
    env.DB.prepare("DELETE FROM site_state WHERE key = ?").bind(`viewer_access:${username}`),
    env.DB.prepare("DELETE FROM viewer_accounts WHERE username = ?").bind(username),
  ]);
}

export async function setViewerActive(username: string, active: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE viewer_accounts SET active = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE username = ?")
      .bind(active ? 1 : 0, now, username),
    env.DB.prepare("DELETE FROM viewer_sessions WHERE username = ?").bind(username),
  ]);
}

export async function setViewerFiscalAccess(username: string, fiscalAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET fiscal_access = ?, adjustment_access = CASE WHEN ? = 0 THEN 0 ELSE adjustment_access END, updated_at = ? WHERE username = ?")
    .bind(fiscalAccess ? 1 : 0, fiscalAccess ? 1 : 0, new Date().toISOString(), username).run();
}

export async function setViewerAdjustmentAccess(username: string, adjustmentAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("UPDATE viewer_accounts SET adjustment_access = ?, updated_at = ? WHERE username = ? AND fiscal_access = 1")
    .bind(adjustmentAccess ? 1 : 0, new Date().toISOString(), username).run();
  if (!result.meta.changes) throw new Error("Libere a Apuração Fiscal antes de conceder Ajustes Fiscais.");
}

export async function setViewerToolboxAccess(username: string, toolboxAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET toolbox_access = ?, updated_at = ? WHERE username = ?")
    .bind(toolboxAccess ? 1 : 0, new Date().toISOString(), username).run();
}

export async function setViewerCrmAccess(username: string, crmAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET crm_access = ?, crm_modalities_access = CASE WHEN ? = 0 THEN 0 ELSE crm_modalities_access END, updated_at = ? WHERE username = ?")
    .bind(crmAccess ? 1 : 0, crmAccess ? 1 : 0, new Date().toISOString(), username).run();
}

export async function setViewerCrmModalitiesAccess(username: string, granted: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("UPDATE viewer_accounts SET crm_modalities_access = ?, updated_at = ? WHERE username = ? AND crm_access = 1")
    .bind(granted ? 1 : 0, new Date().toISOString(), username).run();
  if (!result.meta.changes) throw new Error("Libere o CRM antes de conceder NFE e NFS-E.");
}

export async function setViewerTransfersAccess(username: string, transfersAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET transfers_access = ?, updated_at = ? WHERE username = ?")
    .bind(transfersAccess ? 1 : 0, new Date().toISOString(), username).run();
}

export async function setViewerOrderInvoiceAccess(username: string, orderInvoiceAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET order_invoice_access = ?, updated_at = ? WHERE username = ?")
    .bind(orderInvoiceAccess ? 1 : 0, new Date().toISOString(), username).run();
}

export async function setViewerXmlAccess(username: string, xmlAccess: boolean): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("UPDATE viewer_accounts SET xml_access = ?, updated_at = ? WHERE username = ?")
    .bind(xmlAccess ? 1 : 0, new Date().toISOString(), username).run();
}

export async function resetViewerPassword(username: string, password: string): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.batch([
    env.DB.prepare("UPDATE viewer_accounts SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE username = ?")
      .bind(await passwordHash(password), new Date().toISOString(), username),
    env.DB.prepare("DELETE FROM viewer_sessions WHERE username = ?").bind(username),
  ]);
}

async function registerFailedPassword(username: string, now: Date): Promise<void> {
  const nowText = now.toISOString();
  await env.DB!.prepare(
    "UPDATE viewer_accounts SET failed_attempts = CASE WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1 WHEN failed_attempts >= 4 THEN 0 ELSE failed_attempts + 1 END, locked_until = CASE WHEN locked_until IS NOT NULL AND locked_until <= ? THEN NULL WHEN failed_attempts >= 4 THEN ? ELSE locked_until END WHERE username = ?",
  ).bind(nowText, nowText, new Date(now.getTime() + 15 * 60_000).toISOString(), username).run();
}

export async function loginViewer(username: string, password: string): Promise<{ token: string; mustChangePassword: boolean } | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const row = await env.DB.prepare(
    "SELECT username, password_hash AS passwordHash, active, must_change_password AS mustChangePassword, locked_until AS lockedUntil FROM viewer_accounts WHERE username = ? LIMIT 1",
  ).bind(username).first<AccountRow>();
  const now = new Date();
  if (!row || !row.active || (row.lockedUntil && row.lockedUntil > now.toISOString())) return null;
  if (!(await verifyPassword(password, row.passwordHash))) {
    await registerFailedPassword(username, now);
    return null;
  }
  const token = newToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM viewer_sessions WHERE expires_at <= ?").bind(now.toISOString()),
    env.DB.prepare("UPDATE viewer_accounts SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE username = ?")
      .bind(now.toISOString(), username),
    env.DB.prepare("INSERT INTO viewer_sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await tokenHash(token), username, now.toISOString(), new Date(now.getTime() + sessionSeconds * 1000).toISOString()),
  ]);
  return { token, mustChangePassword: Boolean(row.mustChangePassword) };
}

export async function changeViewerPassword(username: string, currentPassword: string, nextPassword: string): Promise<string | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const row = await env.DB.prepare("SELECT password_hash AS passwordHash, locked_until AS lockedUntil FROM viewer_accounts WHERE username = ? AND active = 1 LIMIT 1")
    .bind(username).first<{ passwordHash: string; lockedUntil: string | null }>();
  const now = new Date();
  if (!row || (row.lockedUntil && row.lockedUntil > now.toISOString())) return null;
  if (!(await verifyPassword(currentPassword, row.passwordHash))) {
    await registerFailedPassword(username, now);
    return null;
  }
  if (currentPassword === nextPassword) throw new Error("Escolha uma senha diferente da atual.");
  const token = newToken();
  await env.DB.batch([
    env.DB.prepare("UPDATE viewer_accounts SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE username = ?")
      .bind(await passwordHash(nextPassword), now.toISOString(), username),
    env.DB.prepare("DELETE FROM viewer_sessions WHERE username = ?").bind(username),
    env.DB.prepare("INSERT INTO viewer_sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await tokenHash(token), username, now.toISOString(), new Date(now.getTime() + sessionSeconds * 1000).toISOString()),
  ]);
  return token;
}

export async function logoutViewer(): Promise<void> {
  const token = await currentToken();
  if (!token || !env.DB) return;
  await env.DB.prepare("DELETE FROM viewer_sessions WHERE token_hash = ?").bind(await tokenHash(token)).run();
}

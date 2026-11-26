import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const accounts = new Map();
const sessions = new Map();

class Statement {
  constructor(sql) { this.sql = sql; this.args = []; }
  bind(...args) { this.args = args; return this; }
  async first() {
    if (this.sql.includes("FROM viewer_sessions s JOIN")) {
      const session = sessions.get(this.args[0]);
      const account = session && accounts.get(session.username);
      return session && session.expiresAt > this.args[1] && account?.active
        ? { username: account.username, mustChangePassword: account.mustChangePassword } : null;
    }
    const account = accounts.get(this.args[0]);
    if (!account) return null;
    if (this.sql.includes("AND active = 1") && !account.active) return null;
    return { ...account };
  }
  async all() {
    return { results: [...accounts.values()].map((account) => ({ ...account })) };
  }
  async run() {
    const sql = this.sql;
    const args = this.args;
    if (sql.startsWith("INSERT INTO viewer_accounts")) {
      accounts.set(args[0], { username: args[0], passwordHash: args[1], active: 1, mustChangePassword: 1, failedAttempts: 0, lockedUntil: null, createdAt: args[2], updatedAt: args[3], lastLoginAt: null });
    } else if (sql.startsWith("INSERT INTO viewer_sessions")) {
      sessions.set(args[0], { username: args[1], expiresAt: args[3] });
    } else if (sql.startsWith("DELETE FROM viewer_sessions WHERE expires_at")) {
      for (const [key, session] of sessions) if (session.expiresAt <= args[0]) sessions.delete(key);
    } else if (sql.startsWith("DELETE FROM viewer_sessions WHERE username")) {
      for (const [key, session] of sessions) if (session.username === args[0]) sessions.delete(key);
    } else if (sql.startsWith("DELETE FROM viewer_sessions WHERE token_hash")) {
      sessions.delete(args[0]);
    } else if (sql.includes("SET failed_attempts = CASE")) {
      const account = accounts.get(args[3]);
      account.failedAttempts += 1;
      if (account.failedAttempts >= 5) { account.failedAttempts = 0; account.lockedUntil = args[2]; }
    } else if (sql.includes("SET failed_attempts = 0, locked_until = NULL, last_login_at")) {
      const account = accounts.get(args[1]);
      account.failedAttempts = 0; account.lockedUntil = null; account.lastLoginAt = args[0];
    } else if (sql.includes("SET password_hash = ?, must_change_password = 0")) {
      const account = accounts.get(args[2]);
      account.passwordHash = args[0]; account.mustChangePassword = 0;
      account.failedAttempts = 0; account.lockedUntil = null;
    } else if (sql.includes("SET password_hash = ?, must_change_password = 1")) {
      const account = accounts.get(args[2]);
      account.passwordHash = args[0]; account.mustChangePassword = 1;
      account.failedAttempts = 0; account.lockedUntil = null;
    } else if (sql.includes("SET active = ?")) {
      const account = accounts.get(args[2]);
      account.active = args[0]; account.failedAttempts = 0; account.lockedUntil = null;
    } else {
      throw new Error(`Unhandled test SQL: ${sql}`);
    }
    return { meta: { changes: 1 } };
  }
}

globalThis.__viewerTestEnv = { DB: {
  prepare(sql) { return new Statement(sql); },
  async batch(statements) { return Promise.all(statements.map((statement) => statement.run())); },
} };
globalThis.__viewerTestCookie = "";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") return { url: "data:text/javascript,export const env=globalThis.__viewerTestEnv", shortCircuit: true };
    if (specifier === "next/headers") return { url: "data:text/javascript,export async function cookies(){return {get(){return {value:globalThis.__viewerTestCookie}}}}", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const auth = await import("../lib/viewer-auth.ts");

test("visualizador troca a senha e perde a sessão ao bloquear a conta", async () => {
  assert.ok(auth.validUsername("filial.porto_1"));
  assert.equal(auth.validPassword("curta"), false);
  await auth.createViewerAccount("filial.porto_1", "Temporaria-2026-forte");
  assert.match(accounts.get("filial.porto_1").passwordHash, /^pbkdf2-sha256x4\$100000\$/);
  assert.equal((await auth.listViewerAccounts())[0].mustChangePassword, true);
  const first = await auth.loginViewer("filial.porto_1", "Temporaria-2026-forte");
  assert.equal(first.mustChangePassword, true);
  globalThis.__viewerTestCookie = first.token;
  assert.deepEqual(await auth.getViewerSession(), { username: "filial.porto_1", mustChangePassword: true });
  const secondToken = await auth.changeViewerPassword("filial.porto_1", "Temporaria-2026-forte", "Minha-senha-definitiva-2026");
  assert.ok(secondToken);
  assert.equal(await auth.getViewerSession(), null);
  globalThis.__viewerTestCookie = secondToken;
  assert.deepEqual(await auth.getViewerSession(), { username: "filial.porto_1", mustChangePassword: false });
  await auth.setViewerActive("filial.porto_1", false);
  assert.equal(await auth.getViewerSession(), null);
  assert.equal(await auth.loginViewer("filial.porto_1", "Minha-senha-definitiva-2026"), null);
  await auth.setViewerActive("filial.porto_1", true);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(await auth.loginViewer("filial.porto_1", "senha-incorreta-2026"), null);
  }
  assert.equal(await auth.loginViewer("filial.porto_1", "Minha-senha-definitiva-2026"), null);
  await auth.resetViewerPassword("filial.porto_1", "Nova-temporaria-2026-forte");
  const resetLogin = await auth.loginViewer("filial.porto_1", "Nova-temporaria-2026-forte");
  assert.equal(resetLogin.mustChangePassword, true);
  globalThis.__viewerTestCookie = resetLogin.token;
  await auth.logoutViewer();
  assert.equal(await auth.getViewerSession(), null);
});

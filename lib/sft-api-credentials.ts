import { env } from "cloudflare:workers";
import type { FiscalBookCredentials } from "@/lib/fiscal-book-api";

const storageKey = "sft_api_credentials";

function bytesToBase64(bytes: Uint8Array): string {
  let value = "";
  for (const byte of bytes) value += String.fromCharCode(byte);
  return btoa(value);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function encryptionKey(): Promise<CryptoKey> {
  const encoded = env.SFT_CREDENTIAL_KEY;
  if (!encoded) throw new Error("A chave de proteção do acesso à SFT não está configurada.");
  const raw = base64ToBytes(encoded);
  if (raw.byteLength !== 32) throw new Error("A chave de proteção do acesso à SFT é inválida.");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function getStoredSftCredentials(): Promise<FiscalBookCredentials | null> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const row = await env.DB.prepare("SELECT value FROM site_state WHERE key = ? LIMIT 1").bind(storageKey).first<{ value: string }>();
  if (!row) return null;
  const stored = JSON.parse(row.value) as { version: number; iv: string; data: string };
  if (stored.version !== 1 || !stored.iv || !stored.data) throw new Error("Acesso salvo à SFT inválido.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(stored.iv) }, await encryptionKey(), base64ToBytes(stored.data));
  const credentials = JSON.parse(new TextDecoder().decode(plain)) as FiscalBookCredentials;
  if (!credentials.username || !credentials.password) throw new Error("Acesso salvo à SFT incompleto.");
  return credentials;
}

export async function saveSftCredentials(credentials: FiscalBookCredentials): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  if (!credentials.username.trim() || !credentials.password || credentials.username.length > 128 || credentials.password.length > 256) {
    throw new Error("Informe um usuário e uma senha válidos do Protheus.");
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(),
    new TextEncoder().encode(JSON.stringify({ username: credentials.username.trim(), password: credentials.password }))));
  await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(storageKey, JSON.stringify({ version: 1, iv: bytesToBase64(iv), data: bytesToBase64(data) })).run();
}

export async function removeSftCredentials(): Promise<void> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  await env.DB.prepare("DELETE FROM site_state WHERE key = ?").bind(storageKey).run();
}

import { env } from "cloudflare:workers";

export async function issuedDanfe(xml: Uint8Array, accessKey: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!env.BUCKET) throw new Error("Armazenamento do DANFE indisponível.");
  const key = `issued-nfe/danfe/${accessKey}.pdf`;
  const cached = await env.BUCKET.get(key);
  if (cached) return new Uint8Array(await cached.arrayBuffer());
  const apiKey = env.MEUDANFE_API_KEY?.trim();
  if (!apiKey) throw new Error("Conversão para DANFE não configurada.");
  if (xml.byteLength > 5_000_000) throw new Error("XML grande demais para conversão.");
  const response = await fetch("https://api.meudanfe.com.br/v2/fd/convert/xml-to-da", {
    method: "POST", headers: { "Api-Key": apiKey, Accept: "application/json", "Content-Type": "text/plain; charset=utf-8" },
    body: new TextDecoder("utf-8", { fatal: true }).decode(xml), redirect: "manual", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Conversão para DANFE indisponível (HTTP ${response.status}).`);
  const result = await response.json().catch(() => null) as { data?: unknown; format?: unknown; type?: unknown } | null;
  if (result?.format !== "BASE64" || result.type !== "NFE" || typeof result.data !== "string" ||
    result.data.length > 14_000_000 || !/^[A-Za-z0-9+/=]+$/.test(result.data)) throw new Error("Resposta de conversão inválida.");
  const pdf = Uint8Array.from(atob(result.data), (char) => char.charCodeAt(0));
  if (pdf.byteLength > 10_000_000 || new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") throw new Error("PDF devolvido é inválido.");
  await env.BUCKET.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
  return pdf;
}

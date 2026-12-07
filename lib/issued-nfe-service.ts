import { env } from "cloudflare:workers";
import { fetchIssuedNfe, validatedIssuedXml } from "@/lib/issued-nfe-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { getTransferConfig } from "@/lib/transfer-store";

export type IssuedXmlFile = { accessKey: string; xml: Uint8Array<ArrayBuffer>; branch: string; invoice: string; series: string };

export async function loadIssuedXml(branch: string, invoice: string, series: string, expectedKey?: string): Promise<IssuedXmlFile | null> {
  if (!env.BUCKET) throw new Error("Armazenamento de XML indisponível.");
  const base = env.SFT_API_BASE_URL?.trim();
  const credentials = await getStoredSftCredentials();
  if (!base || !credentials) throw new Error("Acesso guardado ao Protheus indisponível.");
  const config = await getTransferConfig();
  const filial = config.branches.find((item) => item.code === branch && item.active && /^\d{14}$/.test(item.cnpj));
  if (!filial) throw new Error("Filial não cadastrada ou inativa.");
  const note = await fetchIssuedNfe(base, branch, invoice, series, credentials);
  if (!note) return null;
  // Confere o conteúdo devolvido pelo TSS antes de usar um arquivo já guardado.
  const returned = validatedIssuedXml(note, filial.cnpj, expectedKey);
  const objectKey = `issued-nfe/${branch}/${note.accessKey}.xml`;
  const cached = await env.BUCKET.get(objectKey);
  const xml = cached ? new Uint8Array(await cached.arrayBuffer()) : returned;
  if (!cached) await env.BUCKET.put(objectKey, returned, { httpMetadata: { contentType: "application/xml; charset=utf-8" } });
  return { accessKey: note.accessKey, xml, branch, invoice: note.invoice, series: note.series };
}

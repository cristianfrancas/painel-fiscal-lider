import type { NfseDocument } from "./nfse-distribution";

/** Current month plus the two previous calendar months in Brazil. */
export function nfseRecentStart(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10);
}

export function selectRecentNfseDocs(documents: NfseDocument[], cutoff: string, knownKeys: Iterable<string> = []): NfseDocument[] {
  const recentKeys = new Set(knownKeys);
  for (const doc of documents) if (doc.kind === "nfse" && doc.issueDate && doc.issueDate >= cutoff) recentKeys.add(doc.accessKey);
  return documents.filter((doc) => doc.kind === "nfse" ? Boolean(doc.issueDate && doc.issueDate >= cutoff) : recentKeys.has(doc.accessKey));
}

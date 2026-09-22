import { nfeKeyId } from "@/lib/nfe-keys";

type Candidate = { key: string; insertAt: number };

function* spedLines(bytes: Uint8Array): Generator<{ start: number; end: number }> {
  let start = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 10) { yield { start, end: i }; start = i + 1; }
  }
  if (start < bytes.length) yield { start, end: bytes.length };
}

function c100Candidate(bytes: Uint8Array, start: number, end: number, filial: string, decoder: TextDecoder): Candidate | null {
  if (end - start < 30 || bytes[start] !== 124 || bytes[start + 1] !== 67 || bytes[start + 2] !== 49 || bytes[start + 3] !== 48 || bytes[start + 4] !== 48 || bytes[start + 5] !== 124) return null;
  const fields = decoder.decode(bytes.subarray(start, end)).split("|");
  if (fields[1] !== "C100" || fields[5] !== "55" || fields[6] === "02" || fields[9]) return null;
  const key = nfeKeyId(filial, fields[7] ?? "", fields[8] ?? "");
  if (key.endsWith("||") || key.split("|").some((part) => !part)) return null;
  let pipes = 0;
  for (let i = start; i < end; i += 1) {
    if (bytes[i] === 124 && ++pipes === 9) return { key, insertAt: i + 1 };
  }
  return null;
}

export function missingSpedKeyIds(bytes: Uint8Array, filial: string): string[] {
  const decoder = new TextDecoder("windows-1252");
  const keys = new Set<string>();
  for (const line of spedLines(bytes)) {
    const candidate = c100Candidate(bytes, line.start, line.end, filial, decoder);
    if (candidate) keys.add(candidate.key);
  }
  return [...keys];
}

export function fillSpedKeys(bytes: Uint8Array, filial: string, keys: Map<string, string>): { output: Uint8Array; scanned: number; missing: number; filled: number; unmatched: number } {
  const decoder = new TextDecoder("windows-1252");
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let previous = 0;
  let scanned = 0;
  let missing = 0;
  let filled = 0;
  for (const line of spedLines(bytes)) {
    if (bytes[line.start] !== 124 || bytes[line.start + 1] !== 67 || bytes[line.start + 2] !== 49 || bytes[line.start + 3] !== 48 || bytes[line.start + 4] !== 48 || bytes[line.start + 5] !== 124) continue;
    scanned += 1;
    const candidate = c100Candidate(bytes, line.start, line.end, filial, decoder);
    if (!candidate) continue;
    missing += 1;
    const chave = keys.get(candidate.key);
    if (!chave) continue;
    chunks.push(bytes.subarray(previous, candidate.insertAt), encoder.encode(chave));
    previous = candidate.insertAt;
    filled += 1;
  }
  chunks.push(bytes.subarray(previous));
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(length);
  let cursor = 0;
  for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.length; }
  return { output, scanned, missing, filled, unmatched: missing - filled };
}

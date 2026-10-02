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

type Line = { start: number; end: number; contentEnd: number };
type Patch = { start: number; end: number; data: Uint8Array };

function record(bytes: Uint8Array, line: Line): string {
  if (bytes[line.start] !== 124) return "";
  let end = line.start + 1;
  while (end < line.contentEnd && bytes[end] !== 124 && end - line.start <= 6) end += 1;
  return bytes[end] === 124 ? String.fromCharCode(...bytes.subarray(line.start + 1, end)) : "";
}

function lineText(bytes: Uint8Array, line: Line): string {
  return new TextDecoder("windows-1252").decode(bytes.subarray(line.start, line.contentEnd));
}

function amount(value: string): number {
  if (!/^\d+(?:,\d{1,2})?$/.test(value)) throw new Error("Valor inválido no registro E110.");
  return Math.round(Number(value.replace(",", ".")) * 100);
}

function encodedAmount(cents: number): string { return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`; }

function editBytes(bytes: Uint8Array, patches: Patch[]): Uint8Array {
  patches.sort((a, b) => a.start - b.start || a.end - b.end);
  const chunks: Uint8Array[] = [];
  let previous = 0;
  for (const patch of patches) {
    if (patch.start < previous || patch.end < patch.start) throw new Error("As alterações do SPED se sobrepõem.");
    chunks.push(bytes.subarray(previous, patch.start), patch.data);
    previous = patch.end;
  }
  chunks.push(bytes.subarray(previous));
  const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let cursor = 0;
  for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.length; }
  return output;
}

// C100 é de nível 2; os registros C1xx seguintes são seus filhos até o próximo documento/bloco.
// A exclusão atua apenas na cópia corrigida, nunca no TXT original armazenado.
export function removeUnkeyedCanceledNfes(bytes: Uint8Array): { output: Uint8Array; removed: number; removedLines: number } {
  const decoder = new TextDecoder("windows-1252");
  const encoder = new TextEncoder();
  const lines = [...spedLines(bytes)].map((segment) => {
    const line: Line = { ...segment, contentEnd: segment.end > segment.start && bytes[segment.end - 1] === 13 ? segment.end - 1 : segment.end };
    return { ...line, reg: record(bytes, line), after: segment.end < bytes.length ? segment.end + 1 : segment.end };
  });
  const c001 = lines.findIndex((line) => line.reg === "C001");
  const c990 = lines.findIndex((line) => line.reg === "C990");
  if (c001 < 0 || c990 <= c001) throw new Error("O SPED não contém um bloco C completo.");
  const removals: Patch[] = [];
  let removed = 0;
  let removedLines = 0;
  for (let i = c001 + 1; i < c990; i += 1) {
    const line = lines[i];
    if (line.reg !== "C100") continue;
    const fields = decoder.decode(bytes.subarray(line.start, line.contentEnd)).split("|");
    if (fields.length < 10 || fields[5] !== "55" || fields[6] !== "02" || fields[9]?.trim()) continue;
    let next = i + 1;
    while (next < c990 && /^C1\d{2}$/.test(lines[next].reg) && lines[next].reg !== "C100") next += 1;
    if (next < c990 && !lines[next].reg) throw new Error("O SPED contém uma linha inválida após uma NF-e cancelada; revise o TXT original.");
    removals.push({ start: line.start, end: lines[next - 1].after, data: new Uint8Array() });
    removed += 1;
    removedLines += next - i;
    i = next - 1;
  }
  if (!removed) return { output: bytes, removed, removedLines };

  const withoutInvoices = editBytes(bytes, removals);
  const remaining = [...spedLines(withoutInvoices)].map((segment) => {
    const line: Line = { ...segment, contentEnd: segment.end > segment.start && withoutInvoices[segment.end - 1] === 13 ? segment.end - 1 : segment.end };
    return { ...line, reg: record(withoutInvoices, line), after: segment.end < withoutInvoices.length ? segment.end + 1 : segment.end };
  });
  const findOne = (reg: string) => {
    const matches = remaining.filter((line) => line.reg === reg);
    if (matches.length !== 1) throw new Error(`O SPED não contém um único registro ${reg} para recalcular os totalizadores.`);
    return matches[0];
  };
  const opening = findOne("C001");
  const closing = findOne("C990");
  const openingNine = findOne("9001");
  const closingNine = findOne("9990");
  const closingFile = findOne("9999");
  const summaryRows = remaining.filter((line) => line.reg === "9900");
  if (!summaryRows.length) throw new Error("O SPED não contém registros 9900 para recalcular os totalizadores.");
  const counts = new Map<string, number>();
  for (const line of remaining) if (line.reg) counts.set(line.reg, (counts.get(line.reg) ?? 0) + 1);
  const zeroRows = summaryRows.filter((line) => {
    const target = lineText(withoutInvoices, line).split("|")[2] ?? "";
    return target !== "9900" && !(counts.get(target) ?? 0);
  });
  const summaryCount = summaryRows.length - zeroRows.length;
  if (!summaryRows.some((line) => lineText(withoutInvoices, line).split("|")[2] === "9900")) throw new Error("O SPED não contém o totalizador 9900 do próprio registro.");
  const patches: Patch[] = zeroRows.map((line) => ({ start: line.start, end: line.after, data: new Uint8Array() }));
  const zeroStarts = new Set(zeroRows.map((line) => line.start));
  for (const line of summaryRows) {
    if (zeroStarts.has(line.start)) continue;
    const fields = lineText(withoutInvoices, line).split("|");
    const target = fields[2] ?? "";
    const count = target === "9900" ? summaryCount : (counts.get(target) ?? 0);
    if (!target || count === 0) throw new Error("O SPED contém um totalizador 9900 inválido.");
    if (fields[3] !== String(count)) patches.push({ start: line.start, end: line.contentEnd, data: encoder.encode(`|9900|${target}|${count}|`) });
  }
  const cBlock = remaining.filter((line) => line.start >= opening.start && line.start <= closing.start).length;
  const nineBlock = remaining.filter((line) => line.reg && line.start >= openingNine.start && line.start <= closingNine.start).length;
  if (!nineBlock || openingNine.start >= closingNine.start) throw new Error("O SPED não contém um bloco 9 completo.");
  if (cBlock === 2 && lineText(withoutInvoices, opening).split("|")[2] !== "1") patches.push({ start: opening.start, end: opening.contentEnd, data: encoder.encode("|C001|1|") });
  patches.push({ start: closing.start, end: closing.contentEnd, data: encoder.encode(`|C990|${cBlock}|`) });
  patches.push({ start: closingNine.start, end: closingNine.contentEnd, data: encoder.encode(`|9990|${nineBlock - zeroRows.length + 1}|`) });
  patches.push({ start: closingFile.start, end: closingFile.contentEnd, data: encoder.encode(`|9999|${remaining.filter((line) => line.reg).length - zeroRows.length}|`) });
  return { output: editBytes(withoutInvoices, patches), removed, removedLines };
}

export function finishSpedCorrection(bytes: Uint8Array, month: string, revenueCode: string | null, due: string | null, expectedPayable: number): { output: Uint8Array; e116: boolean } {
  const encoder = new TextEncoder();
  const patches: Patch[] = [];
  let header: Line | null = null;
  let e110: Line | null = null;
  let e990: Line | null = null;
  let nine9900: Line | null = null;
  let nine9990: Line | null = null;
  let nine9999: Line | null = null;
  let e116: Line | null = null;
  let e116Count = 0;
  let firstNextE: Line | null = null;
  let eCount = 0;
  let nineCount = 0;
  let totalCount = 0;
  let inE = false;
  let inNine = false;
  const records9900: { line: Line; counted: string }[] = [];
  for (const segment of spedLines(bytes)) {
    const line: Line = { ...segment, contentEnd: segment.end > segment.start && bytes[segment.end - 1] === 13 ? segment.end - 1 : segment.end };
    const reg = record(bytes, line);
    if (!reg) continue;
    totalCount += 1;
    if (reg === "E001") inE = true;
    if (inE) eCount += 1;
    if (reg === "E990") inE = false;
    if (reg === "9001") inNine = true;
    if (inNine) nineCount += 1;
    if (reg === "9990") inNine = false;
    if (reg === "0000") header = line;
    else if (reg === "E110") e110 = line;
    else if (reg === "E116") { e116 = line; e116Count += 1; }
    else if (reg === "E990") e990 = line;
    else if (reg === "9900") records9900.push({ line, counted: lineText(bytes, line).split("|")[2] ?? "" });
    else if (reg === "9990") nine9990 = line;
    else if (reg === "9999") nine9999 = line;
    if (e110 && !firstNextE && /^E[2-8]\d{2}$/.test(reg)) firstNextE = line;
  }
  if (!header || !e110 || !e990 || !nine9990 || !nine9999 || !records9900.length) throw new Error("O SPED não contém todos os registros de fechamento necessários para a correção.");
  if (e116Count > 1) throw new Error("O SPED já possui vários registros E116; revise-o antes da correção automática.");
  const headerFields = lineText(bytes, header).split("|");
  if (headerFields[1] !== "0000") throw new Error("Registro 0000 inválido.");
  let pipeCount = 0;
  let nameStart = -1;
  let nameEnd = -1;
  for (let i = header.start; i < header.contentEnd; i += 1) {
    if (bytes[i] !== 124) continue;
    pipeCount += 1;
    if (pipeCount === 6) nameStart = i + 1;
    if (pipeCount === 7) { nameEnd = i; break; }
  }
  if (nameStart < 0 || nameEnd < 0) throw new Error("Nome da empresa ausente no registro 0000.");
  patches.push({ start: nameStart, end: nameEnd, data: encoder.encode("MATERIAIS DE CONTRUCAO LIDER LTDA") });

  const eFields = lineText(bytes, e110).split("|");
  const payable = amount(eFields[13] ?? "");
  const specialDebt = amount(eFields[15] ?? "");
  if (payable !== expectedPayable) throw new Error("O valor E110 do SPED armazenado mudou desde a importação.");
  if (specialDebt) throw new Error("Há débito especial no E110. O E116 requer revisão fiscal manual.");
  if (payable > 0) {
    if (!revenueCode || !due || !/^\d{8}$/.test(due) || !/^[0-9-]{2,12}$/.test(revenueCode)) throw new Error("Código de receita ou vencimento da guia inválido.");
    const [year, mm] = month.split("-");
    const value = `|E116|000|${encodedAmount(payable)}|${due}|${revenueCode}|||||${mm}${year}|`;
    if (e116) {
      const existing = lineText(bytes, e116).split("|");
      if (existing[2] !== "000" || existing.slice(6, 10).some(Boolean)) throw new Error("O registro E116 existente contém outra obrigação ou dados de processo; revise-o manualmente.");
      patches.push({ start: e116.start, end: e116.contentEnd, data: encoder.encode(value) });
    }
    else {
      const target = firstNextE ?? e990;
      const newline = bytes[header.end - 1] === 13 ? "\r\n" : "\n";
      patches.push({ start: target.start, end: target.start, data: encoder.encode(value + newline) });
      eCount += 1;
      totalCount += 1;
    }
    nine9900 = records9900.find((item) => item.counted === "9900")?.line ?? null;
    const countE116 = records9900.find((item) => item.counted === "E116")?.line;
    if (!nine9900) throw new Error("Registro 9900 de fechamento ausente.");
    if (countE116) patches.push({ start: countE116.start, end: countE116.contentEnd, data: encoder.encode("|9900|E116|1|") });
    else {
      const target = records9900.find((item) => item.counted > "E116")?.line ?? nine9990;
      const newline = bytes[header.end - 1] === 13 ? "\r\n" : "\n";
      patches.push({ start: target.start, end: target.start, data: encoder.encode(`|9900|E116|1|${newline}`) });
      nineCount += 1;
      totalCount += 1;
      patches.push({ start: nine9900.start, end: nine9900.contentEnd, data: encoder.encode(`|9900|9900|${records9900.length + 1}|`) });
    }
    patches.push({ start: e990.start, end: e990.contentEnd, data: encoder.encode(`|E990|${eCount}|`) });
    // O 9999 também integra QTD_LIN_9, embora fique fora do bloco 9.
    patches.push({ start: nine9990.start, end: nine9990.contentEnd, data: encoder.encode(`|9990|${nineCount + 1}|`) });
    patches.push({ start: nine9999.start, end: nine9999.contentEnd, data: encoder.encode(`|9999|${totalCount}|`) });
  }
  return { output: editBytes(bytes, patches), e116: payable > 0 };
}

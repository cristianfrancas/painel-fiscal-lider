import { HISTORY_COLUMNS } from "@/lib/transfer-history";
import type { TransferCfops } from "@/lib/transfers";

const needed = ["Filial", "Data Entrada", "Data Emissão", "Doc. Fiscal", "Série NF", "Cod. Fiscal", "Vlr Contábil", "Data Cancel", "Código Item", "Chave Nfe"];

function fingerprint(row: string[]): string {
  let first = 2166136261, second = 3335557771;
  for (const field of row) {
    for (let i = 0; i < field.length; i++) {
      const code = field.charCodeAt(i);
      first = Math.imul(first ^ code, 16777619);
      second = Math.imul(second ^ code, 2246822519);
    }
    first = Math.imul(first ^ 31, 16777619);
    second = Math.imul(second ^ 127, 2246822519);
  }
  return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

function csvField(value: string): string {
  return /[;"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export async function projectTransferSft(file: File, cfops: TransferCfops, progress: (value: number) => void): Promise<{ blob: Blob; sourceRows: number; projectedRows: number }> {
  const relevantCfops = new Set([...cfops.outgoing, ...cfops.incoming]);
  const reader = file.stream().getReader();
  const sample = new Uint8Array(await file.slice(0, Math.min(file.size, 65_536)).arrayBuffer());
  let encoding = "utf-8";
  try { new TextDecoder("utf-8", { fatal: true }).decode(sample.subarray(0, Math.max(0, sample.length - 4))); }
  catch { encoding = "windows-1252"; }
  const decoder = new TextDecoder(encoding);
  const output = [HISTORY_COLUMNS.join(";")];
  let columns: Map<string, number> | null = null, headerLength = 0;
  let row: string[] = [], field = "", quoted = false, rowNumber = 0, sourceRows = 0, projectedRows = 0, bytes = 0;
  const accept = () => {
    row.push(field); field = "";
    if (!row.some((value) => value.trim())) { row = []; return; }
    rowNumber++;
    if (!columns) {
      if (row[0]?.replace(/^\uFEFF/, "").trim() === "Filial" && row.includes("Data Entrada")) {
        columns = new Map(row.map((value, index) => [value.trim(), index]));
        headerLength = row.length;
        const missing = needed.filter((name) => !columns!.has(name));
        if (missing.length) throw new Error(`A SFT não contém: ${missing.join(", ")}.`);
      }
    } else {
      sourceRows++;
      if (row.length !== headerLength) throw new Error(`Número de colunas diferente do cabeçalho na linha ${rowNumber}.`);
      const at = (name: string) => row[columns!.get(name)!]?.trim() ?? "";
      const cfop = at("Cod. Fiscal").replace(/\D/g, "");
      if (relevantCfops.has(cfop) || /\d/.test(at("Data Cancel"))) {
        const projected = [String(rowNumber), fingerprint(row), at("Filial"), at("Data Entrada"), at("Data Emissão"),
          columns.has("Data Saída") ? at("Data Saída") : columns.has("Data Saida") ? at("Data Saida") : "",
          at("Doc. Fiscal"), at("Série NF"), cfop, at("Vlr Contábil"), at("Data Cancel"), at("Código Item"),
          columns.has("Chave Nfe") ? at("Chave Nfe") : ""];
        output.push(projected.map(csvField).join(";"));
        projectedRows++;
      }
    }
    row = [];
  };
  const consume = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (char === '"') quoted = false;
        else field += char;
      } else if (char === '"' && field === "") quoted = true;
      else if (char === ";") { row.push(field); field = ""; }
      else if (char === "\r" || char === "\n") { if (char === "\r" && text[i + 1] === "\n") i++; accept(); }
      else field += char;
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    consume(decoder.decode(value, { stream: true }));
    progress(Math.min(99, Math.round(bytes / file.size * 100)));
  }
  consume(decoder.decode());
  if (quoted) throw new Error("O CSV termina dentro de um campo entre aspas.");
  if (row.length || field) accept();
  if (!columns) throw new Error("Cabeçalho da SFT não encontrado.");
  if (!projectedRows) throw new Error("Nenhuma linha de transferência ou cancelamento encontrada.");
  progress(100);
  return { blob: new Blob([output.join("\r\n")], { type: "text/csv;charset=utf-8" }), sourceRows, projectedRows };
}

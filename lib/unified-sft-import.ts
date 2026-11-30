import { branches, getMergedRecords, saveUnifiedImport } from "@/lib/data-store";
import { parseUnifiedSft } from "@/lib/parse-unified-sft";
import { consolidateModalityErrors } from "@/lib/modality-errors";
import { getTransferConfig } from "@/lib/transfer-store";
import { consolidateTransferDocuments } from "@/lib/transfers";

export async function importUnifiedSft(buffer: ArrayBuffer, filename: string, uploadedBy: string, onParsed?: (rows: number) => Promise<void>) {
  const [{ records, storageAvailable }, transferConfig] = await Promise.all([getMergedRecords(), getTransferConfig()]);
  if (!storageAvailable) throw new Error("A base de dados está indisponível. Tente novamente mais tarde.");
  const knownBranches = { ...Object.fromEntries(transferConfig.branches.map((branch) => [branch.code, branch.city.toUpperCase()])), ...branches };
  const parsed = parseUnifiedSft(buffer, knownBranches, new Map(records.map((record) => [record.chave, record])));
  await onParsed?.(parsed.sourceRows);
  const operational = new Set(Object.keys(branches));
  const fiscalLines = parsed.fiscalLines.filter((line) => operational.has(line.filial));
  const fiscalMonth = fiscalLines.length ? parsed.fiscalMonth : null;
  const cancellationRecords = parsed.cancellation.records.filter((record) => operational.has(record.filial));
  const existingCancellationKeys = new Set(records.map((record) => record.chave));
  const result = await saveUnifiedImport(cancellationRecords, parsed.fiscal.filter((row) => operational.has(row.filial)), fiscalLines,
    parsed.seriesRLines.filter((line) => operational.has(line.filial)), fiscalMonth, fiscalLines.length, {
      filename: filename.slice(0, 180), sourceRows: parsed.sourceRows, documents: cancellationRecords.length,
      inserted: cancellationRecords.filter((record) => !existingCancellationKeys.has(record.chave)).length,
      updated: cancellationRecords.filter((record) => existingCancellationKeys.has(record.chave)).length,
      uploadedBy,
    }, { month: parsed.fiscalMonth, extraLines: parsed.fiscalLines.filter((line) => !operational.has(line.filial)),
      documents: consolidateTransferDocuments(parsed.fiscalLines, transferConfig.cfops, transferConfig.branches),
      branches: [...new Set(parsed.fiscalLines.map((line) => line.filial))],
      cfopsSignature: JSON.stringify(transferConfig.cfops),
      canceledExtra: parsed.cancellation.records.filter((record) => !operational.has(record.filial)) });
  return { ...result, duplicatesRemoved: parsed.cancellation.duplicatesRemoved,
    fiscalMonth, fiscalRows: fiscalLines.length, fiscalDuplicates: parsed.fiscalDuplicates,
    seriesRRows: parsed.seriesRLines.filter((line) => operational.has(line.filial)).length,
    modalityDocuments: consolidateModalityErrors(parsed.seriesRLines.filter((line) => operational.has(line.filial))).length };
}

import { getChatGPTUser } from "@/app/chatgpt-auth";
import { branches, getMergedRecords, saveUnifiedImport } from "@/lib/data-store";
import { parseUnifiedSft } from "@/lib/parse-unified-sft";
import { isOwner } from "@/lib/access";
import { consolidateModalityErrors } from "@/lib/modality-errors";
import { getTransferConfig } from "@/lib/transfer-store";

export const dynamic = "force-dynamic";

const maxMegabytes = 30;
const maxBytes = maxMegabytes * 1024 * 1024;
const multipartOverheadAllowance = 64 * 1024;

export async function POST(request: Request): Promise<Response> {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Faça login para enviar a SFT." }, { status: 401 });
  if (!isOwner(user.email)) {
    return Response.json({ error: "Esta conta não tem permissão para enviar a SFT." }, { status: 403 });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  const type = request.headers.get("content-type") ?? "";
  if (!type.includes("multipart/form-data")) {
    return Response.json({ error: "Envie um arquivo CSV da SFT." }, { status: 400 });
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes + multipartOverheadAllowance) {
    return Response.json({ error: `O arquivo excede ${maxMegabytes} MB.` }, { status: 413 });
  }
  try {
    const body = await request.formData();
    const file = body.get("file");
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".csv")) {
      return Response.json({ error: "Selecione o CSV original da SFT." }, { status: 400 });
    }
    if (file.size === 0 || file.size > maxBytes) {
      return Response.json({ error: `O CSV deve ter entre 1 byte e ${maxMegabytes} MB.` }, { status: 413 });
    }
    const [{ records, storageAvailable }, transferConfig] = await Promise.all([getMergedRecords(), getTransferConfig()]);
    if (!storageAvailable) {
      return Response.json({ error: "A base de dados está indisponível. Tente novamente mais tarde." }, { status: 503 });
    }
    const knownBranches = { ...Object.fromEntries(transferConfig.branches.map((branch) => [branch.code, branch.city.toUpperCase()])), ...branches };
    const parsed = parseUnifiedSft(
      await file.arrayBuffer(),
      knownBranches,
      new Map(records.map((record) => [record.chave, record])),
    );
    const operational = new Set(Object.keys(branches));
    const fiscalLines = parsed.fiscalLines.filter((line) => operational.has(line.filial));
    const fiscalMonth = fiscalLines.length ? parsed.fiscalMonth : null;
    const cancellationRecords = parsed.cancellation.records.filter((record) => operational.has(record.filial));
    const existingCancellationKeys = new Set(records.map((record) => record.chave));
    const result = await saveUnifiedImport(cancellationRecords, parsed.fiscal.filter((row) => operational.has(row.filial)), fiscalLines,
      parsed.seriesRLines.filter((line) => operational.has(line.filial)), fiscalMonth, fiscalLines.length, {
      filename: file.name.slice(0, 180),
      sourceRows: parsed.sourceRows,
      documents: cancellationRecords.length,
      inserted: cancellationRecords.filter((record) => !existingCancellationKeys.has(record.chave)).length,
      updated: cancellationRecords.filter((record) => existingCancellationKeys.has(record.chave)).length,
      uploadedBy: user.email,
    }, { month: parsed.fiscalMonth, extraLines: parsed.fiscalLines.filter((line) => !operational.has(line.filial)),
      canceledExtra: parsed.cancellation.records.filter((record) => !operational.has(record.filial)) });
    return Response.json({ ...result, duplicatesRemoved: parsed.cancellation.duplicatesRemoved,
      fiscalMonth, fiscalRows: fiscalLines.length,
      fiscalDuplicates: parsed.fiscalDuplicates, seriesRRows: parsed.seriesRLines.filter((line) => operational.has(line.filial)).length,
      modalityDocuments: consolidateModalityErrors(parsed.seriesRLines.filter((line) => operational.has(line.filial))).length });
  } catch (error) {
    if (error instanceof Error && /^(O |A |Há |Data |Número |NF |Filial |Cabeçalho|Linhas |Documento |Código )/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Falha ao importar a SFT:", error);
    return Response.json({ error: "Não foi possível importar o arquivo. Nenhum dado foi alterado." }, { status: 500 });
  }
}

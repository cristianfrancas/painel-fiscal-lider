import { getChatGPTUser } from "@/app/chatgpt-auth";
import { branches, getMergedRecords, saveUnifiedImport } from "@/lib/data-store";
import { parseUnifiedSft } from "@/lib/parse-unified-sft";
import { isOwner } from "@/lib/access";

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
    const { records, storageAvailable } = await getMergedRecords();
    if (!storageAvailable) {
      return Response.json({ error: "A base de dados está indisponível. Tente novamente mais tarde." }, { status: 503 });
    }
    const parsed = parseUnifiedSft(
      await file.arrayBuffer(),
      branches,
      new Map(records.map((record) => [record.chave, record])),
    );
    const result = await saveUnifiedImport(parsed.cancellation.records, parsed.fiscal, parsed.fiscalLines, parsed.seriesRLines, parsed.fiscalMonth, parsed.fiscalRows, {
      filename: file.name.slice(0, 180),
      sourceRows: parsed.sourceRows,
      documents: parsed.cancellation.records.length,
      inserted: parsed.cancellation.inserted,
      updated: parsed.cancellation.updated,
      uploadedBy: user.email,
    });
    return Response.json({ ...result, duplicatesRemoved: parsed.cancellation.duplicatesRemoved,
      fiscalMonth: parsed.fiscalMonth, fiscalRows: parsed.fiscalRows,
      fiscalDuplicates: parsed.fiscalDuplicates, seriesRRows: parsed.seriesRRows,
      modalityDocuments: new Set(parsed.seriesRLines.filter((line) => line.icms !== 0)
        .map((line) => `${line.month}|${line.filial}|${line.documento}`)).size });
  } catch (error) {
    if (error instanceof Error && /^(O |A |Há |Data |Número |NF |Filial |Cabeçalho|Linhas |Documento |Código )/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Falha ao importar a SFT:", error);
    return Response.json({ error: "Não foi possível importar o arquivo. Nenhum dado foi alterado." }, { status: 500 });
  }
}

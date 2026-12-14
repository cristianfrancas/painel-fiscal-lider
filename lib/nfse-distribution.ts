import { XMLParser } from "fast-xml-parser";

export type NfseDocument = {
  nsu: string; accessKey: string; kind: "nfse" | "event"; eventType: string | null; xml: string;
  supplierName: string | null; supplierCnpj: string | null; invoiceNumber: string | null;
  issueDate: string | null; amountCents: number | null; canceled: boolean;
};
export type NfseDistribution = { status: "DOCUMENTOS_LOCALIZADOS" | "NENHUM_DOCUMENTO_LOCALIZADO";
  lastNsu: string; documents: NfseDocument[]; ignored: number };

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, processEntities: false,
  parseTagValue: false, parseAttributeValue: false, trimValues: true });
const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const str = (value: unknown): string => typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
const at = (node: unknown, ...path: string[]): unknown => path.reduce<unknown>((value, key) => obj(value)[key], node);
const date = (value: string): string | null => /^20\d{2}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
const cents = (value: string): number | null => {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) ? result : null;
};
export type NfseAmounts = { grossAmountCents: number | null; netAmountCents: number | null };
export function parseNfseAmounts(xml: string): NfseAmounts {
  const parsed = obj(parser.parse(xml));
  const nfse = obj(parsed.NFSe ?? parsed.CompNFSe);
  const inf = obj(nfse.infNFSe ?? at(nfse, "NFSe", "infNFSe"));
  if (!Object.keys(inf).length) throw new Error("XML da NFS-e sem infNFSe.");
  return {
    grossAmountCents: cents(str(at(inf, "valores", "vServPrest", "vServ")
      ?? at(inf, "DPS", "infDPS", "valores", "vServPrest", "vServ"))),
    netAmountCents: cents(str(at(inf, "valores", "vLiq"))),
  };
}
const normalizeNsu = (value: unknown): string => {
  const raw = str(value);
  if (!/^\d{1,15}$/.test(raw)) throw new Error("O ADN retornou NSU inválido.");
  return String(BigInt(raw));
};
const normalizeStatus = (value: unknown): string => str(value).toUpperCase().replace(/[^A-Z]/g, "");

async function xmlFromArchive(value: unknown): Promise<string> {
  const encoded = str(value);
  if (!/^[A-Za-z0-9+/=\s]{1,7000000}$/.test(encoded)) throw new Error("Arquivo XML da NFS-e inválido.");
  const bytes = Uint8Array.from(atob(encoded.replace(/\s/g, "")), (char) => char.charCodeAt(0));
  const stream = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")) : new Blob([bytes]).stream();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    length += chunk.length;
    if (length > 5_000_000) { await reader.cancel(); throw new Error("XML da NFS-e excede 5 MB."); }
    chunks.push(chunk);
  }
  const joined = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(joined);
  if (!xml.includes("<") || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Estrutura XML da NFS-e não permitida.");
  return xml;
}

export async function parseNfseDistribution(response: unknown, recipientCnpj: string, requestedNsu: string): Promise<NfseDistribution> {
  if (!/^\d{14}$/.test(recipientCnpj)) throw new Error("CNPJ da filial inválido.");
  const requested = BigInt(normalizeNsu(requestedNsu));
  const body = obj(response);
  const status = normalizeStatus(body.StatusProcessamento);
  const errors = Array.isArray(body.Erros) ? body.Erros.map((item) => `${str(obj(item).Codigo)} ${str(obj(item).Descricao)}`.trim()).join("; ") : "";
  if (status === "REJEICAO") throw new Error(`ADN recusou a consulta${errors ? `: ${errors.slice(0, 160)}` : "."}`);
  if (status !== "DOCUMENTOSLOCALIZADOS" && status !== "NENHUMDOCUMENTOLOCALIZADO") throw new Error("Resposta da API de NFS-e não reconhecida.");
  if (body.TipoAmbiente && normalizeStatus(body.TipoAmbiente) !== "PRODUCAO") throw new Error("A resposta não é do ambiente de produção do ADN.");
  const batch = body.LoteDFe;
  if (batch !== undefined && !Array.isArray(batch)) throw new Error("Lote de NFS-e inválido.");
  if (Array.isArray(batch) && batch.length > 50) throw new Error("O ADN retornou mais de 50 documentos.");
  if (status === "NENHUMDOCUMENTOLOCALIZADO") {
    if (Array.isArray(batch) && batch.length) throw new Error("Resposta de NFS-e contraditória.");
    return { status: "NENHUM_DOCUMENTO_LOCALIZADO", lastNsu: String(requested), documents: [], ignored: 0 };
  }
  if (!Array.isArray(batch) || !batch.length) throw new Error("O ADN informou documentos sem devolver o lote.");
  const documents: NfseDocument[] = []; let ignored = 0; let last = requested;
  for (const raw of batch) {
    const item = obj(raw);
    const nsu = normalizeNsu(item.NSU);
    const numeric = BigInt(nsu);
    if (numeric <= last) throw new Error("Sequência de NSU da NFS-e inválida.");
    last = numeric;
    const kind = normalizeStatus(item.TipoDocumento);
    if (kind !== "NFSE" && kind !== "EVENTO") throw new Error(`Tipo de documento do ADN não reconhecido: ${kind.slice(0, 30)}.`);
    const accessKey = str(item.ChaveAcesso).toUpperCase();
    if (!/^[A-Z0-9]{50}$/.test(accessKey)) throw new Error(`Documento do ADN sem chave NFS-e válida (tipo ${kind}, tamanho ${accessKey.length}).`);
    const xml = await xmlFromArchive(item.ArquivoXml);
    const parsed = obj(parser.parse(xml));
    if (kind === "NFSE") {
      const nfse = obj(parsed.NFSe ?? parsed.CompNFSe);
      const inf = obj(nfse.infNFSe ?? at(nfse, "NFSe", "infNFSe"));
      if (!Object.keys(inf).length) throw new Error("XML da NFS-e sem infNFSe.");
      const recipient = str(at(inf, "DPS", "infDPS", "toma", "CNPJ") ?? at(inf, "toma", "CNPJ"));
      if (!/^\d{14}$/.test(recipient) || recipient !== recipientCnpj) { ignored++; continue; }
      const supplierCnpj = str(at(inf, "emit", "CNPJ") ?? at(inf, "DPS", "infDPS", "prest", "CNPJ")) || null;
      const supplierName = str(at(inf, "emit", "xNome") ?? at(inf, "DPS", "infDPS", "prest", "xNome")) || null;
      const invoiceNumber = str(inf.nNFSe) || null;
      const issueDate = date(str(inf.dhEmi ?? at(inf, "DPS", "infDPS", "dhEmi") ?? inf.dhProc));
      const amountCents = cents(str(at(inf, "valores", "vLiq") ?? at(inf, "valores", "vServPrest", "vServ") ?? at(inf, "DPS", "infDPS", "valores", "vServPrest", "vServ")));
      documents.push({ nsu, accessKey, kind: "nfse", eventType: null, xml, supplierName,
        supplierCnpj: /^\d{14}$/.test(supplierCnpj ?? "") ? supplierCnpj : null,
        invoiceNumber, issueDate, amountCents, canceled: false });
    } else {
      const eventType = str(item.TipoEvento) || (xml.includes("<e101101") ? "101101" : xml.includes("<e105102") ? "105102" : null);
      documents.push({ nsu, accessKey, kind: "event", eventType, xml, supplierName: null,
        supplierCnpj: null, invoiceNumber: null, issueDate: null, amountCents: null,
        canceled: /CANCEL/i.test(eventType ?? "") || ["101101", "105102"].includes(eventType ?? "") });
    }
  }
  return { status: "DOCUMENTOS_LOCALIZADOS", lastNsu: String(last), documents, ignored };
}

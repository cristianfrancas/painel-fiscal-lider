import { XMLParser } from "fast-xml-parser";

export type ReceivedXmlKind = "summary" | "full" | "event";
export type ReceivedXmlDocument = {
  nsu: string; schema: string; kind: ReceivedXmlKind; xml: string; accessKey: string;
  supplierName: string | null; supplierCnpj: string | null; invoiceNumber: string | null;
  issueDate: string | null; amountCents: number | null; canceled: boolean;
};
export type DistributionResult = {
  statusCode: string; message: string; lastNsu: string; maxNsu: string;
  reportedNsu: string | null; documents: ReceivedXmlDocument[]; ignoredCount: number;
};

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, processEntities: false,
  parseTagValue: false, parseAttributeValue: false, trimValues: true });
const nsuPattern = /^\d{15}$/;
const keyPattern = /^\d{44}$/;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function field(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  return "";
}
function nested(value: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>((current, key) => asObject(current)[key], value);
}
function findNode(value: unknown, name: string, depth = 0): unknown {
  if (depth > 9) return undefined;
  const node = asObject(value);
  if (node[name] !== undefined) return node[name];
  for (const child of Object.values(node)) {
    if (child && typeof child === "object" && !Array.isArray(child)) {
      const found = findNode(child, name, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}
function cents(value: string): number | null {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) return null;
  const [reais, centavos = ""] = value.split(".");
  const amount = Number(reais) * 100 + Number(centavos.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}
function date(value: string): string | null {
  const day = value.slice(0, 10);
  return /^20\d{2}-\d{2}-\d{2}$/.test(day) ? day : null;
}
function normalizeNsu(value: unknown): string {
  const raw = field(value);
  if (!nsuPattern.test(raw)) throw new Error("A resposta da SEFAZ não trouxe um NSU válido.");
  return raw;
}

function parseDocument(xml: string, nsu: string, schema: string, recipientCnpj: string): ReceivedXmlDocument | null {
  if (xml.length > 5_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("XML recebido da SEFAZ contém estrutura não permitida.");
  const root = asObject(parser.parse(xml));
  const summary = asObject(root.resNFe);
  const full = asObject(root.nfeProc ?? root.NFe);
  const event = asObject(root.procEventoNFe ?? root.resEvento);
  let kind: ReceivedXmlKind;
  let accessKey: string;
  let supplierName: string | null = null;
  let supplierCnpj: string | null = null;
  let invoiceNumber: string | null = null;
  let issueDate: string | null = null;
  let amountCents: number | null = null;
  let canceled = false;

  if (Object.keys(summary).length) {
    kind = "summary";
    accessKey = field(summary.chNFe);
    supplierName = field(summary.xNome) || null;
    supplierCnpj = field(summary.CNPJ) || null;
    issueDate = date(field(summary.dhEmi));
    amountCents = cents(field(summary.vNF));
    canceled = field(summary.cSitNFe) === "3";
  } else if (Object.keys(full).length) {
    kind = "full";
    const nfe = asObject(root.NFe ?? full.NFe ?? full);
    const inf = asObject(nfe.infNFe);
    accessKey = field(nested(full, "protNFe", "infProt", "chNFe")) || field(inf["@_Id"]).replace(/^NFe/, "");
    const recipient = field(nested(inf, "dest", "CNPJ"));
    if (recipient !== recipientCnpj) throw new Error("XML completo pertence a outro destinatário.");
    supplierName = field(nested(inf, "emit", "xNome")) || null;
    supplierCnpj = field(nested(inf, "emit", "CNPJ")) || null;
    invoiceNumber = field(nested(inf, "ide", "nNF")) || null;
    issueDate = date(field(nested(inf, "ide", "dhEmi") || nested(inf, "ide", "dEmi")));
    amountCents = cents(field(nested(inf, "total", "ICMSTot", "vNF")));
  } else if (Object.keys(event).length && !/cte|mdfe/i.test(schema)) {
    kind = "event";
    const info = asObject(nested(event, "evento", "infEvento") ?? event);
    accessKey = field(info.chNFe ?? event.chNFe);
    const eventCode = field(info.tpEvento ?? event.tpEvento);
    const responseCode = field(nested(event, "retEvento", "infEvento", "cStat") ?? event.cStat);
    canceled = eventCode === "110111" && (Boolean(root.resEvento) || ["135", "155"].includes(responseCode));
  } else return null;

  if (!keyPattern.test(accessKey)) throw new Error("Documento da SEFAZ sem chave NF-e válida.");
  // O serviço distribui também eventos de notas emitidas pelo próprio CNPJ.
  // Esta área é exclusiva de notas recebidas de fornecedores.
  if (accessKey.slice(6, 20) === recipientCnpj) return null;
  if (supplierCnpj && !/^\d{14}$/.test(supplierCnpj)) supplierCnpj = null;
  if (supplierCnpj && supplierCnpj !== accessKey.slice(6, 20)) throw new Error("CNPJ do fornecedor diverge da chave NF-e.");
  supplierCnpj ||= accessKey.slice(6, 20);
  invoiceNumber ||= String(Number(accessKey.slice(25, 34)));
  return { nsu, schema, kind, xml, accessKey, supplierName, supplierCnpj, invoiceNumber,
    issueDate, amountCents, canceled };
}

async function decompressBase64Gzip(encoded: string): Promise<string> {
  if (!/^[A-Za-z0-9+/=\s]{1,7000000}$/.test(encoded)) throw new Error("docZip inválido ou excessivo.");
  const bytes = Uint8Array.from(atob(encoded.replace(/\s/g, "")), (character) => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 5_000_000) { await reader.cancel(); throw new Error("XML da SEFAZ excede 5 MB."); }
    chunks.push(value);
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder("utf-8", { fatal: true }).decode(joined);
}

export async function parseDistributionResponse(soapXml: string, recipientCnpj: string, requestNsu = "000000000000000"): Promise<DistributionResult> {
  if (soapXml.length > 12_000_000 || !/^\d{14}$/.test(recipientCnpj) || /<!DOCTYPE|<!ENTITY/i.test(soapXml))
    throw new Error("Resposta da SEFAZ inválida ou excessiva.");
  const response = asObject(findNode(parser.parse(soapXml), "retDistDFeInt"));
  const statusCode = field(response.cStat);
  if (!["137", "138", "656"].includes(statusCode)) throw new Error(`SEFAZ retornou ${statusCode || "resposta inválida"}: ${field(response.xMotivo).slice(0, 180)}`);
  if (field(response.tpAmb) !== "1") throw new Error("A resposta não é do ambiente de produção da SEFAZ.");
  // A rejeição 656 não confirma um novo cursor; algumas respostas trazem ultNSU
  // maior que maxNSU. Preserve a posição solicitada e aguarde antes de repetir.
  if (statusCode === "656") {
    const reported = field(response.ultNSU);
    return { statusCode, message: field(response.xMotivo).slice(0, 180),
      lastNsu: normalizeNsu(requestNsu), maxNsu: normalizeNsu(requestNsu),
      reportedNsu: /^\d{1,15}$/.test(reported) ? normalizeNsu(reported) : null,
      documents: [], ignoredCount: 0 };
  }
  const lastNsu = normalizeNsu(response.ultNSU);
  const maxNsu = normalizeNsu(response.maxNSU);
  const docZip = asObject(response.loteDistDFeInt).docZip;
  const zipped = docZip === undefined ? [] : Array.isArray(docZip) ? docZip : [docZip];
  if (zipped.length > 50) throw new Error("A resposta trouxe documentos demais.");
  const documents: ReceivedXmlDocument[] = [];
  let ignoredCount = 0;
  for (const item of zipped) {
    const node = asObject(item);
    const nsu = normalizeNsu(node["@_NSU"]);
    if (nsu > lastNsu) throw new Error("Documento com NSU superior ao cursor da resposta.");
    const schema = field(node["@_schema"]);
    const encoded = field(node["#text"] ?? item);
    const parsed = parseDocument(await decompressBase64Gzip(encoded), nsu, schema, recipientCnpj);
    if (parsed) documents.push(parsed);
    else ignoredCount += 1;
  }
  return { statusCode, message: field(response.xMotivo).slice(0, 180), lastNsu, maxNsu, reportedNsu: lastNsu, documents, ignoredCount };
}

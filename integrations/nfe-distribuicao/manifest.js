import { SignedXml } from "xml-crypto";
import { XMLParser } from "fast-xml-parser";

const eventUrl = "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx";
const soapAction = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEventoNF";
const nfeNs = "http://www.portalfiscal.inf.br/nfe";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";

export function normalizeNonRealizedJustification(value) {
  if (typeof value !== "string") throw new Error("Informe a justificativa da operação não realizada.");
  const reason = value.trim();
  if (Array.from(reason).length < 15 || Array.from(reason).length > 255 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(reason))
    throw new Error("A justificativa deve ter de 15 a 255 caracteres válidos.");
  return reason;
}

const escapeXml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

function eventXml({ accessKey, cnpj }, signingKey, signingCert, timestamp, type = "210210", justification = "") {
  if (!/^\d{44}$/.test(accessKey) || !/^\d{14}$/.test(cnpj) || cnpj.slice(0, 8) !== "21615084") throw new Error("Nota ou filial inválida para manifestação.");
  if (type !== "210210" && type !== "210240") throw new Error("Tipo de manifestação inválido.");
  const detail = type === "210240"
    ? `<descEvento>Operacao nao Realizada</descEvento><xJust>${escapeXml(normalizeNonRealizedJustification(justification))}</xJust>`
    : "<descEvento>Ciencia da Operacao</descEvento>";
  const unsigned = `<evento xmlns="${nfeNs}" versao="1.00"><infEvento Id="ID${type}${accessKey}01"><cOrgao>91</cOrgao><tpAmb>1</tpAmb><CNPJ>${cnpj}</CNPJ><chNFe>${accessKey}</chNFe><dhEvento>${timestamp}</dhEvento><tpEvento>${type}</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00">${detail}</detEvento></infEvento></evento>`;
  const signature = new SignedXml({ privateKey: signingKey, publicCert: signingCert,
    canonicalizationAlgorithm: c14n, signatureAlgorithm: "http://www.w3.org/2000/09/xmldsig#rsa-sha1" });
  signature.addReference({ xpath: "//*[local-name(.)='infEvento']", digestAlgorithm: "http://www.w3.org/2000/09/xmldsig#sha1",
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", c14n] });
  signature.computeSignature(unsigned, { location: { reference: "//*[local-name(.)='infEvento']", action: "after" } });
  return signature.getSignedXml();
}

export function buildManifestEnvelope(documents, signingKey, signingCert, now = new Date()) {
  if (!Array.isArray(documents) || documents.length < 1 || documents.length > 20 || new Set(documents.map((doc) => doc.accessKey)).size !== documents.length) throw new Error("Selecione de 1 a 20 NF-e distintas.");
  const timestamp = now.toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const events = documents.map((doc) => eventXml(doc, signingKey, signingCert, timestamp)).join("");
  const lot = String(now.getTime()).slice(-15);
  const data = `<envEvento xmlns="${nfeNs}" versao="1.00"><idLote>${lot}</idLote>${events}</envEvento>`;
  return `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">${data}</nfeDadosMsg></soap:Body></soap:Envelope>`;
}

export function buildNonRealizedEnvelope(document, signingKey, signingCert, now = new Date()) {
  const timestamp = now.toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const event = eventXml(document, signingKey, signingCert, timestamp, "210240", document.justification);
  const data = `<envEvento xmlns="${nfeNs}" versao="1.00"><idLote>${String(now.getTime()).slice(-15)}</idLote>${event}</envEvento>`;
  return `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">${data}</nfeDadosMsg></soap:Body></soap:Envelope>`;
}

function getLocal(node, name) {
  if (!node || typeof node !== "object") return undefined;
  const entry = Object.entries(node).find(([key]) => key.split(":").at(-1) === name);
  return entry?.[1];
}

function findLocal(node, name, depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return undefined;
  const direct = getLocal(node, name);
  if (direct !== undefined) return direct;
  for (const value of Object.values(node)) {
    const nested = findLocal(value, name, depth + 1);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

export function parseManifestResponse(xml, requested) {
  if (typeof xml !== "string" || xml.length > 1_000_000 || !xml.includes("retEnvEvento")) throw new Error("Resposta da manifestação inválida.");
  const parsed = new XMLParser({ ignoreAttributes: true, parseTagValue: false, processEntities: false }).parse(xml);
  const envelope = getLocal(parsed, "Envelope");
  const body = getLocal(envelope, "Body");
  const batch = findLocal(body, "retEnvEvento");
  if (!batch) throw new Error("A SEFAZ não devolveu o lote da manifestação.");
  const batchStatus = String(getLocal(batch, "cStat") ?? "");
  const events = getLocal(batch, "retEvento");
  const list = Array.isArray(events) ? events : events ? [events] : [];
  if (batchStatus !== "128" || !list.length) throw new Error(`SEFAZ recusou o lote: ${batchStatus} ${String(getLocal(batch, "xMotivo") ?? "").slice(0, 160)}`);
  const byKey = new Map();
  for (const event of list) {
    const info = getLocal(event, "infEvento");
    const key = String(getLocal(info, "chNFe") ?? "");
    if (!requested.some((doc) => doc.accessKey === key) || byKey.has(key)) throw new Error("A SEFAZ devolveu eventos que não correspondem à seleção.");
    const code = String(getLocal(info, "cStat") ?? "");
    const protocol = String(getLocal(info, "nProt") ?? "");
    byKey.set(key, { accessKey: key, status: code, protocol: code === "135" && /^\d{15}$/.test(protocol) ? protocol : null,
      message: String(getLocal(info, "xMotivo") ?? "").slice(0, 160) });
  }
  if (byKey.size !== requested.length) throw new Error("A SEFAZ não devolveu resposta para todas as NF-e.");
  return requested.map((doc) => byKey.get(doc.accessKey));
}

export async function sendManifest(env, documents) {
  if (!env.NFE_CERT || !env.NFE_SIGNING_KEY || !env.NFE_SIGNING_CERT) throw new Error("Assinatura da Ciência ainda não configurada no conector.");
  const body = buildManifestEnvelope(documents, env.NFE_SIGNING_KEY, env.NFE_SIGNING_CERT);
  const response = await env.NFE_CERT.fetch(new Request(eventUrl, { method: "POST", headers: {
    "Content-Type": "application/soap+xml; charset=utf-8; action=\"" + soapAction + "\"",
  }, body }));
  if (!response.ok) {
    const fault = (await response.text()).slice(0, 12_000);
    const reason = fault.match(/<(?:\w+:)?(?:faultstring|Text)\b[^>]*>([^<]+)/i)?.[1]?.replace(/[\r\n\t]+/g, " ").slice(0, 180);
    throw new Error(`Serviço de manifestação da SEFAZ recusou a chamada (HTTP ${response.status})${reason ? `: ${reason}` : ""}.`);
  }
  return parseManifestResponse(await response.text(), documents);
}

export async function sendNonRealizedManifest(env, document) {
  if (!env.NFE_CERT || !env.NFE_SIGNING_KEY || !env.NFE_SIGNING_CERT) throw new Error("Assinatura da manifestação não configurada no conector.");
  const body = buildNonRealizedEnvelope(document, env.NFE_SIGNING_KEY, env.NFE_SIGNING_CERT);
  const response = await env.NFE_CERT.fetch(new Request(eventUrl, { method: "POST", headers: {
    "Content-Type": "application/soap+xml; charset=utf-8; action=\"" + soapAction + "\"",
  }, body }));
  if (!response.ok) {
    const fault = (await response.text()).slice(0, 12_000);
    const reason = fault.match(/<(?:\w+:)?(?:faultstring|Text)\b[^>]*>([^<]+)/i)?.[1]?.replace(/[\r\n\t]+/g, " ").slice(0, 180);
    throw new Error(`Serviço de manifestação da SEFAZ recusou a chamada (HTTP ${response.status})${reason ? `: ${reason}` : ""}.`);
  }
  const [result] = parseManifestResponse(await response.text(), [document]);
  return result;
}

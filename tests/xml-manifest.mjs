import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { SignedXml } from "xml-crypto";
import { buildManifestEnvelope, parseManifestResponse } from "../integrations/nfe-distribuicao/manifest.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const documents = [
  { accessKey: "41261112345678000123550010000000011000000019", cnpj: "21615084000100" },
  { accessKey: "41261112345678000123550010000000021000000017", cnpj: "21615084001209" },
];
const envelope = buildManifestEnvelope(documents, privateKey, undefined, new Date("2026-11-21T10:00:00Z"));
assert.match(envelope, /<soap:Body><nfeDadosMsg xmlns="http:\/\/www.portalfiscal.inf.br\/nfe\/wsdl\/NFeRecepcaoEvento4"><envEvento/);
assert.doesNotMatch(envelope, /<nfeRecepcaoEventoNF>/);
assert.equal((envelope.match(/<evento /g) ?? []).length, 2);
assert.match(envelope, /<tpEvento>210210<\/tpEvento>/);
assert.match(envelope, /<dhEvento>2026-11-21T10:00:00\+00:00<\/dhEvento>/);
assert.match(envelope, /<CNPJ>21615084001209<\/CNPJ>/);
for (const event of envelope.match(/<evento .*?<\/evento>/g) ?? []) {
  const signature = event.match(/<Signature[\s\S]*?<\/Signature>/)?.[0];
  assert.ok(signature);
  const verifier = new SignedXml({ publicCert: publicKey });
  verifier.loadSignature(signature);
  assert.equal(verifier.checkSignature(event), true);
}
const result = parseManifestResponse(`<soap:Envelope><soap:Body><nfeRecepcaoEventoNFResult><retEnvEvento><cStat>128</cStat><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><chNFe>${documents[0].accessKey}</chNFe><nProt>123456789012345</nProt></infEvento></retEvento><retEvento><infEvento><cStat>573</cStat><xMotivo>Duplicidade</xMotivo><chNFe>${documents[1].accessKey}</chNFe></infEvento></retEvento></retEnvEvento></nfeRecepcaoEventoNFResult></soap:Body></soap:Envelope>`, documents);
assert.equal(result[0].status, "135");
assert.equal(result[0].protocol, "123456789012345");
assert.equal(result[1].status, "573");
assert.equal(result[1].protocol, null);
assert.throws(() => parseManifestResponse("<soap:Envelope/>", documents));
console.log("Ciência: assinatura e interpretação de resposta verificadas.");

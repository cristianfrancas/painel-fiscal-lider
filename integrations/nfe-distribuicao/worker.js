// Conector independente: requer binding mTLS NFE_CERT e segredo COLLECTOR_TOKEN.
// Nunca recebe PFX, senha ou XML pelo navegador. Não manifesta documentos.
const sefazUrl = "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx";
const soapAction = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse";

function envelope(cnpj, nsu) {
  if (!/^\d{14}$/.test(cnpj) || !/^\d{15}$/.test(nsu)) throw new Error("CNPJ ou NSU inválido");
  return `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>1</tpAmb><CNPJ>${cnpj}</CNPJ><distNSU><ultNSU>${nsu}</ultNSU></distNSU></distDFeInt></nfeDadosMsg></nfeDistDFeInteresse></soap:Body></soap:Envelope>`;
}

async function sync(env) {
  if (!env.NFE_CERT || !env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Conector sem certificado, token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const headers = { Authorization: `Bearer ${env.COLLECTOR_TOKEN}` };
  const state = await fetch(new URL("/api/xml-recebidos/collector", base), { headers });
  if (!state.ok) throw new Error(`Painel recusou consulta de cursores: HTTP ${state.status}`);
  const { branches } = await state.json();
  if (!Array.isArray(branches) || branches.length > 30) throw new Error("Cadastro de filiais inválido");
  const selected = env.TEST_BRANCH ? branches.filter((branch) => branch.branch === env.TEST_BRANCH) : branches;
  if (env.TEST_BRANCH && selected.length !== 1) throw new Error("Filial de teste não encontrada no Painel");
  let success = 0, failures = 0;
  for (const branch of selected) {
    if (branch.nextCheckAt && new Date(branch.nextCheckAt).getTime() > Date.now()) continue;
    try {
      const response = await env.NFE_CERT.fetch(new Request(sefazUrl, { method: "POST", headers: {
        "Content-Type": "text/xml; charset=utf-8", SOAPAction: soapAction,
      }, body: envelope(branch.cnpj, branch.lastNsu) }));
      if (!response.ok) throw new Error(`SEFAZ HTTP ${response.status}`);
      const soapXml = await response.text();
      if (soapXml.length > 12_000_000) throw new Error("Resposta da SEFAZ acima de 12 MB");
      const stored = await fetch(new URL("/api/xml-recebidos/collector", base), { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ branch: branch.branch, requestNsu: branch.lastNsu, soapXml }) });
      if (!stored.ok) {
        const value = (tag) => soapXml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? "ausente";
        const firstNsu = soapXml.match(/<docZip\b[^>]*\bNSU="([^"]+)"/)?.[1] ?? "nenhum";
        console.error(`Resposta rejeitada ${branch.branch}: cStat=${value("cStat")}, ultNSU=${value("ultNSU")}, maxNSU=${value("maxNSU")}, primeiroDocNSU=${firstNsu}, pedidoNSU=${branch.lastNsu}`);
        throw new Error(`Painel recusou lote: HTTP ${stored.status}: ${(await stored.text()).slice(0, 200)}`);
      }
      success++;
    } catch (error) { failures++; console.error(`Falha na filial ${branch.branch}:`, error); }
  }
  console.log(`Distribuição NF-e: ${success} filiais consultadas, ${failures} falhas`);
}

export default {
  async scheduled(_event, env) { await sync(env); },
  async fetch() { return new Response("Conector sem acesso público.", { status: 404 }); },
};

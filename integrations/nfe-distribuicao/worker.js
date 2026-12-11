// Conector independente: requer binding mTLS NFE_CERT e segredo COLLECTOR_TOKEN.
// Nunca recebe PFX, senha ou XML pelo navegador. O painel autoriza e audita a Ciência.
import { sendManifest, sendNonRealizedManifest } from "./manifest.js";
const sefazUrl = "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx";
const soapAction = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse";
const nfseBase = "https://adn.nfse.gov.br";

async function syncNfse(env, requestedBranch, scheduledGroup) {
  if (!env.NFE_CERT || !env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("NFS-e sem certificado, token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const endpoint = new URL("/api/xml-recebidos/nfse/collector", base);
  const headers = { Authorization: `Bearer ${env.COLLECTOR_TOKEN}` };
  const state = await fetch(endpoint, { headers });
  if (!state.ok) throw new Error(`Painel recusou cursores NFS-e: HTTP ${state.status}`);
  const { branches } = await state.json();
  if (!Array.isArray(branches) || branches.length > 30) throw new Error("Cadastro NFS-e inválido");
  const selected = requestedBranch ? branches.filter((item) => item.branch === requestedBranch)
    : env.TEST_BRANCH ? branches.filter((item) => item.branch === env.TEST_BRANCH)
    : [...branches].sort((a, b) => a.branch.localeCompare(b.branch)).filter((_, index) => index % 2 === scheduledGroup);
  if (requestedBranch && selected.length !== 1) throw new Error("Filial NFS-e não encontrada no painel");
  let success = 0, skipped = 0, failures = 0;
  const results = [];
  for (const branch of selected) {
    if (branch.nextCheckAt && new Date(branch.nextCheckAt).getTime() > Date.now()) {
      skipped++; results.push({ branch: branch.branch, status: "cooldown", nextCheckAt: branch.nextCheckAt }); continue;
    }
    let claim;
    try {
      const locked = await fetch(endpoint, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ branch: branch.branch }) });
      if (locked.status === 409 || locked.status === 429) {
        skipped++; results.push({ branch: branch.branch, status: "skipped", message: (await locked.json()).error }); continue;
      }
      if (!locked.ok) throw new Error(`Painel recusou bloqueio NFS-e: HTTP ${locked.status}`);
      claim = await locked.json();
      let lastNsu = claim.lastNsu;
      let documents = 0, events = 0, scanned = 0, batches = 0, latestStatus = "";
      const deadline = Date.now() + 45_000;
      for (let page = 0; page < 60; page += 1) {
        const url = new URL(`/contribuintes/DFe/${lastNsu}`, nfseBase);
        url.searchParams.set("cnpjConsulta", claim.cnpj);
        url.searchParams.set("lote", "true");
        const response = await env.NFE_CERT.fetch(new Request(url, { method: "GET", headers: { Accept: "application/json" } }));
        if (![200, 404].includes(response.status)) {
          const body = await response.text();
          let reason = `ADN HTTP ${response.status}`;
          try {
            const details = JSON.parse(body);
            const first = details.Erros?.[0];
            if (first) reason += `: ${String(first.Codigo ?? "")} ${String(first.Descricao ?? "")}`.slice(0, 150);
          } catch { /* Resposta fora do formato esperado; não exibir dados do serviço. */ }
          throw new Error(reason);
        }
        const json = await response.json();
        if (!json || typeof json !== "object" || JSON.stringify(json).length > 11_500_000) throw new Error("Resposta do ADN inválida ou excessiva");
        const stored = await fetch(endpoint, { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ branch: claim.branch, requestNsu: lastNsu, lease: claim.lease, httpStatus: response.status, response: json }) });
        if (!stored.ok) throw new Error(`Painel recusou lote NFS-e: HTTP ${stored.status}: ${(await stored.text()).slice(0, 180)}`);
        const saved = await stored.json();
        batches++; documents += saved.documents ?? 0; events += saved.events ?? 0; scanned += saved.scanned ?? 0;
        latestStatus = saved.status; lastNsu = saved.lastNsu;
        if (saved.status === "NENHUM_DOCUMENTO_LOCALIZADO" || Date.now() >= deadline) break;
      }
      success++; results.push({ branch: branch.branch, status: latestStatus, documents, events, scanned, batches, lastNsu });
    } catch (error) {
      failures++; const message = error instanceof Error ? error.message : "Falha na consulta NFS-e";
      results.push({ branch: branch.branch, status: "error", message });
      console.error(`NFS-e ${branch.branch}:`, error);
    } finally {
      if (claim?.lease) await fetch(endpoint, { method: "DELETE", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ cnpj: claim.cnpj, lease: claim.lease }) }).catch((error) => console.error(`Falha ao liberar consulta NFS-e ${branch.branch}:`, error));
    }
  }
  console.log(`Distribuição NFS-e: ${success} filiais consultadas, ${skipped} aguardando, ${failures} falhas`);
  return { success, skipped, failures, results };
}

function envelope(cnpj, nsu) {
  if (!/^\d{14}$/.test(cnpj) || !/^\d{15}$/.test(nsu)) throw new Error("CNPJ ou NSU inválido");
  return `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>1</tpAmb><CNPJ>${cnpj}</CNPJ><distNSU><ultNSU>${nsu}</ultNSU></distNSU></distDFeInt></nfeDadosMsg></nfeDistDFeInteresse></soap:Body></soap:Envelope>`;
}

async function recordAttempt(base, headers, claim, stage, details = {}) {
  if (!claim.attemptId) return;
  const response = await fetch(new URL("/api/xml-recebidos/collector", base), {
    method: "PATCH", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ branch: claim.branch, lease: claim.lease, attemptId: claim.attemptId, stage, ...details }),
  });
  if (!response.ok) throw new Error(`Painel recusou auditoria ${stage}: HTTP ${response.status}`);
}

async function sync(env, requestedBranch, scheduledGroup) {
  if (!env.NFE_CERT || !env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Conector sem certificado, token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const headers = { Authorization: `Bearer ${env.COLLECTOR_TOKEN}` };
  const state = await fetch(new URL("/api/xml-recebidos/collector", base), { headers });
  if (!state.ok) throw new Error(`Painel recusou consulta de cursores: HTTP ${state.status}`);
  const { branches } = await state.json();
  if (!Array.isArray(branches) || branches.length > 30) throw new Error("Cadastro de filiais inválido");
  const selected = requestedBranch ? branches.filter((branch) => branch.branch === requestedBranch)
    : env.TEST_BRANCH ? branches.filter((branch) => branch.branch === env.TEST_BRANCH)
    : scheduledGroup === undefined ? branches : [...branches].sort((a, b) => a.branch.localeCompare(b.branch)).filter((_, index) => index % 2 === scheduledGroup);
  if (requestedBranch && selected.length !== 1) throw new Error("Filial não encontrada no Painel");
  if (env.TEST_BRANCH && selected.length !== 1) throw new Error("Filial de teste não encontrada no Painel");
  let success = 0, failures = 0, skipped = 0;
  const results = [];
  for (const branch of selected) {
    if (branch.nextCheckAt && new Date(branch.nextCheckAt).getTime() > Date.now()) {
      skipped++; results.push({ branch: branch.branch, status: "cooldown", nextCheckAt: branch.nextCheckAt }); continue;
    }
    let claim;
    let responseDetails = {};
    try {
      const locked = await fetch(new URL("/api/xml-recebidos/collector", base), { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ branch: branch.branch }) });
      if (locked.status === 409 || locked.status === 429) {
        skipped++; results.push({ branch: branch.branch, status: "skipped", message: (await locked.json()).error }); continue;
      }
      if (!locked.ok) throw new Error(`Painel recusou bloqueio: HTTP ${locked.status}`);
      claim = await locked.json();
      const response = await env.NFE_CERT.fetch(new Request(sefazUrl, { method: "POST", headers: {
        "Content-Type": "text/xml; charset=utf-8", SOAPAction: soapAction,
      }, body: envelope(claim.cnpj, claim.lastNsu) }));
      responseDetails = { httpStatus: response.status };
      const soapXml = await response.text();
      const field = (tag) => soapXml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
      const sefazStatus = field("cStat"), responseNsu = field("ultNSU"), maxNsu = field("maxNSU");
      responseDetails = { ...responseDetails, ...(sefazStatus && /^\d{3}$/.test(sefazStatus) ? { sefazStatus } : {}), ...(responseNsu && /^\d{15}$/.test(responseNsu) ? { responseNsu } : {}), ...(maxNsu && /^\d{15}$/.test(maxNsu) ? { maxNsu } : {}) };
      await recordAttempt(base, headers, claim, "response", responseDetails).catch((error) => console.error(`Falha ao auditar resposta ${branch.branch}:`, error));
      if (!response.ok) throw new Error(`SEFAZ HTTP ${response.status}`);
      if (soapXml.length > 12_000_000) throw new Error("Resposta da SEFAZ acima de 12 MB");
      const stored = await fetch(new URL("/api/xml-recebidos/collector", base), { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ branch: claim.branch, requestNsu: claim.lastNsu, soapXml }) });
      if (!stored.ok) {
        const value = (tag) => soapXml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? "ausente";
        const firstNsu = soapXml.match(/<docZip\b[^>]*\bNSU="([^"]+)"/)?.[1] ?? "nenhum";
        console.error(`Resposta rejeitada ${branch.branch}: cStat=${value("cStat")}, ultNSU=${value("ultNSU")}, maxNSU=${value("maxNSU")}, primeiroDocNSU=${firstNsu}, pedidoNSU=${claim.lastNsu}`);
        throw new Error(`Painel recusou lote: HTTP ${stored.status}: ${(await stored.text()).slice(0, 200)}`);
      }
      const saved = await stored.json();
      await recordAttempt(base, headers, claim, "saved", responseDetails).catch((error) => console.error(`Falha ao auditar gravação ${branch.branch}:`, error));
      success++; results.push({ branch: branch.branch, status: saved.statusCode, documents: saved.documents, message: saved.message, nextCheckAt: saved.nextCheckAt });
    } catch (error) {
      if (claim) await recordAttempt(base, headers, claim, "error", { ...responseDetails, error: error instanceof Error ? error.message : "Falha na consulta" }).catch((auditError) => console.error(`Falha ao auditar erro ${branch.branch}:`, auditError));
      failures++; results.push({ branch: branch.branch, status: "error", message: error instanceof Error ? error.message : "Falha na consulta" }); console.error(`Falha na filial ${branch.branch}:`, error);
    }
    finally {
      if (claim?.lease) await fetch(new URL("/api/xml-recebidos/collector", base), { method: "DELETE", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ cnpj: claim.cnpj, lease: claim.lease }) }).catch((error) => console.error(`Falha ao liberar filial ${branch.branch}:`, error));
    }
  }
  console.log(`Distribuição NF-e: ${success} filiais consultadas, ${skipped} aguardando, ${failures} falhas`);
  return { success, skipped, failures, results };
}

async function autoCiencia(env, scheduledGroup) {
  if (!env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Ciência automática sem token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const headers = { Authorization: `Bearer ${env.COLLECTOR_TOKEN}` };
  const state = await fetch(new URL("/api/xml-recebidos/collector", base), { headers });
  if (!state.ok) throw new Error(`Painel recusou filiais da Ciência: HTTP ${state.status}`);
  const { branches } = await state.json();
  if (!Array.isArray(branches) || branches.length > 30) throw new Error("Cadastro de filiais inválido");
  const selected = env.TEST_BRANCH ? branches.filter((branch) => branch.branch === env.TEST_BRANCH)
    : [...branches].sort((a, b) => a.branch.localeCompare(b.branch)).filter((_, index) => index % 2 === scheduledGroup);
  let accepted = 0, rejected = 0, failures = 0;
  for (const branch of selected) {
    for (let batch = 0; batch < 5; batch += 1) {
      try {
        const response = await fetch(new URL("/api/xml-recebidos/collector/ciencia", base), {
          method: "POST", headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ branch: branch.branch }), signal: AbortSignal.timeout(120_000),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(`${branch.branch}: HTTP ${response.status} ${String(result.error ?? "").slice(0, 160)}`);
        accepted += result.accepted ?? 0;
        rejected += result.rejected ?? 0;
        if (!result.hasMore || !result.processed) break;
      } catch (error) { failures++; console.error(`Ciência automática ${branch.branch}:`, error); break; }
    }
  }
  console.log(`Ciência automática: ${accepted} registradas, ${rejected} recusadas, ${failures} falhas nas filiais do grupo ${scheduledGroup}`);
}

async function refreshXmlFlow(env) {
  if (!env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Fluxo XML sem token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const response = await fetch(new URL("/api/xml-recebidos/collector/fluxo", base), {
    method: "POST", headers: { Authorization: `Bearer ${env.COLLECTOR_TOKEN}` }, signal: AbortSignal.timeout(105_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Conferência rápida do fluxo: HTTP ${response.status} ${String(result.error ?? "").slice(0, 160)}`);
  if (result.checked || result.failures) console.log(`Fluxo XML: ${result.checked} notas conferidas, ${result.booked} escrituradas, ${result.approvalsChanged} aprovações alteradas, ${result.failures} falhas`);
}

async function refreshBookkeeping(env, scheduledGroup, kind = "nfe") {
  if (!env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Conferência XML/SF1 sem token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const headers = { Authorization: `Bearer ${env.COLLECTOR_TOKEN}` };
  const state = await fetch(new URL("/api/xml-recebidos/collector", base), { headers });
  if (!state.ok) throw new Error(`Painel recusou filiais da conferência: HTTP ${state.status}`);
  const { branches } = await state.json();
  if (!Array.isArray(branches) || branches.length > 30) throw new Error("Cadastro de filiais inválido");
  const selected = env.TEST_BRANCH ? branches.filter((branch) => branch.branch === env.TEST_BRANCH)
    : [...branches].sort((a, b) => a.branch.localeCompare(b.branch)).filter((_, index) => index % 2 === scheduledGroup);
  const target = new URL(kind === "nfse" ? "/api/xml-recebidos/nfse/collector/escrituracao" : "/api/xml-recebidos/collector/escrituracao", base);
  let compared = 0, failures = 0;
  for (let start = 0; start < selected.length; start += 2) {
    const results = await Promise.allSettled(selected.slice(start, start + 2).map(async (branch) => {
      const response = await fetch(target, { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ branch: branch.branch }), signal: AbortSignal.timeout(180_000) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`${branch.branch}: HTTP ${response.status} ${String(result.error ?? result.errors?.[0]?.message ?? "").slice(0, 160)}`);
      if (result.errors?.length) console.error(`Conferência XML/SF1 ${branch.branch}: meses com falha: ${JSON.stringify(result.errors).slice(0, 400)}`);
      return (result.months ?? []).reduce((sum, month) => sum + (month.compared ?? 0), 0);
    }));
    for (const result of results) result.status === "fulfilled" ? compared += result.value
      : (failures++, console.error("Conferência XML/SF1:", result.reason));
  }
  console.log(`Conferência XML/SF1: ${compared} XMLs comparados, ${failures} filiais com falha`);
  if (failures) throw new Error("Uma ou mais filiais falharam na conferência XML/SF1");
}

async function syncModalities(env, scheduledTime) {
  if (!env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Atualização de Modalidades sem token ou URL do painel");
  const when = new Date(scheduledTime);
  const hour = when.getUTCHours();
  const slot = (hour - 10) % 6;
  if (slot < 0 || slot > 5) throw new Error("Horário de Modalidades inválido");
  const branches = ["0101", "0102", "0103", "0104", "0105", "0106", "0107", "0108", "0109", "0110", "0111", "0112"];
  const pair = branches.slice(slot * 2, slot * 2 + 2);
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const target = new URL("/api/crm/modalidades/automatic", base);
  const run = async (branch, selectedPeriod) => {
    const response = await fetch(target, { method: "POST", headers: {
      Authorization: `Bearer ${env.COLLECTOR_TOKEN}`, "Content-Type": "application/json",
    }, body: JSON.stringify({ branch, period: selectedPeriod }), signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`${branch}/${selectedPeriod}: HTTP ${response.status} ${(await response.text()).slice(0, 160)}`);
    return `${branch}/${selectedPeriod}: ${JSON.stringify(await response.json()).slice(0, 160)}`;
  };
  const jobs = pair.map((branch) => run(branch, "current"));
  if (hour >= 16 && when.getUTCDate() <= 2) jobs.push(...pair.map((branch) => run(branch, "previous")));
  const results = await Promise.allSettled(jobs);
  for (const result of results) result.status === "fulfilled" ? console.log(`Modalidades ${result.value}`) : console.error("Modalidades: falha na consulta diária:", result.reason);
  if (results.some((result) => result.status === "rejected")) throw new Error("Uma ou mais filiais falharam na atualização diária de Modalidades");
}

async function syncNfeMonitor(env, scheduledGroup, requestedBranch) {
  if (!env.COLLECTOR_TOKEN || !env.PANEL_URL) throw new Error("Monitor NF-e sem token ou URL do painel");
  const base = new URL(env.PANEL_URL);
  if (base.protocol !== "https:") throw new Error("O painel deve usar HTTPS");
  const branches = ["0101", "0102", "0103", "0104", "0105", "0106", "0107", "0108", "0109", "0110", "0111", "0112"];
  const selected = requestedBranch ? branches.filter((branch) => branch === requestedBranch)
    : env.TEST_BRANCH ? branches.filter((branch) => branch === env.TEST_BRANCH)
    : branches.filter((_, index) => index % 2 === scheduledGroup);
  if ((requestedBranch || env.TEST_BRANCH) && selected.length !== 1) throw new Error("Filial do Monitor inválida");
  const target = new URL("/api/monitor/automatic", base);
  let checked = 0, green = 0, blue = 0, failures = 0;
  const errors = [];
  for (let start = 0; start < selected.length; start += 2) {
    const results = await Promise.allSettled(selected.slice(start, start + 2).map(async (branch) => {
      const response = await fetch(target, { method: "POST", headers: {
        Authorization: `Bearer ${env.COLLECTOR_TOKEN}`, "Content-Type": "application/json",
      }, body: JSON.stringify({ branch }), signal: AbortSignal.timeout(105_000) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`${branch}: HTTP ${response.status} ${String(result.error ?? "").slice(0, 160)}`);
      if (result.branch !== branch || !Number.isSafeInteger(result.total) || !Number.isSafeInteger(result.green) || !Number.isSafeInteger(result.blue))
        throw new Error(`${branch}: resposta inválida do Monitor`);
      return result;
    }));
    for (const result of results) {
      if (result.status === "fulfilled") { checked += result.value.total; green += result.value.green; blue += result.value.blue; }
      else { failures++; errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason)); console.error("Monitor NF-e:", result.reason); }
    }
  }
  console.log(`Monitor NF-e: ${selected.length - failures} filiais consultadas, ${checked} notas, ${blue} azuis, ${failures} falhas`);
  if (failures) throw new Error(requestedBranch ? errors[0] : "Uma ou mais filiais falharam no Monitor NF-e");
  return { branches: selected.length, total: checked, green, blue };
}

export default {
  async scheduled(event, env) {
    if (event.cron === "15 10-21 * * *") await syncModalities(env, event.scheduledTime);
    else if (event.cron === "45 * * * *" || event.cron === "50 * * * *") {
      const group = event.cron === "45 * * * *" ? 0 : 1;
      const jobs = await Promise.allSettled([(async () => { await sync(env, undefined, group); await refreshBookkeeping(env, group); })(),
        ...(env.NFSE_AUTOSYNC === "1" ? [(async () => { await syncNfse(env, undefined, group); await refreshBookkeeping(env, group, "nfse"); })()] : [])]);
      for (const result of jobs) if (result.status === "rejected") console.error("Rotina horária XML:", result.reason);
    }
    else if (event.cron === "55 * * * *") await autoCiencia(env, 0);
    else if (event.cron === "*/2 * * * *") {
      const minute = new Date(event.scheduledTime).getUTCMinutes();
      if (minute === 56) await autoCiencia(env, 1);
      else if (minute === 16 || minute === 26) {
        const jobs = await Promise.allSettled([refreshXmlFlow(env), syncNfeMonitor(env, minute === 16 ? 0 : 1)]);
        for (const job of jobs) if (job.status === "rejected") console.error("Rotina horária:", job.reason);
        if (jobs.some((job) => job.status === "rejected")) throw new Error("Falha na atualização horária do fluxo XML ou Monitor NF-e");
      }
      else if (minute !== 50) await refreshXmlFlow(env);
    }
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || !["/manual-sync", "/manifest", "/manifest/non-realized", "/nfse/manual-sync", "/monitor/manual-sync"].includes(url.pathname)) return new Response("Não encontrado.", { status: 404 });
    const expectedToken = url.pathname === "/monitor/manual-sync" ? env.MONITOR_TRIGGER_TOKEN : env.COLLECTOR_TOKEN;
    if (!expectedToken || request.headers.get("authorization") !== `Bearer ${expectedToken}`) return new Response(null, { status: 401 });
    const body = await request.json().catch(() => null);
    if (url.pathname === "/monitor/manual-sync") {
      if (typeof body?.branch !== "string" || !/^01(?:0[1-9]|1[0-2])$/.test(body.branch)) return new Response(null, { status: 400 });
      try { return Response.json({ branch: body.branch, ...await syncNfeMonitor(env, 0, body.branch) }, { headers: { "Cache-Control": "no-store" } }); }
      catch (error) { return Response.json({ branch: body.branch, error: error instanceof Error ? error.message : "Falha na consulta do Monitor" }, { status: 502 }); }
    }
    if (url.pathname === "/nfse/manual-sync") {
      if (!body || typeof body.branch !== "string" || !/^\d{4}$/.test(body.branch)) return new Response(null, { status: 400 });
      try { return Response.json(await syncNfse(env, body.branch), { headers: { "Cache-Control": "no-store" } }); }
      catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Falha na consulta NFS-e" }, { status: 502 }); }
    }
    if (url.pathname === "/manifest") {
      if (!Array.isArray(body?.documents) || body.documents.length < 1 || body.documents.length > 20 || body.documents.some((doc) => !/^\d{44}$/.test(doc?.accessKey) || !/^\d{14}$/.test(doc?.cnpj))) return new Response(null, { status: 400 });
      try { return Response.json({ results: await sendManifest(env, body.documents) }, { headers: { "Cache-Control": "no-store" } }); }
      catch (error) { console.error("Falha na Ciência da Operação:", error); return Response.json({ error: error instanceof Error ? error.message : "Falha na Ciência da Operação." }, { status: 502 }); }
    }
    if (url.pathname === "/manifest/non-realized") {
      if (!body || !/^\d{44}$/.test(body.accessKey) || !/^21615084\d{6}$/.test(body.cnpj)
        || typeof body.justification !== "string" || body.justification.length > 1024) return new Response(null, { status: 400 });
      try { return Response.json({ result: await sendNonRealizedManifest(env, body) }, { headers: { "Cache-Control": "no-store" } }); }
      catch (error) { console.error("Falha na Operação não Realizada:", error); return Response.json({ error: error instanceof Error ? error.message : "Falha na manifestação." }, { status: 502 }); }
    }
    if (!body || typeof body.branch !== "string" || !/^\d{4}$/.test(body.branch)) return new Response(null, { status: 400 });
    try { return Response.json(await sync(env, body.branch), { headers: { "Cache-Control": "no-store" } }); }
    catch (error) { console.error("Falha na consulta manual:", error); return Response.json({ error: error instanceof Error ? error.message : "Falha na consulta" }, { status: 502 }); }
  },
};

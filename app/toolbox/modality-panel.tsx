"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Copy, Download, FileSpreadsheet, Search, Upload } from "lucide-react";
import { brl, integer, monthLabel } from "@/lib/dashboard";
import { buildModalityScripts, sd2LookupKey } from "@/lib/sd2-orders";
import type { ModalityData } from "@/lib/data-store";

type Props = { data: ModalityData; branches: Record<string, string>; fiscalMonths: string[]; isOwner: boolean };

function money(cents: number): string { return brl.format(cents / 100); }
function dateLabel(day: string | null): string { return day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : "—"; }
function importedAtLabel(value: string): string { return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }); }
function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click();
  URL.revokeObjectURL(url);
}

export function ModalityPanel({ data, branches, fiscalMonths, isOwner }: Props) {
  const router = useRouter();
  const months = useMemo(() => [...new Set([...data.periods.map((period) => period.month), ...fiscalMonths])].sort().reverse(), [data.periods, fiscalMonths]);
  const [month, setMonth] = useState(months[0] ?? "");
  const [filial, setFilial] = useState("all");
  const [query, setQuery] = useState("");
  const [sd2File, setSd2File] = useState<File | null>(null);
  const [uploadKey, setUploadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [apiProgress, setApiProgress] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState("");
  const period = data.periods.find((item) => item.month === month);
  const ordersFor = (item: ModalityData["alerts"][number]) =>
    data.sd2.ordersByDocument[sd2LookupKey(item.filial, item.serie, item.documento)] ?? [];
  const sellersFor = (item: ModalityData["alerts"][number]) =>
    data.sd2.sellersByDocument[sd2LookupKey(item.filial, item.serie, item.documento)] ?? [];
  const filtered = data.alerts.filter((item) =>
    item.month === month && (filial === "all" || item.filial === filial) &&
    (!query || `${item.documento} ${ordersFor(item).join(" ")} ${sellersFor(item).map((seller) => `${seller.code} ${seller.name}`).join(" ")} ${item.cliente} ${item.cfops.join(" ")}`.toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR"))));
  const scripts = useMemo(() => isOwner ? buildModalityScripts(data.alerts, data.sd2.ordersByDocument, branches, month) : [], [isOwner, data.alerts, data.sd2.ordersByDocument, branches, month]);
  const allScriptsReady = scripts.length > 0 && scripts.every((script) => Boolean(script.text));

  async function uploadSd2() {
    if (!sd2File) return;
    setBusy(true); setFeedback(null);
    try {
      const form = new FormData(); form.set("file", sd2File);
      const response = await fetch("/api/toolbox/modalidade/sd2", { method: "POST", body: form, credentials: "same-origin" });
      const result = await response.json() as { ok?: boolean; error?: string; records?: number; documents?: number; sourceRows?: number; skippedRows?: number };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível importar a SD2.");
      setFeedback({ ok: true, text: `${integer.format(result.sourceRows ?? 0)} linhas lidas. ${integer.format(result.records ?? 0)} vínculos de pedido consolidados em ${integer.format(result.documents ?? 0)} documentos.${result.skippedRows ? ` ${integer.format(result.skippedRows)} linha(s) sem os campos obrigatórios foram ignoradas.` : ""}` });
      setSd2File(null); setUploadKey((value) => value + 1); router.refresh();
    } catch (error) { setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível importar a SD2." }); }
    finally { setBusy(false); }
  }

  async function updateOrdersFromApi() {
    const targetBranches = [...new Set(data.alerts.filter((item) => item.month === month &&
      (filial === "all" || item.filial === filial)).map((item) => item.filial))].sort();
    if (!targetBranches.length) return;
    setBusy(true); setFeedback(null);
    let documents = 0;
    let linked = 0;
    const errors: string[] = [];
    try {
      for (const [index, branch] of targetBranches.entries()) {
        setApiProgress(`Consultando filial ${branch} (${index + 1}/${targetBranches.length})…`);
        try {
          const response = await fetch("/api/toolbox/modalidade/sd2-api", {
            method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
            body: JSON.stringify({ month, branch }),
          });
          const result = await response.json() as { ok?: boolean; error?: string; documents?: number; linked?: number; failures?: string[] };
          if (!response.ok || !result.ok) throw new Error(result.error ?? "Consulta indisponível.");
          documents += result.documents ?? 0;
          linked += result.linked ?? 0;
          if (result.failures?.length) errors.push(`${branch}: ${result.failures.join(", ")}`);
        } catch (error) {
          errors.push(`${branch}: ${error instanceof Error ? error.message : "Falha na consulta."}`);
        }
      }
      setFeedback({ ok: !errors.length, text: `${linked} de ${documents} documento(s) com pedido localizado na API.${errors.length ? ` Verifique as notas não consultadas: ${errors.join("; ")}.` : ""}` });
      router.refresh();
    } finally { setApiProgress(""); setBusy(false); }
  }

  async function copyScript(filialCode: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(filialCode);
    window.setTimeout(() => setCopied((current) => current === filialCode ? "" : current), 1800);
  }

  function downloadAll() {
    if (!allScriptsReady) return;
    downloadText(`ERROS_MODALIDADE_${month || "PERIODO"}.txt`, scripts.map((script) => `FILIAL ${script.filial} · ${script.branchName}\n\n${script.text}`).join("\n\n\n"));
  }

  return <div className="space-y-5">
    <section className="surface-card">
      <div className="surface-heading"><div><p className="section-eyebrow">ERRO DE MODALIDADE</p><h3>Série R com Valor ICMS diferente de zero</h3><p className="toolbox-muted mt-2">Uma linha por documento da série R com Valor ICMS diferente de zero e sem Data Cancel preenchida. Se qualquer linha do documento estiver cancelada, ele não aparece no alerta. As linhas continuam guardadas, fora da Apuração Fiscal.</p></div><AlertTriangle className="text-amber-500" size={26} /></div>
      {!data.storageAvailable && <p className="storage-warning mt-4" role="alert">Não foi possível consultar as linhas da série R. Tente novamente mais tarde.</p>}
      {data.storageAvailable && !months.length && <p className="empty-note">Ainda não há SFT importada para esta conferência. Envie a SFT mensal em Administração.</p>}
      {data.storageAvailable && months.length > 0 && <>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div><label className="filter-label" htmlFor="modality-month">Mês de entrada</label><select id="modality-month" className="clear-input" value={month} onChange={(event) => setMonth(event.target.value)}>{months.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></div>
          <div><label className="filter-label" htmlFor="modality-branch">Filial</label><select id="modality-branch" className="clear-input" value={filial} onChange={(event) => setFilial(event.target.value)}><option value="all">Todas as filiais</option>{Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select></div>
          <label className="search-box min-w-60"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar NF, pedido, vendedor, cliente ou CFOP" aria-label="Buscar erro de modalidade" /></label>
        </div>
        {!period ? <p className="storage-warning mt-4" role="status">Este mês foi importado antes da criação desta conferência. Reenvie a SFT completa do mês para carregar as linhas da série R.</p> : <>
          <div className="my-4 flex flex-wrap items-center gap-3"><span className="admin-badge"><AlertTriangle size={15} /> {integer.format(filtered.length)} documento(s) em alerta</span><span className="toolbox-muted">{integer.format(period.rows)} linha(s) de série R guardada(s) neste mês · {period.filename}</span></div>
          <p className="toolbox-muted mb-2">Pedido e vendedor consultados na API do Protheus quando disponíveis; a SD2 importada continua como apoio para o pedido. “—” indica que não foram localizados.</p>
          <div className="admin-table-scroll"><table className="toolbox-table"><thead><tr><th>Filial</th><th>NF / Série</th><th>Pedido</th><th>Vendedor</th><th>Entrada</th><th>Emissão</th><th>Cliente</th><th>CFOPs</th><th>Linhas com ICMS</th><th className="text-right">Valor ICMS consolidado</th></tr></thead><tbody>{filtered.map((item) => <tr key={item.key} className="bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-50"><td><strong>{item.filial} · {branches[item.filial] ?? item.filial}</strong></td><td className="font-semibold">{item.documento} / R</td><td className="font-semibold">{ordersFor(item).join(", ") || "—"}</td><td>{sellersFor(item).map((seller) => seller.name ? `${seller.name}${seller.code ? ` (${seller.code})` : ""}` : `Código ${seller.code}`).join(", ") || "—"}</td><td>{dateLabel(item.dataEntrada)}</td><td>{dateLabel(item.dataEmissao)}</td><td>{item.cliente || "—"}</td><td>{item.cfops.join(", ") || "—"}</td><td>{integer.format(item.lines)}</td><td className="text-right font-semibold tabular-nums">{money(item.icms)}{item.icms === 0 && <small className="block font-normal">Linhas opostas somam {money(item.icmsAbsolute)} em valores absolutos</small>}</td></tr>)}</tbody></table></div>
          {!filtered.length && <p className="empty-note">Nenhum documento não cancelado da série R com Valor ICMS diferente de zero para estes filtros.</p>}
        </>}
      </>}
    </section>

    <section className="surface-card">
      <div className="surface-heading"><div><p className="section-eyebrow">BANCO DE PEDIDOS</p><h3>Pedidos da série R</h3><p className="toolbox-muted mt-2">A API relaciona cada nota da série R ao pedido e ao vendedor por filial. A SD2.csv pode ser usada como apoio para os pedidos; o vendedor vem da API de vendas.</p></div><FileSpreadsheet size={26} className="text-[#4270ad]" /></div>
      {data.sd2.apiUpdatedAt && <p className="toolbox-muted mb-4">API atualizada em {importedAtLabel(data.sd2.apiUpdatedAt)}{data.sd2.apiFailures.length ? ` · ${data.sd2.apiFailures.length} nota(s) sem resposta da API` : ""}</p>}
      {data.sd2.import && <p className="toolbox-muted mb-4"><strong>{data.sd2.import.filename}</strong> · {integer.format(data.sd2.import.records)} vínculos · {integer.format(data.sd2.import.documents)} documentos · atualizado em {importedAtLabel(data.sd2.import.importedAt)}</p>}
      {isOwner ? <><div className="toolbox-form"><button type="button" className="primary-button" disabled={busy || !data.alerts.some((item) => item.month === month && (filial === "all" || item.filial === filial))} onClick={() => void updateOrdersFromApi()}>{apiProgress || "Atualizar pedidos pela API"}</button></div><div className="toolbox-form mt-3"><input key={uploadKey} type="file" accept=".csv,text/csv" aria-label="Arquivo SD2" disabled={busy} onChange={(event) => setSd2File(event.target.files?.[0] ?? null)} /><button type="button" className="toolbox-action" disabled={!sd2File || busy} onClick={() => void uploadSd2()}><Upload size={16} /> {busy ? "Aguarde…" : data.sd2.import ? "Atualizar SD2.csv" : "Importar SD2.csv"}</button></div></> : !data.sd2.import && !data.sd2.apiUpdatedAt && <p className="storage-warning">Os pedidos ainda não foram consultados pelo administrador.</p>}
      {feedback && <p className={`${feedback.ok ? "upload-success" : "upload-error"} mt-4`} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
    </section>

    {isOwner && <section className="surface-card">
      <div className="surface-heading"><div><p className="section-eyebrow">TEXTOS POR FILIAL</p><h3>Solicitação de correção pronta para copiar</h3><p className="toolbox-muted mt-2">Os itens repetidos foram consolidados. O cruzamento usa filial + NF + série para não misturar documentos iguais de filiais diferentes.</p></div><button type="button" className="toolbox-action" disabled={!allScriptsReady} onClick={downloadAll}><Download size={15} /> Baixar todos</button></div>
      {!month || !scripts.length ? <p className="empty-note">Não há erros de modalidade para gerar textos neste mês.</p> : !data.sd2.import && !data.sd2.apiUpdatedAt ? <p className="storage-warning">Consulte os pedidos pela API para liberar os textos.</p> : <div className="modality-script-grid">{scripts.map((script) => <article key={script.filial} className="modality-script-card">
        <div className="modality-script-heading"><div><p className="section-eyebrow">FILIAL {script.filial}</p><h4>{script.branchName}</h4><p>{integer.format(script.documents.length)} nota(s) · {integer.format(script.orders.length)} pedido(s)</p></div>{script.text && <div className="flex flex-wrap gap-2"><button type="button" className="toolbox-action" onClick={() => void copyScript(script.filial, script.text)}>{copied === script.filial ? <Check size={15} /> : <Copy size={15} />}{copied === script.filial ? "Copiado" : "Copiar texto"}</button><button type="button" className="toolbox-action" onClick={() => downloadText(`ERRO_MODALIDADE_${month}_${script.filial}.txt`, script.text)}><Download size={15} /> TXT</button></div>}</div>
        {script.missingDocuments.length ? <p className="storage-warning" role="alert">Pedido não localizado para {script.missingDocuments.join(", ")}. O texto será liberado quando a API ou a SD2 contiver todas as notas desta filial.</p> : <pre className="modality-script-text">{script.text}</pre>}
      </article>)}</div>}
    </section>}
  </div>;
}

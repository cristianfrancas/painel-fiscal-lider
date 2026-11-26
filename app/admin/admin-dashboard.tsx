"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileUp, Search, ShieldCheck, UserRoundPlus } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { brl, dateLabel, integer, monthLabel, type Cancellation } from "@/lib/dashboard";
import type { ImportLog } from "@/lib/data-store";
import type { TransferHistoryInfo } from "@/lib/transfer-history";
import { projectTransferSft } from "@/lib/project-transfer-sft";
import type { TransferCfops } from "@/lib/transfers";
import type { ViewerAccount } from "@/lib/viewer-auth";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { fiscalBookRowsToSftCsv, type FiscalBookRow } from "@/lib/sft-api-format";

type Props = {
  records: Cancellation[];
  branches: Record<string, string>;
  history: ImportLog[];
  transferHistory: TransferHistoryInfo | null;
  transferCfops: TransferCfops;
  viewers: ViewerAccount[] | null;
  crmBranches: string[];
  storageAvailable: boolean;
  userEmail: string;
  signOutPath: string;
};

const maxUploadMegabytes = 30;
const maxUploadBytes = maxUploadMegabytes * 1024 * 1024;

function Detail({ item }: { item: Cancellation }) {
  const fields = [
    ["Filial", item.filialExibicao], ["Documento fiscal", item.documento],
    ["Série", item.serie], ["Cliente", `${item.cliente} · loja ${item.loja}`],
    ["UF", item.uf], ["CFOPs", item.cfops],
    ["Emissão", dateLabel(item.dataEmissao)], ["Entrada", dateLabel(item.dataEntrada)],
    ["Cancelamento", dateLabel(item.dataCancelamento)], ["Mês", monthLabel(item.mes)],
    ["Itens / linhas", integer.format(item.qtdItens)], ["Quantidade", integer.format(item.quantidade)],
    ["Valor cancelado", brl.format(item.valorCancelado)], ["Valor total dos itens", brl.format(item.valorTotalItens)],
    ["Base ICMS", brl.format(item.baseIcms)], ["ICMS", brl.format(item.valorIcms)],
    ["IPI", brl.format(item.valorIpi)], ["PIS", brl.format(item.valorPis)],
    ["COFINS", brl.format(item.valorCofins)], ["CSLL", brl.format(item.valorCsll)],
    ["Observação", item.observacao || "—"], ["Chave", item.chave],
  ];
  return (
    <div className="detail-grid">
      {fields.map(([label, value]) => (
        <div key={label} className="detail-field"><span>{label}</span><strong>{value}</strong></div>
      ))}
    </div>
  );
}

function CrmBranchPicker({ names, selected, accounts, username, disabled, onChange }: {
  names: string[]; selected: string[]; accounts: ViewerAccount[] | null; username?: string; disabled: boolean;
  onChange: (branches: string[]) => void;
}) {
  return <fieldset className="access-branch-picker" disabled={disabled}>
    <legend>Filiais do gerente no CRM</legend>
    <p>{username ? "Mantenha ao menos uma filial para este gerente." : "Selecione uma ou mais. Sem seleção, a nova conta terá acesso geral."}</p>
    <div>{names.map((name) => {
      const assigned = accounts?.some((account) => account.username !== username && account.crmBranches.includes(name)) ?? false;
      return <label key={name}><input type="checkbox" checked={selected.includes(name)} disabled={disabled || assigned}
        onChange={(event) => onChange(event.target.checked ? [...selected, name] : selected.filter((branch) => branch !== name))} />
        <span>{name}{assigned ? " · já atribuída" : ""}</span></label>;
    })}</div>
  </fieldset>;
}

export function AdminDashboard({ records, branches, history, transferHistory, transferCfops, viewers, crmBranches, storageAvailable, userEmail, signOutPath }: Props) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [historicalFile, setHistoricalFile] = useState<File | null>(null);
  const [historicalInfo, setHistoricalInfo] = useState(transferHistory);
  const [historicalBusy, setHistoricalBusy] = useState(false);
  const [historicalProgress, setHistoricalProgress] = useState(0);
  const [historicalFeedback, setHistoricalFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState("enviar");
  const [uploading, setUploading] = useState(false);
  const [apiUsername, setApiUsername] = useState("");
  const [apiPassword, setApiPassword] = useState("");
  const [apiMonth, setApiMonth] = useState("");
  const [apiBusy, setApiBusy] = useState(false);
  const [londrinaBusy, setLondrinaBusy] = useState(false);
  const [londrinaFeedback, setLondrinaFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [apiProgress, setApiProgress] = useState("");
  const [apiFeedback, setApiFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedApiAccess, setSavedApiAccess] = useState<{ configured: boolean; username: string | null; lastSync?: { month: string; completedAt: string; rows: number } | null } | null>(null);
  const [apiAccessBusy, setApiAccessBusy] = useState(false);
  const [apiAccessFeedback, setApiAccessFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [newViewer, setNewViewer] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newCrmBranches, setNewCrmBranches] = useState<string[]>([]);
  const [viewerList, setViewerList] = useState(viewers);
  const [editingCrmUser, setEditingCrmUser] = useState<string | null>(null);
  const [editingCrmBranches, setEditingCrmBranches] = useState<string[]>([]);
  const [toDeleteViewer, setToDeleteViewer] = useState<ViewerAccount | null>(null);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [accessPending, setAccessPending] = useState(false);
  const [accessFeedback, setAccessFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearConfirmation, setClearConfirmation] = useState("");
  const [clearPending, setClearPending] = useState(false);
  const [clearFeedback, setClearFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState("all");
  const [month, setMonth] = useState("all");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [drillSearch, setDrillSearch] = useState("");
  const [drillKey, setDrillKey] = useState<string | null>(null);
  const months = useMemo(() => [...new Set(records.map((item) => item.mes).filter(Boolean))].sort().reverse(), [records]);
  const sorted = useMemo(() => [...records].sort((a, b) =>
    (b.dataCancelamento ?? "").localeCompare(a.dataCancelamento ?? "") || a.chave.localeCompare(b.chave)), [records]);
  const filtered = useMemo(() => sorted.filter((item) => {
    const haystack = `${item.documento} ${item.cliente} ${item.chave} ${item.nomeFilial}`.toLowerCase();
    return (branch === "all" || item.filial === branch) &&
      (month === "all" || item.mes === month) && haystack.includes(search.toLowerCase().trim());
  }), [sorted, branch, month, search]);
  const visible = filtered.slice(page * 50, page * 50 + 50);
  const selectedItem = records.find((item) => item.chave === selected);
  const drillMatches = useMemo(() => sorted.filter((item) =>
    `${item.documento} ${item.cliente} ${item.chave} ${item.nomeFilial}`.toLowerCase().includes(drillSearch.toLowerCase().trim())
  ).slice(0, 30), [sorted, drillSearch]);
  const drillItem = records.find((item) => item.chave === drillKey);

  useEffect(() => setViewerList(viewers), [viewers]);

  useEffect(() => {
    let active = true;
    fetch("/api/sft-api/credentials", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Não foi possível consultar o acesso automático à SFT.");
      const result = await response.json() as typeof savedApiAccess;
      if (active) setSavedApiAccess(result);
    }).catch(() => { if (active) setSavedApiAccess(null); });
    return () => { active = false; };
  }, []);

  async function changeSavedApiAccess(method: "POST" | "DELETE") {
    if (apiAccessBusy || (method === "POST" && (!apiUsername.trim() || !apiPassword))) return;
    setApiAccessBusy(true); setApiAccessFeedback(null);
    try {
      const response = await fetch("/api/sft-api/credentials", { method, credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: method === "POST" ? JSON.stringify({ username: apiUsername.trim(), password: apiPassword }) : "{}" });
      const result = await response.json() as { configured?: boolean; username?: string | null; error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível alterar o acesso salvo.");
      setSavedApiAccess({ configured: Boolean(result.configured), username: result.username ?? null });
      setApiAccessFeedback({ ok: true, text: method === "POST" ? "Acesso guardado com proteção. Você já pode testar a rotina com o botão abaixo." : "Acesso salvo removido; a atualização automática não poderá consultar o Protheus." });
      setApiPassword("");
    } catch (error) { setApiAccessFeedback({ ok: false, text: error instanceof Error ? error.message : "Falha ao alterar o acesso salvo." }); }
    finally { setApiAccessBusy(false); }
  }

  useEffect(() => {
    type ModelContext = {
      registerTool: (
        tool: {
          name: string;
          title: string;
          description: string;
          inputSchema: object;
          annotations: { readOnlyHint: boolean };
          execute: (input: unknown) => { status: string; message: string };
        },
        options: { signal: AbortSignal },
      ) => void | Promise<void>;
    };
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    try {
      void Promise.resolve(context.registerTool({
        name: "start_sft_upload",
        title: "Preparar envio da SFT",
        description: "Abre a área de envio para que o administrador selecione o CSV da SFT.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: false },
        execute(input) {
          if (typeof input !== "object" || input === null || Object.keys(input).length !== 0) {
            throw new Error("Esta ação não aceita parâmetros.");
          }
          setActiveTab("enviar");
          requestAnimationFrame(() => document.getElementById("sft-file")?.focus());
          return { status: "ready", message: "Área de envio aberta; selecione o CSV da SFT." };
        },
      }, { signal: lifecycle.signal })).catch((error) => console.error("Ferramenta de envio indisponível:", error));
    } catch (error) {
      console.error("Ferramenta de envio indisponível:", error);
    }
    return () => lifecycle.abort();
  }, []);

  async function upload() {
    if (!file) return;
    setUploading(true);
    setFeedback(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/import", { method: "POST", body: form, credentials: "same-origin" });
      const result = (await response.json()) as { error?: string; documents: number; inserted: number; updated: number; duplicatesRemoved: number; fiscalMonth: string | null; fiscalRows: number; fiscalDuplicates: number; seriesRRows: number; modalityDocuments: number; preservedBranches: string[] };
      if (!response.ok) throw new Error(result.error || "Falha no envio.");
      setFeedback({ ok: true, text: `${integer.format(result.documents)} NFs canceladas processadas: ${integer.format(result.inserted)} novas e ${integer.format(result.updated)} atualizadas. ${result.fiscalMonth ? `Apuração de ${monthLabel(result.fiscalMonth)}: ${integer.format(result.fiscalRows)} linhas válidas lidas.` : "Não havia linhas de apuração neste arquivo."} ${integer.format(result.seriesRRows)} linha(s) da série R guardada(s), fora da apuração; ${integer.format(result.modalityDocuments)} documento(s) não cancelado(s) com Valor ICMS diferente de zero em Erro de Modalidade. ${result.preservedBranches?.length ? `${result.preservedBranches.length} filial(is) já fechada(s) preservada(s) na apuração.` : ""} ${result.duplicatesRemoved + result.fiscalDuplicates ? `${integer.format(result.duplicatesRemoved + result.fiscalDuplicates)} duplicata(s) ignorada(s).` : ""} Os painéis foram atualizados.` });
      setFile(null);
      const input = document.getElementById("sft-file") as HTMLInputElement | null;
      if (input) input.value = "";
      router.refresh();
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível importar o arquivo." });
    } finally {
      setUploading(false);
    }
  }

  async function updateFromApi() {
    if (!apiUsername.trim() || !apiPassword || !apiMonth || apiBusy) return;
    setApiBusy(true); setApiFeedback(null); setApiProgress("Iniciando consultas por filial…");
    try {
      const allRows: FiscalBookRow[] = [];
      for (const branch of fiscalBookBranches) {
        let totalPages = 1;
        let totalItems: number | null = null;
        for (let page = 1; page <= totalPages; page += 1) {
          setApiProgress(`Filial ${branch} · página ${page}${totalPages > 1 ? ` de ${totalPages}` : ""} · ${integer.format(allRows.length)} linhas lidas`);
          const response = await fetch("/api/sft-api/page", {
            method: "POST", credentials: "same-origin", cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ branch, month: apiMonth, page, username: apiUsername.trim(), password: apiPassword }),
          });
          const result = await response.json() as { data?: FiscalBookRow[]; meta?: { totalPages: number; totalItems: number }; error?: string };
          if (!response.ok || !result.data || !result.meta) throw new Error(`${branch}: ${result.error || "Resposta inválida da API."}`);
          if (totalItems !== null && totalItems !== result.meta.totalItems) throw new Error(`${branch}: o total de itens mudou durante a consulta. Tente atualizar novamente.`);
          totalItems = result.meta.totalItems;
          allRows.push(...result.data);
          totalPages = Math.max(1, result.meta.totalPages);
        }
        if (allRows.filter((row) => row.branch === branch).length !== totalItems) throw new Error(`${branch}: a contagem de itens não confere. Nenhum dado foi alterado.`);
      }
      if (!allRows.length) throw new Error("A API não retornou movimentos para o mês selecionado. Nenhum dado foi alterado.");
      setApiProgress(`Preparando ${integer.format(allRows.length)} linhas para atualizar o painel…`);
      const csv = fiscalBookRowsToSftCsv(allRows);
      if (csv.byteLength > maxUploadBytes) throw new Error(`A resposta da API excede ${maxUploadMegabytes} MB. Nenhum dado foi alterado.`);
      const form = new FormData();
      form.set("file", new File([csv], `SFT-API-${apiMonth}.csv`, { type: "text/csv" }));
      const response = await fetch("/api/import", { method: "POST", body: form, credentials: "same-origin" });
      const result = await response.json() as { error?: string; documents?: number; fiscalMonth?: string | null; fiscalRows?: number; preservedBranches?: string[] };
      if (!response.ok) throw new Error(result.error || "Não foi possível aplicar os dados da API.");
      setApiFeedback({ ok: true, text: `${integer.format(allRows.length)} linhas recebidas da API. ${integer.format(result.documents ?? 0)} NFs canceladas processadas; ${integer.format(result.fiscalRows ?? 0)} linhas de apuração atualizadas. ${result.preservedBranches?.length ? `${result.preservedBranches.length} filiais fechadas preservadas.` : ""}` });
      setApiProgress("");
      router.refresh();
    } catch (error) {
      setApiFeedback({ ok: false, text: error instanceof Error ? error.message : "Falha na consulta da API. Nenhum dado foi alterado." });
      setApiProgress("");
    } finally {
      setApiPassword("");
      setApiBusy(false);
    }
  }

  async function testLondrinaApi() {
    if (!apiUsername.trim() || !apiPassword || !apiMonth || apiBusy || londrinaBusy) return;
    setLondrinaBusy(true); setLondrinaFeedback(null);
    try {
      const response = await fetch("/api/sft-api/page", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branch: "0112", month: apiMonth, page: 1, testOnly: true, username: apiUsername.trim(), password: apiPassword }) });
      const result = await response.json() as { available?: boolean; totalItems?: number; totalPages?: number; error?: string };
      if (!response.ok || !result.available) throw new Error(result.error || "O REST de Londrina ainda não respondeu.");
      setLondrinaFeedback({ ok: true, text: `REST da filial 0112 respondeu corretamente: ${integer.format(result.totalItems ?? 0)} linha(s) em ${integer.format(result.totalPages ?? 0)} página(s) neste mês. Nenhum dado foi alterado.` });
    } catch (error) {
      setLondrinaFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível testar Londrina." });
    } finally { setApiPassword(""); setLondrinaBusy(false); }
  }

  async function runSavedApiSync() {
    if (!savedApiAccess?.configured || !apiMonth || apiBusy || uploading) return;
    setApiBusy(true); setApiFeedback(null); setApiProgress("Iniciando a atualização com o acesso guardado…");
    try {
      let totalRows = 0;
      for (const branch of fiscalBookBranches) {
        setApiProgress(`Consultando filial ${branch} · ${integer.format(totalRows)} linhas recebidas`);
        const response = await fetch("/api/sft-api/sync", { method: "POST", credentials: "same-origin", cache: "no-store",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month: apiMonth, branch }) });
        const result = await response.json() as { rows?: number; error?: string };
        if (!response.ok || typeof result.rows !== "number") throw new Error(`${branch}: ${result.error || "Falha na consulta da filial."}`);
        totalRows += result.rows;
      }
      setApiProgress(`Aplicando ${integer.format(totalRows)} linhas ao painel…`);
      const response = await fetch("/api/sft-api/sync", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month: apiMonth, branch: "commit" }) });
      const result = await response.json() as { rows?: number; documents?: number; fiscalRows?: number; runDay?: string; error?: string };
      if (!response.ok || typeof result.rows !== "number") throw new Error(result.error || "Não foi possível aplicar os dados da API.");
      setSavedApiAccess((current) => current ? { ...current, lastSync: { month: apiMonth, completedAt: new Date().toISOString(), rows: result.rows! } } : current);
      setApiFeedback({ ok: true, text: `Rotina concluída com ${integer.format(result.rows)} linhas das 12 filiais. ${integer.format(result.documents ?? 0)} NFs canceladas processadas e ${integer.format(result.fiscalRows ?? 0)} linhas da apuração atualizadas.` });
      router.refresh();
    } catch (error) {
      setApiFeedback({ ok: false, text: error instanceof Error ? error.message : "Falha na rotina. Nenhum dado foi alterado." });
    } finally { setApiProgress(""); setApiBusy(false); }
  }

  async function uploadHistorical() {
    if (!historicalFile) return;
    if (historicalInfo && historicalFile.name !== historicalInfo.filename) {
      setHistoricalFeedback({ ok: false, text: `Selecione o mesmo arquivo da base atual: ${historicalInfo.filename}.` });
      return;
    }
    const reprocess = Boolean(historicalInfo);
    setHistoricalBusy(true); setHistoricalProgress(0); setHistoricalFeedback(null);
    try {
      const projected = await projectTransferSft(historicalFile, transferCfops, setHistoricalProgress);
      const form = new FormData();
      form.set("file", new File([projected.blob], "transferencias-historico.csv", { type: "text/csv" }));
      form.set("filename", historicalFile.name);
      form.set("sourceRows", String(projected.sourceRows));
      form.set("reprocess", String(reprocess));
      const response = await fetch("/api/transfers/history", { method: "POST", body: form, credentials: "same-origin" });
      const result = await response.json() as TransferHistoryInfo & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível importar a base histórica.");
      setHistoricalInfo(result); setHistoricalFile(null);
      setHistoricalFeedback({ ok: true, text: `${integer.format(result.documents)} documentos de transferência de ${result.months.length} mês(es) ${reprocess ? "reprocessados" : "importados"}. Os demais painéis não foram alterados.` });
      router.refresh();
    } catch (error) {
      setHistoricalFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível importar a base histórica." });
    } finally { setHistoricalBusy(false); }
  }

  function fileChanged(event: ChangeEvent<HTMLInputElement>) {
    const selectedFile = event.target.files?.[0] ?? null;
    if (selectedFile && selectedFile.size > maxUploadBytes) {
      setFile(null);
      event.target.value = "";
      setFeedback({ ok: false, text: `O arquivo excede ${maxUploadMegabytes} MB.` });
      return;
    }
    setFile(selectedFile);
    setFeedback(null);
  }

  async function changeAccess(method: "POST" | "PATCH" | "DELETE", body: object, success: string): Promise<boolean> {
    setAccessPending(true);
    setAccessFeedback(null);
    try {
      const response = await fetch("/api/access", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      const result = await response.json() as { error?: string; accounts?: ViewerAccount[] };
      if (!response.ok || !result.accounts) throw new Error(result.error ?? "Não foi possível alterar o acesso.");
      setViewerList(result.accounts);
      setAccessFeedback({ ok: true, text: success });
      return true;
    } catch (error) {
      setAccessFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível alterar o acesso." });
      return false;
    } finally {
      setAccessPending(false);
    }
  }

  async function clearData() {
    setClearPending(true);
    setClearFeedback(null);
    try {
      const response = await fetch("/api/clear", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: clearConfirmation }),
        credentials: "same-origin",
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível limpar a base.");
      setClearConfirmation("");
      setClearFeedback({ ok: true, text: "Base de cancelamentos e histórico de envios removidos. Agora você pode importar a SFT completa." });
      router.refresh();
    } catch (error) {
      setClearFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível limpar a base." });
    } finally {
      setClearPending(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <header className="site-header">
        <div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
          <div className="flex items-center gap-3"><div className="brand-logo"><img src="/lider-logo.png" alt="Líder Construção a seco" /></div><h1 className="brand-title">Administração</h1></div>
          <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a className="admin-link" href="/"><ArrowLeft size={15} /> Painel</a><a className="admin-link" href="/fiscal">Apuração Fiscal</a><a className="admin-link" href="/transferencias">Transferências</a><a className="admin-link" href="/toolbox">TOOLBOX</a><a className="admin-link" href="/crm">CRM Gerencial</a><a className="admin-link" href="/crm-comercial">CRM Comercial</a><a className="admin-link" href="/pedido-nf">Pedido ↔ NF</a><a className="admin-link" href="/xml-recebidos">XML Recebidos</a><a className="admin-link" href="/difal">Simular DIFAL</a><a className="admin-link" href={signOutPath} target="_top">Sair</a></div>
        </div>
      </header>
      <main className="site-container pb-16 pt-7">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ACESSO RESTRITO</p><h2 className="page-title">Gestão de dados e acessos</h2></div><span className="admin-badge"><ShieldCheck size={16} /> Somente administrador</span></div>
        {!storageAvailable && <p className="storage-warning" role="alert">A base de dados está indisponível. Não envie arquivos até a conexão ser restabelecida.</p>}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-5">
          <TabsList variant="line" className="public-tabs"><TabsTrigger value="enviar">Adicionar SFT</TabsTrigger><TabsTrigger value="base">Base Geral</TabsTrigger><TabsTrigger value="drilldown">Drilldown</TabsTrigger><TabsTrigger value="acessos">Acessos</TabsTrigger></TabsList>
          <TabsContent value="enviar" className="space-y-5">
            <section className="surface-card admin-upload-card"><div className="upload-icon"><FileUp size={28} /></div><div><p className="section-eyebrow">UM ARQUIVO · QUATRO ÁREAS</p><h3>Enviar SFT única</h3><p>As linhas com Data Cancel preenchida atualizam Cancelamentos. As linhas sem essa data formam a Apuração Fiscal, exceto série R. Todas as linhas da série R ficam guardadas fora da apuração; somente documentos sem Data Cancel preenchida e com Valor ICMS diferente de zero aparecem em Erro de Modalidade na TOOLBOX. Cancelamentos são atualizados por NF, sem duplicação. Para a apuração, envie a SFT completa de um único mês de entrada. Um reenvio atualiza as filiais ainda abertas desse mês, preservando as já fechadas e os saldos anteriores manuais. A SFT do mês seguinte inicia uma nova apuração sem alterar a anterior. Os CFOPs de transferência também atualizam a nova função Transferências, inclusive entre meses; Campo Grande e Tubarão entram apenas nesse controle. Tamanho máximo: {maxUploadMegabytes} MB.</p></div><div className="upload-controls"><input id="sft-file" type="file" accept=".csv,text/csv" onChange={fileChanged} disabled={!storageAvailable || uploading} /><button onClick={upload} disabled={!file || !storageAvailable || uploading} className="primary-button">{uploading ? "Importando…" : "Importar CSV"}</button></div>{feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role="status">{feedback.text}</p>}</section>
            <section className="surface-card admin-upload-card">
              <div className="upload-icon"><FileUp size={28} /></div>
              <div><p className="section-eyebrow">PROTHEUS · CONSULTA POR FILIAL</p><h3>Atualizar pela API da SFT</h3>
                <p>Escolha um mês de entrada. O site consulta as filiais 0101 a 0112, reúne todas as páginas e aplica os mesmos critérios da importação CSV. O teste de Londrina consulta a filial 0112 sem alterar a base. Mantenha esta página aberta até terminar.</p>
                <p className="surface-note">A atualização manual apaga a senha do formulário ao terminar. Para a rotina diária, você pode guardar o acesso protegido no site e removê-lo quando quiser.</p>
              </div>
              <form className="upload-controls sft-api-controls" onSubmit={(event) => { event.preventDefault(); void updateFromApi(); }}>
                <label>Mês <input type="month" required value={apiMonth} onChange={(event) => setApiMonth(event.target.value)} disabled={apiBusy} /></label>
                <label>Usuário Protheus <input type="text" required autoComplete="off" value={apiUsername} onChange={(event) => setApiUsername(event.target.value)} disabled={apiBusy} /></label>
                <label>Senha Protheus <input type="password" required autoComplete="off" value={apiPassword} onChange={(event) => setApiPassword(event.target.value)} disabled={apiBusy} /></label>
                <button type="submit" className="primary-button" disabled={apiBusy || uploading || !storageAvailable || !apiMonth || !apiUsername.trim() || !apiPassword}>{apiBusy ? "Consultando…" : "Atualizar pela API"}</button>
                <button type="button" className="toolbox-action" disabled={apiBusy || londrinaBusy || !apiMonth || !apiUsername.trim() || !apiPassword} onClick={() => void testLondrinaApi()}>{londrinaBusy ? "Testando Londrina…" : "Testar Londrina (0112)"}</button>
              </form>
              {londrinaFeedback && <p className={londrinaFeedback.ok ? "upload-success" : "upload-error"} role="status">{londrinaFeedback.text}</p>}
              <div className="upload-controls"><button type="button" className="toolbox-action" disabled={apiBusy || apiAccessBusy || !apiUsername.trim() || !apiPassword} onClick={() => void changeSavedApiAccess("POST")}>Guardar acesso para atualização diária</button>
                {savedApiAccess?.configured && <button type="button" className="toolbox-action" disabled={apiBusy || apiAccessBusy} onClick={() => void changeSavedApiAccess("DELETE")}>Remover acesso salvo</button>}</div>
              {savedApiAccess?.configured && <p className="surface-note">Acesso guardado para {savedApiAccess.username}. {savedApiAccess.lastSync ? `Última atualização automática: ${monthLabel(savedApiAccess.lastSync.month)} · ${integer.format(savedApiAccess.lastSync.rows)} linhas.` : "A rotina automática ainda não foi ativada."}</p>}
              {savedApiAccess?.configured && <div className="upload-controls"><button type="button" className="toolbox-action" disabled={apiBusy || uploading || !apiMonth || !storageAvailable} onClick={() => void runSavedApiSync()}>{apiBusy ? "Atualizando…" : "Testar atualização com acesso guardado"}</button><span className="surface-note">Escolha o mês de entrada acima. O teste atualiza o painel usando as mesmas regras da importação CSV.</span></div>}
              {apiAccessFeedback && <p className={apiAccessFeedback.ok ? "upload-success" : "upload-error"} role="status">{apiAccessFeedback.text}</p>}
              {apiProgress && <p className="surface-note" role="status">{apiProgress}</p>}
              {apiFeedback && <p className={apiFeedback.ok ? "upload-success" : "upload-error"} role="status">{apiFeedback.text}</p>}
            </section>
            <section className="surface-card admin-upload-card"><div className="upload-icon"><FileUp size={28} /></div><div><p className="section-eyebrow">SOMENTE TRANSFERÊNCIAS · ENVIO ÚNICO</p><h3>Base histórica de transferências</h3><p>Importe a SFT completa do início do ano. O navegador extrai apenas as transferências e os cancelamentos necessários para conciliá-las, mesmo em arquivos grandes. Tubarão (0109) e Campo Grande (0106) ficam fora das saídas exibidas neste histórico; suas entradas servem para identificar chaves e conciliar notas emitidas pelas outras filiais. Essa base alimenta somente Transferências. Apuração Fiscal, Cancelamentos e os demais painéis continuam usando exclusivamente o envio mensal acima. Os próximos meses seguem pelo envio mensal normal.</p></div>
              {historicalInfo && <p className="upload-success">Base histórica importada: {historicalInfo.filename} · {historicalInfo.months[0]} a {historicalInfo.months.at(-1)} · {integer.format(historicalInfo.documents)} documentos. Para aplicar correções, reprocesse somente este mesmo arquivo.</p>}
              <div className="upload-controls"><input aria-label="SFT histórica de transferências" type="file" accept=".csv,text/csv" disabled={!storageAvailable || historicalBusy} onChange={(event) => { setHistoricalFile(event.target.files?.[0] ?? null); setHistoricalFeedback(null); }} /><button type="button" className="primary-button" disabled={!historicalFile || !storageAvailable || historicalBusy} onClick={() => void uploadHistorical()}>{historicalBusy ? `Preparando ${historicalProgress}%…` : historicalInfo ? "Reprocessar a mesma SFT" : "Importar histórico"}</button></div>
              {historicalBusy && <progress className="w-full" value={historicalProgress} max={100} aria-label="Leitura da SFT histórica" />}
              {historicalFeedback && <p className={historicalFeedback.ok ? "upload-success" : "upload-error"} role="status">{historicalFeedback.text}</p>}
            </section>
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">HISTÓRICO</p><h3>Últimos envios</h3></div></div>{history.length ? <div className="admin-table-scroll"><Table><TableHeader><TableRow><TableHead>Arquivo</TableHead><TableHead>Data</TableHead><TableHead className="text-right">Linhas</TableHead><TableHead className="text-right">NFs</TableHead><TableHead className="text-right">Novas</TableHead><TableHead className="text-right">Atualizadas</TableHead></TableRow></TableHeader><TableBody>{history.map((item) => <TableRow key={item.id}><TableCell className="font-medium">{item.filename}</TableCell><TableCell>{new Date(item.uploadedAt).toLocaleString("pt-BR")}</TableCell><TableCell className="text-right">{integer.format(item.sourceRows)}</TableCell><TableCell className="text-right">{integer.format(item.documents)}</TableCell><TableCell className="text-right">{integer.format(item.inserted)}</TableCell><TableCell className="text-right">{integer.format(item.updated)}</TableCell></TableRow>)}</TableBody></Table></div> : <p className="empty-note">Ainda não há envios feitos pelo site.</p>}</section>
            <section className="surface-card clear-card">
              <div><p className="section-eyebrow">RECOMEÇAR A BASE</p><h3>Limpar todos os cancelamentos</h3><p>Remove a base atual e o histórico de envios para receber uma SFT com todo o período. As contas de consulta continuam cadastradas. Esta ação não pode ser desfeita pelo painel.</p></div>
              <AlertDialog open={clearOpen} onOpenChange={(open) => { setClearOpen(open); if (!open) setClearConfirmation(""); }}>
                <AlertDialogTrigger asChild><button type="button" className="danger-button" disabled={!storageAvailable || clearPending}>Limpar dados</button></AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader><AlertDialogTitle>Limpar a base de cancelamentos?</AlertDialogTitle><AlertDialogDescription>Todos os registros e o histórico de envios serão removidos. As contas de consulta serão mantidas. Depois será necessário enviar uma nova SFT para preencher o painel.</AlertDialogDescription></AlertDialogHeader>
                  <div><label className="filter-label" htmlFor="clear-confirmation">Digite LIMPAR DADOS para confirmar</label><input id="clear-confirmation" className="clear-input" value={clearConfirmation} onChange={(event) => setClearConfirmation(event.target.value)} autoComplete="off" /></div>
                  <AlertDialogFooter><AlertDialogCancel disabled={clearPending}>Cancelar</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={clearConfirmation !== "LIMPAR DADOS" || clearPending} onClick={() => void clearData()}>Limpar definitivamente</AlertDialogAction></AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              {clearFeedback && <p className={clearFeedback.ok ? "upload-success" : "upload-error"} role="status">{clearFeedback.text}</p>}
            </section>
          </TabsContent>
          <TabsContent value="base" className="space-y-4">
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">REGISTROS</p><h3>Base Geral</h3></div><span className="surface-note">{integer.format(filtered.length)} de {integer.format(records.length)} NFs</span></div><div className="admin-filters"><label className="search-box"><Search size={16} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Buscar NF, cliente ou filial" /></label><select aria-label="Filial" value={branch} onChange={(event) => { setBranch(event.target.value); setPage(0); }}><option value="all">Todas as filiais</option>{Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select><select aria-label="Mês" value={month} onChange={(event) => { setMonth(event.target.value); setPage(0); }}><option value="all">Todos os meses</option>{months.map((item) => <option key={item} value={item}>{monthLabel(item)}</option>)}</select></div><div className="admin-table-scroll"><Table><TableHeader><TableRow><TableHead>Filial</TableHead><TableHead>NF / Série</TableHead><TableHead>Cancelamento</TableHead><TableHead>Cliente</TableHead><TableHead className="text-right">Itens</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Detalhe</TableHead></TableRow></TableHeader><TableBody>{visible.map((item) => <TableRow key={item.chave}><TableCell>{item.nomeFilial}</TableCell><TableCell className="font-semibold">{item.documento} / {item.serie}</TableCell><TableCell>{dateLabel(item.dataCancelamento)}</TableCell><TableCell>{item.cliente}</TableCell><TableCell className="text-right">{integer.format(item.qtdItens)}</TableCell><TableCell className="text-right">{brl.format(item.valorCancelado)}</TableCell><TableCell><button className="text-button" onClick={() => setSelected(selected === item.chave ? null : item.chave)}>{selected === item.chave ? "Fechar" : "Ver"}</button></TableCell></TableRow>)}</TableBody></Table></div>{!visible.length && <p className="empty-note">Nenhuma NF encontrada para estes filtros.</p>}<div className="pagination"><span>Página {page + 1} de {Math.max(1, Math.ceil(filtered.length / 50))}</span><div><button disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button><button disabled={(page + 1) * 50 >= filtered.length} onClick={() => setPage(page + 1)}>Próxima</button></div></div></section>
            {selectedItem && <section className="surface-card"><div className="surface-heading"><h3>Detalhe da NF {selectedItem.documento}</h3><button className="text-button" onClick={() => setSelected(null)}>Fechar</button></div><Detail item={selectedItem} /></section>}
          </TabsContent>
          <TabsContent value="drilldown" className="space-y-4"><section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">CONSULTA DETALHADA</p><h3>Drilldown por nota fiscal</h3></div></div><label className="search-box drill-search"><Search size={17} /><input value={drillSearch} onChange={(event) => setDrillSearch(event.target.value)} placeholder="Digite a NF, chave, cliente ou filial" /></label><div className="drill-list">{drillMatches.map((item) => <button key={item.chave} className={drillKey === item.chave ? "drill-row is-active" : "drill-row"} onClick={() => setDrillKey(item.chave)}><span><strong>NF {item.documento}</strong><small>{item.nomeFilial} · {dateLabel(item.dataCancelamento)} · Cliente {item.cliente}</small></span><strong>{brl.format(item.valorCancelado)}</strong></button>)}</div></section>{drillItem && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">NOTA FISCAL</p><h3>{drillItem.documento} · Série {drillItem.serie}</h3></div></div><Detail item={drillItem} /></section>}</TabsContent>
          <TabsContent value="acessos" className="space-y-4">
            <section className="surface-card">
              <div className="surface-heading"><div><p className="section-eyebrow">CONTROLE DE ACESSO</p><h3>Quem pode consultar o painel</h3></div></div>
              <p className="access-description">Crie uma conta individual para cada pessoa. Para um gerente, selecione as filiais do CRM: ele verá somente as vendas e vendedores dessas filiais. Sem seleção, o cadastro terá acesso geral. A senha inicial deverá ser trocada no primeiro acesso.</p>
              <form className="access-add" onSubmit={(event) => { event.preventDefault(); void changeAccess("POST", { username: newViewer, password: newPassword, crmBranches: newCrmBranches }, "Usuário criado. Compartilhe a senha temporária por um canal seguro; ela não poderá ser recuperada.").then((ok) => { if (ok) { setNewViewer(""); setNewPassword(""); setNewCrmBranches([]); } }); }}>
                <label className="filter-label" htmlFor="viewer-username">Novo usuário</label>
                <CrmBranchPicker names={crmBranches} selected={newCrmBranches} accounts={viewerList} disabled={accessPending || !viewerList} onChange={setNewCrmBranches} />
                <div><input id="viewer-username" type="text" required minLength={3} maxLength={32} autoComplete="off" autoCapitalize="none" spellCheck={false} value={newViewer} onChange={(event) => setNewViewer(event.target.value)} placeholder="nome.sobrenome" disabled={accessPending || !viewerList} /><input id="viewer-temp-password" type="password" inputMode="numeric" pattern="[0-9]{6}" required minLength={6} maxLength={6} autoComplete="new-password" aria-label="Senha temporária de 6 dígitos" value={newPassword} onChange={(event) => setNewPassword(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Senha temporária · 6 dígitos" disabled={accessPending || !viewerList} /><button className="primary-button" type="submit" disabled={accessPending || !viewerList || !newViewer.trim() || !/^[0-9]{6}$/.test(newPassword)}><UserRoundPlus size={16} /> Criar usuário</button></div>
                <p className="auth-hint">Anote a senha antes de cadastrar. Se ela for perdida, use “Redefinir senha”. Não compartilhe senhas pelo chat.</p>
              </form>
              {accessFeedback && <p className={accessFeedback.ok ? "upload-success" : "upload-error"} role="status">{accessFeedback.text}</p>}
              {!viewerList && <p className="storage-warning" role="alert">Não foi possível carregar a lista de acessos. Tente atualizar a página.</p>}
            </section>
            {viewerList && <section className="surface-card"><div className="surface-heading"><h3>Contas de consulta</h3><span className="surface-note">{integer.format(viewerList.filter((viewer) => viewer.active).length + 1)} conta(s) ativas</span></div><div className="access-list"><div className="access-row"><span><strong>{userEmail}</strong><small>Administrador · acesso completo</small></span></div>{viewerList.map((viewer) => <div className="access-row" key={viewer.username}><span><strong>{viewer.username}</strong><small>{viewer.crmBranch ? `Gerente CRM · ${viewer.crmBranch} · ` : ""}{viewer.active ? (viewer.mustChangePassword ? "Ativo · aguardando troca de senha" : "Ativo") : "Bloqueado"} · {viewer.fiscalAccess ? "Apuração liberada" : "Apuração bloqueada"} · {viewer.adjustmentAccess ? "Ajustes liberados" : "Ajustes bloqueados"} · {viewer.toolboxAccess ? "Toolbox liberada" : "Toolbox bloqueada"} · {viewer.crmAccess ? "CRM liberado" : "CRM bloqueado"} · {viewer.transfersAccess ? "Transferências liberadas" : "Transferências bloqueadas"} · {viewer.orderInvoiceAccess ? "Pedido ↔ NF liberado" : "Pedido ↔ NF bloqueado"} · {viewer.xmlAccess ? "XML liberado" : "XML bloqueado"} · criado em {new Date(viewer.createdAt).toLocaleDateString("pt-BR")}{viewer.lastLoginAt ? ` · último acesso ${new Date(viewer.lastLoginAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}` : " · ainda não acessou"}</small></span><div className="access-actions">{!viewer.crmBranch && <><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_fiscal_access", fiscalAccess: !viewer.fiscalAccess }, viewer.fiscalAccess ? "Acesso à Apuração Fiscal removido." : "Acesso à Apuração Fiscal liberado para consulta e exportação.")} disabled={accessPending}>{viewer.fiscalAccess ? "Remover Apuração" : "Liberar Apuração"}</button><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_adjustment_access", adjustmentAccess: !viewer.adjustmentAccess }, viewer.adjustmentAccess ? "Simulação dos Ajustes Fiscais bloqueada." : "Simulação dos Ajustes Fiscais liberada.")} disabled={accessPending || (!viewer.fiscalAccess && !viewer.adjustmentAccess)}>{viewer.adjustmentAccess ? "Remover Ajustes" : "Liberar Ajustes"}</button><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_toolbox_access", toolboxAccess: !viewer.toolboxAccess }, viewer.toolboxAccess ? "Visualização da Toolbox bloqueada." : "Visualização da Toolbox liberada, incluindo Retidos Federais.")} disabled={accessPending}>{viewer.toolboxAccess ? "Remover Toolbox" : "Liberar Toolbox"}</button><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_transfers_access", transfersAccess: !viewer.transfersAccess }, viewer.transfersAccess ? "Acesso a Transferências removido." : "Transferências liberadas para consulta e exportação.")} disabled={accessPending}>{viewer.transfersAccess ? "Remover Transferências" : "Liberar Transferências"}</button><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_order_invoice_access", orderInvoiceAccess: !viewer.orderInvoiceAccess }, viewer.orderInvoiceAccess ? "Consulta Pedido ↔ NF bloqueada." : "Consulta Pedido ↔ NF liberada.")} disabled={accessPending}>{viewer.orderInvoiceAccess ? "Remover Pedido ↔ NF" : "Liberar Pedido ↔ NF"}</button><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_xml_access", xmlAccess: !viewer.xmlAccess }, viewer.xmlAccess ? "Acesso a XML Recebidos removido." : "Acesso a XML Recebidos liberado.")} disabled={accessPending}>{viewer.xmlAccess ? "Remover XML" : "Liberar XML"}</button></>}<button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_crm_access", crmAccess: !viewer.crmAccess }, viewer.crmAccess ? "Acesso ao CRM removido." : "Acesso ao CRM liberado para consulta e exportação.")} disabled={accessPending}>{viewer.crmAccess ? "Remover CRM" : "Liberar CRM"}</button><button type="button" className="text-button" onClick={() => { setResetTarget(resetTarget === viewer.username ? null : viewer.username); setResetPassword(""); }} disabled={accessPending}>Redefinir senha</button><button type="button" className="text-button" onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_active", active: !viewer.active }, viewer.active ? "Acesso bloqueado. As sessões abertas foram encerradas." : "Acesso reativado.")} disabled={accessPending}>{viewer.active ? "Bloquear" : "Ativar"}</button></div>{resetTarget === viewer.username && <form className="access-reset" onSubmit={(event) => { event.preventDefault(); void changeAccess("PATCH", { username: viewer.username, action: "reset", password: resetPassword }, "Senha redefinida. As sessões abertas foram encerradas; entregue a nova senha temporária por um canal seguro.").then((ok) => { if (ok) { setResetTarget(null); setResetPassword(""); } }); }}><label className="filter-label" htmlFor={`reset-${viewer.username}`}>Nova senha temporária</label><div><input id={`reset-${viewer.username}`} type="password" inputMode="numeric" pattern="[0-9]{6}" autoComplete="new-password" minLength={6} maxLength={6} required value={resetPassword} onChange={(event) => setResetPassword(event.target.value.replace(/\D/g, "").slice(0, 6))} disabled={accessPending} /><button type="submit" className="primary-button" disabled={accessPending || !/^[0-9]{6}$/.test(resetPassword)}>Salvar nova senha</button></div></form>}</div>)}</div></section>}
            {viewerList && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">CRM GERENCIAL</p><h3>Acesso à aba Modalidades</h3></div></div>
              <p className="access-description">Esta permissão é separada do CRM e começa desligada. O usuário precisa ter acesso ao CRM para visualizar as modalidades; gerentes continuam limitados às próprias filiais.</p>
              <div className="access-list mt-4">{viewerList.map((viewer) => <div className="access-row" key={viewer.username}>
                <span><strong>{viewer.username}</strong><small>{viewer.crmModalitiesAccess ? "Modalidades liberadas" : "Modalidades bloqueadas"}{viewer.crmBranches.length ? ` · ${viewer.crmBranches.join(", ")}` : ""}</small></span>
                <button type="button" className="text-button" disabled={accessPending || !viewer.crmAccess} onClick={() => void changeAccess("PATCH", { username: viewer.username, action: "set_crm_modalities_access", crmModalitiesAccess: !viewer.crmModalitiesAccess }, viewer.crmModalitiesAccess ? "Acesso a Modalidades removido." : "Acesso a Modalidades liberado.")}>{viewer.crmModalitiesAccess ? "Remover Modalidades" : "Liberar Modalidades"}</button>
              </div>)}</div>
            </section>}
            {viewerList?.some((viewer) => viewer.crmBranches.length > 0) && <section className="surface-card">
              <div className="surface-heading"><div><p className="section-eyebrow">CRM GERENCIAL</p><h3>Gerentes e filiais</h3></div></div>
              <p className="access-description">Cada filial pode pertencer a um gerente. Você pode alterar as filiais de uma conta existente ou excluir o usuário para liberar suas filiais.</p>
              <div className="access-list mt-4">{viewerList.filter((viewer) => viewer.crmBranches.length > 0).map((viewer) => <div className="access-row" key={viewer.username}>
                <span><strong>{viewer.username}</strong><small>{viewer.crmBranches.join(" · ")}</small></span>
                <div className="access-actions"><button type="button" className="text-button" disabled={accessPending} onClick={() => {
                  setEditingCrmUser(editingCrmUser === viewer.username ? null : viewer.username);
                  setEditingCrmBranches([...viewer.crmBranches]);
                }}>{editingCrmUser === viewer.username ? "Fechar edição" : "Alterar filiais"}</button>
                  <button type="button" className="text-button" disabled={accessPending} onClick={() => setToDeleteViewer(viewer)}>Excluir usuário</button></div>
                {editingCrmUser === viewer.username && <div className="access-manager-edit">
                  <CrmBranchPicker names={crmBranches} selected={editingCrmBranches} accounts={viewerList} username={viewer.username}
                    disabled={accessPending} onChange={setEditingCrmBranches} />
                  <button type="button" className="primary-button mt-3" disabled={accessPending || !editingCrmBranches.length} onClick={() => {
                    void changeAccess("PATCH", { username: viewer.username, action: "set_crm_branches", crmBranches: editingCrmBranches }, "Filiais do gerente atualizadas.")
                      .then((ok) => { if (ok) setEditingCrmUser(null); });
                  }}>Salvar filiais</button>
                </div>}
              </div>)}</div>
            </section>}
            <AlertDialog open={Boolean(toDeleteViewer)} onOpenChange={(open) => { if (!open) setToDeleteViewer(null); }}>
              <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir o usuário {toDeleteViewer?.username}?</AlertDialogTitle>
                <AlertDialogDescription>O acesso será encerrado, as filiais {toDeleteViewer?.crmBranches.join(", ")} ficarão livres e os comentários desse usuário serão excluídos. Os dados de vendas do CRM serão preservados.</AlertDialogDescription>
              </AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={accessPending}>Cancelar</AlertDialogCancel>
                <AlertDialogAction variant="destructive" disabled={accessPending || !toDeleteViewer} onClick={() => {
                  if (toDeleteViewer) void changeAccess("DELETE", { username: toDeleteViewer.username }, "Usuário excluído e filiais liberadas.").then((ok) => { if (ok) setToDeleteViewer(null); });
                }}>Excluir usuário</AlertDialogAction>
              </AlertDialogFooter></AlertDialogContent>
            </AlertDialog>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

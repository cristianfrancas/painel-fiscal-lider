"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileUp, Search, ShieldCheck, UserRoundPlus } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { brl, dateLabel, integer, monthLabel, type Cancellation } from "@/lib/dashboard";
import type { ImportLog } from "@/lib/data-store";
import type { AllowedViewer } from "@/lib/access";

type Props = {
  records: Cancellation[];
  branches: Record<string, string>;
  history: ImportLog[];
  viewers: AllowedViewer[] | null;
  storageAvailable: boolean;
  userEmail: string;
  signOutPath: string;
};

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

export function AdminDashboard({ records, branches, history, viewers, storageAvailable, userEmail, signOutPath }: Props) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [activeTab, setActiveTab] = useState("enviar");
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [newViewer, setNewViewer] = useState("");
  const [viewerList, setViewerList] = useState(viewers);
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
      const result = (await response.json()) as { error?: string; documents: number; inserted: number; updated: number; duplicatesRemoved: number };
      if (!response.ok) throw new Error(result.error || "Falha no envio.");
      setFeedback({ ok: true, text: `${integer.format(result.documents)} NFs processadas: ${integer.format(result.inserted)} novas e ${integer.format(result.updated)} atualizadas. ${result.duplicatesRemoved ? `${integer.format(result.duplicatesRemoved)} linha(s) duplicada(s) ignorada(s). ` : ""}O painel já foi atualizado.` });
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

  function fileChanged(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
    setFeedback(null);
  }

  async function changeAccess(email: string, action: "add" | "remove") {
    setAccessPending(true);
    setAccessFeedback(null);
    try {
      const response = await fetch("/api/access", {
        method: action === "add" ? "POST" : "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
        credentials: "same-origin",
      });
      const result = await response.json() as { error?: string; viewers?: AllowedViewer[] };
      if (!response.ok || !result.viewers) throw new Error(result.error ?? "Não foi possível alterar o acesso.");
      setViewerList(result.viewers);
      if (action === "add") setNewViewer("");
      setAccessFeedback({ ok: true, text: action === "add" ? "E-mail autorizado para consulta." : "Acesso removido." });
    } catch (error) {
      setAccessFeedback({ ok: false, text: error instanceof Error ? error.message : "Não foi possível alterar o acesso." });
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
          <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a className="admin-link" href="/"><ArrowLeft size={15} /> Painel</a><a className="admin-link" href={signOutPath} target="_top">Sair</a></div>
        </div>
      </header>
      <main className="site-container pb-16 pt-7">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ACESSO RESTRITO</p><h2 className="page-title">Gestão de cancelamentos</h2></div><span className="admin-badge"><ShieldCheck size={16} /> Somente administrador</span></div>
        {!storageAvailable && <p className="storage-warning" role="alert">A base de dados está indisponível. Não envie arquivos até a conexão ser restabelecida.</p>}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-5">
          <TabsList variant="line" className="public-tabs"><TabsTrigger value="enviar">Adicionar SFT</TabsTrigger><TabsTrigger value="base">Base Geral</TabsTrigger><TabsTrigger value="drilldown">Drilldown</TabsTrigger><TabsTrigger value="acessos">Acessos</TabsTrigger></TabsList>
          <TabsContent value="enviar" className="space-y-5">
            <section className="surface-card admin-upload-card"><div className="upload-icon"><FileUp size={28} /></div><div><p className="section-eyebrow">ATUALIZAÇÃO DIÁRIA</p><h3>Enviar nova SFT de cancelamentos</h3><p>Selecione o arquivo CSV original exportado da SFT. As linhas de itens serão consolidadas por filial, série e nota fiscal. Notas já existentes serão atualizadas sem duplicação.</p></div><div className="upload-controls"><input id="sft-file" type="file" accept=".csv,text/csv" onChange={fileChanged} disabled={!storageAvailable || uploading} /><button onClick={upload} disabled={!file || !storageAvailable || uploading} className="primary-button">{uploading ? "Importando…" : "Importar CSV"}</button></div>{feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role="status">{feedback.text}</p>}</section>
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">HISTÓRICO</p><h3>Últimos envios</h3></div></div>{history.length ? <div className="admin-table-scroll"><Table><TableHeader><TableRow><TableHead>Arquivo</TableHead><TableHead>Data</TableHead><TableHead className="text-right">Linhas</TableHead><TableHead className="text-right">NFs</TableHead><TableHead className="text-right">Novas</TableHead><TableHead className="text-right">Atualizadas</TableHead></TableRow></TableHeader><TableBody>{history.map((item) => <TableRow key={item.id}><TableCell className="font-medium">{item.filename}</TableCell><TableCell>{new Date(item.uploadedAt).toLocaleString("pt-BR")}</TableCell><TableCell className="text-right">{integer.format(item.sourceRows)}</TableCell><TableCell className="text-right">{integer.format(item.documents)}</TableCell><TableCell className="text-right">{integer.format(item.inserted)}</TableCell><TableCell className="text-right">{integer.format(item.updated)}</TableCell></TableRow>)}</TableBody></Table></div> : <p className="empty-note">Ainda não há envios feitos pelo site.</p>}</section>
            <section className="surface-card clear-card">
              <div><p className="section-eyebrow">RECOMEÇAR A BASE</p><h3>Limpar todos os cancelamentos</h3><p>Remove a base atual e o histórico de envios para receber uma SFT com todo o período. Os e-mails autorizados continuam cadastrados. Esta ação não pode ser desfeita pelo painel.</p></div>
              <AlertDialog open={clearOpen} onOpenChange={(open) => { setClearOpen(open); if (!open) setClearConfirmation(""); }}>
                <AlertDialogTrigger asChild><button type="button" className="danger-button" disabled={!storageAvailable || clearPending}>Limpar dados</button></AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader><AlertDialogTitle>Limpar a base de cancelamentos?</AlertDialogTitle><AlertDialogDescription>Todos os registros e o histórico de envios serão removidos. Os acessos autorizados serão mantidos. Depois será necessário enviar uma nova SFT para preencher o painel.</AlertDialogDescription></AlertDialogHeader>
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
              <p className="access-description">Somente pessoas que entrarem com um dos e-mails abaixo poderão ver o painel e exportar consultas. A SFT e esta área administrativa continuam exclusivas para sua conta.</p>
              <form className="access-add" onSubmit={(event) => { event.preventDefault(); void changeAccess(newViewer, "add"); }}>
                <label className="filter-label" htmlFor="viewer-email">Autorizar e-mail</label>
                <div><input id="viewer-email" type="email" required autoComplete="off" value={newViewer} onChange={(event) => setNewViewer(event.target.value)} placeholder="pessoa@empresa.com" disabled={accessPending || !viewerList} /><button className="primary-button" type="submit" disabled={accessPending || !viewerList || !newViewer.trim()}><UserRoundPlus size={16} /> Adicionar</button></div>
              </form>
              {accessFeedback && <p className={accessFeedback.ok ? "upload-success" : "upload-error"} role="status">{accessFeedback.text}</p>}
              {!viewerList && <p className="storage-warning" role="alert">Não foi possível carregar a lista de acessos. Tente atualizar a página.</p>}
            </section>
            {viewerList && <section className="surface-card"><div className="surface-heading"><h3>E-mails autorizados</h3><span className="surface-note">{integer.format(viewerList.length + 1)} conta(s)</span></div><div className="access-list"><div className="access-row"><span><strong>{userEmail}</strong><small>Administrador · acesso permanente</small></span></div>{viewerList.map((viewer) => <div className="access-row" key={viewer.email}><span><strong>{viewer.email}</strong><small>Consulta · desde {new Date(viewer.addedAt).toLocaleDateString("pt-BR")}</small></span><button type="button" className="text-button" onClick={() => void changeAccess(viewer.email, "remove")} disabled={accessPending}>Remover</button></div>)}</div></section>}
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

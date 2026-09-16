"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileUp, LockKeyhole, Search, ShieldCheck } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { brl, dateLabel, integer, monthLabel, type Cancellation } from "@/lib/dashboard";
import type { ImportLog } from "@/lib/data-store";

type Props = {
  records: Cancellation[];
  branches: Record<string, string>;
  history: ImportLog[];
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

export function AdminDashboard({ records, branches, history, storageAvailable, userEmail, signOutPath }: Props) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [activeTab, setActiveTab] = useState("enviar");
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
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
      const result = (await response.json()) as { error?: string; documents: number; inserted: number; updated: number };
      if (!response.ok) throw new Error(result.error || "Falha no envio.");
      setFeedback({ ok: true, text: `${integer.format(result.documents)} NFs processadas: ${integer.format(result.inserted)} novas e ${integer.format(result.updated)} atualizadas. O painel já foi atualizado.` });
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

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <header className="site-header">
        <div className="site-container flex min-h-[76px] flex-wrap items-center justify-between gap-4 py-3">
          <div className="flex items-center gap-3"><div className="brand-mark"><LockKeyhole size={21} /></div><div><p className="brand-eyebrow">LÍDER</p><h1 className="brand-title">Área logada</h1></div></div>
          <div className="flex flex-wrap items-center gap-3"><span className="header-date">{userEmail}</span><a className="admin-link" href="/"><ArrowLeft size={15} /> Painel público</a><a className="admin-link" href={signOutPath} target="_top">Sair</a></div>
        </div>
      </header>
      <main className="site-container pb-16 pt-7">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4"><div><p className="section-eyebrow">ACESSO RESTRITO</p><h2 className="page-title">Gestão de cancelamentos</h2></div><span className="admin-badge"><ShieldCheck size={16} /> Somente administrador</span></div>
        {!storageAvailable && <p className="storage-warning" role="alert">A base de dados está indisponível. Não envie arquivos até a conexão ser restabelecida.</p>}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-5">
          <TabsList variant="line" className="public-tabs"><TabsTrigger value="enviar">Adicionar SFT</TabsTrigger><TabsTrigger value="base">Base Geral</TabsTrigger><TabsTrigger value="drilldown">Drilldown</TabsTrigger></TabsList>
          <TabsContent value="enviar" className="space-y-5">
            <section className="surface-card admin-upload-card"><div className="upload-icon"><FileUp size={28} /></div><div><p className="section-eyebrow">ATUALIZAÇÃO DIÁRIA</p><h3>Enviar nova SFT de cancelamentos</h3><p>Selecione o arquivo CSV original exportado da SFT. As linhas de itens serão consolidadas por filial, série e nota fiscal. Notas já existentes serão atualizadas sem duplicação.</p></div><div className="upload-controls"><input id="sft-file" type="file" accept=".csv,text/csv" onChange={fileChanged} disabled={!storageAvailable || uploading} /><button onClick={upload} disabled={!file || !storageAvailable || uploading} className="primary-button">{uploading ? "Importando…" : "Importar CSV"}</button></div>{feedback && <p className={feedback.ok ? "upload-success" : "upload-error"} role="status">{feedback.text}</p>}</section>
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">HISTÓRICO</p><h3>Últimos envios</h3></div></div>{history.length ? <div className="admin-table-scroll"><Table><TableHeader><TableRow><TableHead>Arquivo</TableHead><TableHead>Data</TableHead><TableHead className="text-right">Linhas</TableHead><TableHead className="text-right">NFs</TableHead><TableHead className="text-right">Novas</TableHead><TableHead className="text-right">Atualizadas</TableHead></TableRow></TableHeader><TableBody>{history.map((item) => <TableRow key={item.id}><TableCell className="font-medium">{item.filename}</TableCell><TableCell>{new Date(item.uploadedAt).toLocaleString("pt-BR")}</TableCell><TableCell className="text-right">{integer.format(item.sourceRows)}</TableCell><TableCell className="text-right">{integer.format(item.documents)}</TableCell><TableCell className="text-right">{integer.format(item.inserted)}</TableCell><TableCell className="text-right">{integer.format(item.updated)}</TableCell></TableRow>)}</TableBody></Table></div> : <p className="empty-note">Ainda não há envios feitos pelo site. A base inicial já está carregada.</p>}</section>
          </TabsContent>
          <TabsContent value="base" className="space-y-4">
            <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">REGISTROS</p><h3>Base Geral</h3></div><span className="surface-note">{integer.format(filtered.length)} de {integer.format(records.length)} NFs</span></div><div className="admin-filters"><label className="search-box"><Search size={16} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Buscar NF, cliente ou filial" /></label><select aria-label="Filial" value={branch} onChange={(event) => { setBranch(event.target.value); setPage(0); }}><option value="all">Todas as filiais</option>{Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}</select><select aria-label="Mês" value={month} onChange={(event) => { setMonth(event.target.value); setPage(0); }}><option value="all">Todos os meses</option>{months.map((item) => <option key={item} value={item}>{monthLabel(item)}</option>)}</select></div><div className="admin-table-scroll"><Table><TableHeader><TableRow><TableHead>Filial</TableHead><TableHead>NF / Série</TableHead><TableHead>Cancelamento</TableHead><TableHead>Cliente</TableHead><TableHead className="text-right">Itens</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Detalhe</TableHead></TableRow></TableHeader><TableBody>{visible.map((item) => <TableRow key={item.chave}><TableCell>{item.nomeFilial}</TableCell><TableCell className="font-semibold">{item.documento} / {item.serie}</TableCell><TableCell>{dateLabel(item.dataCancelamento)}</TableCell><TableCell>{item.cliente}</TableCell><TableCell className="text-right">{integer.format(item.qtdItens)}</TableCell><TableCell className="text-right">{brl.format(item.valorCancelado)}</TableCell><TableCell><button className="text-button" onClick={() => setSelected(selected === item.chave ? null : item.chave)}>{selected === item.chave ? "Fechar" : "Ver"}</button></TableCell></TableRow>)}</TableBody></Table></div>{!visible.length && <p className="empty-note">Nenhuma NF encontrada para estes filtros.</p>}<div className="pagination"><span>Página {page + 1} de {Math.max(1, Math.ceil(filtered.length / 50))}</span><div><button disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button><button disabled={(page + 1) * 50 >= filtered.length} onClick={() => setPage(page + 1)}>Próxima</button></div></div></section>
            {selectedItem && <section className="surface-card"><div className="surface-heading"><h3>Detalhe da NF {selectedItem.documento}</h3><button className="text-button" onClick={() => setSelected(null)}>Fechar</button></div><Detail item={selectedItem} /></section>}
          </TabsContent>
          <TabsContent value="drilldown" className="space-y-4"><section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">CONSULTA DETALHADA</p><h3>Drilldown por nota fiscal</h3></div></div><label className="search-box drill-search"><Search size={17} /><input value={drillSearch} onChange={(event) => setDrillSearch(event.target.value)} placeholder="Digite a NF, chave, cliente ou filial" /></label><div className="drill-list">{drillMatches.map((item) => <button key={item.chave} className={drillKey === item.chave ? "drill-row is-active" : "drill-row"} onClick={() => setDrillKey(item.chave)}><span><strong>NF {item.documento}</strong><small>{item.nomeFilial} · {dateLabel(item.dataCancelamento)} · Cliente {item.cliente}</small></span><strong>{brl.format(item.valorCancelado)}</strong></button>)}</div></section>{drillItem && <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">NOTA FISCAL</p><h3>{drillItem.documento} · Série {drillItem.serie}</h3></div></div><Detail item={drillItem} /></section>}</TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

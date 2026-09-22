"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FilterX, Search, ShieldCheck, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { brl, dateLabel, integer } from "@/lib/dashboard";
import type { FiscalLinePage } from "@/lib/data-store";
import type { FiscalLine } from "@/lib/parse-unified-sft";

type Props = {
  month: string;
  branches: Record<string, string>;
  branchCodes: string[];
  cfops: string[];
  isOwner: boolean;
};

const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
function money(cents: number): string { return brl.format(cents / 100); }

export function FiscalLinesPanel({ month, branches, branchCodes, cfops, isOwner }: Props) {
  const router = useRouter();
  const [filial, setFilial] = useState("all");
  const [direction, setDirection] = useState("all");
  const [cfop, setCfop] = useState("all");
  const [searchDraft, setSearchDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<FiscalLinePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FiscalLine | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ month, page: String(page) });
    if (filial !== "all") params.set("filial", filial);
    if (direction !== "all") params.set("direction", direction);
    if (cfop !== "all") params.set("cfop", cfop);
    if (query) params.set("q", query);
    setLoading(true); setError("");
    void fetch(`/api/fiscal/lines?${params}`, { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as FiscalLinePage & { error?: string };
        if (!response.ok) throw new Error(data.error ?? "Não foi possível carregar as linhas.");
        setResult(data);
        if (data.page !== page) setPage(data.page);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as linhas."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [month, filial, direction, cfop, query, page, revision]);

  function clearFilters() {
    setFilial("all"); setDirection("all"); setCfop("all"); setSearchDraft(""); setQuery(""); setPage(0); setMessage("");
  }

  async function deleteLine() {
    if (!deleteTarget) return;
    setDeleting(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/fiscal/lines", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: deleteTarget.id }),
        credentials: "same-origin",
      });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível excluir a linha.");
      setMessage(`Linha ${deleteTarget.item || "sem item"} da NF ${deleteTarget.documento} excluída. Os totais da apuração foram recalculados.`);
      setDeleteTarget(null);
      setRevision((value) => value + 1);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível excluir a linha.");
    } finally { setDeleting(false); }
  }

  return <section className="surface-card">
    <div className="surface-heading"><div><p className="section-eyebrow">DETALHAMENTO GERAL</p><h3>Todas as linhas da apuração</h3><p className="surface-note mt-1">Pesquisa e filtros disponíveis para usuários autorizados. A exclusão é exclusiva do administrador.</p></div><span className="admin-badge"><ShieldCheck size={15} /> {isOwner ? "Administrador" : "Consulta autorizada"}</span></div>
    <form className="mt-4 grid gap-3 lg:grid-cols-[minmax(260px,1fr)_180px_160px_140px_auto]" onSubmit={(event) => { event.preventDefault(); setQuery(searchDraft.trim()); setPage(0); setMessage(""); }}>
      <label className="search-box"><Search size={16} /><input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} maxLength={100} placeholder="Buscar NF, cliente, item, produto ou chave NF-e" aria-label="Buscar linhas fiscais" /></label>
      <select className="clear-input" aria-label="Filtrar filial" value={filial} onChange={(event) => { setFilial(event.target.value); setPage(0); }}><option value="all">Todas as filiais</option>{branchCodes.map((code) => <option key={code} value={code}>{code} · {branches[code]}</option>)}</select>
      <select className="clear-input" aria-label="Filtrar entradas ou saídas" value={direction} onChange={(event) => { setDirection(event.target.value); setPage(0); }}><option value="all">Entradas e saídas</option><option value="Entradas">Entradas</option><option value="Saídas">Saídas</option></select>
      <select className="clear-input" aria-label="Filtrar CFOP" value={cfop} onChange={(event) => { setCfop(event.target.value); setPage(0); }}><option value="all">Todos os CFOPs</option>{cfops.map((code) => <option key={code} value={code}>{code}</option>)}</select>
      <div className="flex gap-2"><button type="submit" className="primary-button"><Search size={16} /> Buscar</button><button type="button" className="text-button" onClick={clearFilters} title="Limpar filtros"><FilterX size={18} /></button></div>
    </form>
    {message && <p className="upload-success mt-4" role="status">{message}</p>}
    {error && <p className="upload-error mt-4" role="alert">{error}</p>}
    {loading && <p className="empty-note">Carregando linhas…</p>}
    {!loading && result && !result.available && <p className="storage-warning mt-4" role="status">O mês já possui totais, mas foi importado antes da criação deste detalhamento. Reenvie a SFT completa desse mês em Administração para disponibilizar todas as linhas. Os saldos anteriores serão preservados.</p>}
    {!loading && result?.available && <>
      <div className="my-4 flex flex-wrap items-center justify-between gap-3"><span className="surface-note">{integer.format(result.total)} linha(s) encontrada(s)</span><span className="surface-note">Página {result.page + 1} de {result.pages}</span></div>
      <div className="admin-table-scroll"><table className="w-full min-w-[1900px] text-sm"><thead><tr className="border-b bg-[#dcecf9] text-left text-[#15253e] dark:bg-[#294563] dark:text-white">{["Filial", "Entrada", "Emissão", "NF / Série", "Cliente", "Tipo", "CFOP", "Item", "Produto", "Quantidade", "Vlr Contábil", "Base ICMS", "Valor ICMS", "DIFAL", "Valor IPI", ...(isOwner ? ["Ação"] : [])].map((label, index) => <th key={label} className={`p-3 ${index >= 9 && index <= 14 ? "text-right" : ""}`}>{label}</th>)}</tr></thead><tbody>{result.rows.map((line) => <tr key={line.id} className="border-b align-top"><td className="p-3 whitespace-nowrap">{line.filial} · {branches[line.filial]}</td><td className="p-3 whitespace-nowrap">{dateLabel(line.dataEntrada)}</td><td className="p-3 whitespace-nowrap">{dateLabel(line.dataEmissao)}</td><td className="p-3 whitespace-nowrap font-semibold">{line.documento} / {line.serie || "—"}</td><td className="p-3">{line.cliente || "—"}</td><td className="p-3">{line.direction}</td><td className="p-3 font-semibold">{line.cfop}</td><td className="p-3">{line.item || "—"}</td><td className="p-3">{line.produto || "—"}</td><td className="p-3 text-right tabular-nums">{quantity.format(line.quantidade)}</td><td className="p-3 text-right whitespace-nowrap tabular-nums">{money(line.accounting)}</td><td className="p-3 text-right whitespace-nowrap tabular-nums">{money(line.icmsBase)}</td><td className="p-3 text-right whitespace-nowrap tabular-nums">{money(line.icms)}</td><td className="p-3 text-right whitespace-nowrap tabular-nums">{money(line.icmsComplement)}</td><td className="p-3 text-right whitespace-nowrap tabular-nums">{money(line.ipi)}</td>{isOwner && <td className="p-3"><button type="button" className="text-button text-red-600 dark:text-red-300" onClick={() => setDeleteTarget(line)}><Trash2 size={16} /> Excluir</button></td>}</tr>)}</tbody></table></div>
      {!result.rows.length && <p className="empty-note">Nenhuma linha encontrada para estes filtros.</p>}
      <div className="pagination"><span>{integer.format(result.total)} resultado(s)</span><div><button type="button" disabled={result.page <= 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Anterior</button><button type="button" disabled={result.page + 1 >= result.pages} onClick={() => setPage((value) => value + 1)}>Próxima</button></div></div>
    </>}
    {isOwner && <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir esta linha da apuração?</AlertDialogTitle><AlertDialogDescription>{deleteTarget ? `NF ${deleteTarget.documento}, item ${deleteTarget.item || "sem número"}, filial ${deleteTarget.filial}, valor ${money(deleteTarget.accounting)}. A linha será removida e todos os totais relacionados serão recalculados. Esta ação não pode ser desfeita pelo painel.` : ""}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={deleting} onClick={() => void deleteLine()}>{deleting ? "Excluindo…" : "Excluir e recalcular"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>}
  </section>;
}

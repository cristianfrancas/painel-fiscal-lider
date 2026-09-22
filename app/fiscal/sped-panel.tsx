"use client";

import { useState, type ChangeEvent } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, FileText, Upload } from "lucide-react";
import { brl, monthLabel } from "@/lib/dashboard";
import type { SpedResult } from "@/lib/data-store";

export type FiscalComparisonRow = {
  code: string;
  name: string;
  result: number | null;
};

const branchStates: Record<string, string> = {
  "0101": "PR", "0102": "RS", "0103": "SC", "0104": "PR", "0105": "SC",
  "0107": "PR", "0108": "PR", "0110": "SP", "0111": "SC",
};

const paymentPortals: Record<string, { label: string; url: string }> = {
  PR: { label: "GR-PR", url: "https://arrecadacao.fazenda.pr.gov.br/" },
  RS: { label: "GA ICMS", url: "https://www.sefaz.rs.gov.br/cobranca/arrecadacao/guiaicms" },
  SC: { label: "DARE-SC", url: "https://sat.sef.sc.gov.br/tax.net/Sat.Arrecadacao.Web/DARE_online/EmissaoDareOnline.aspx" },
  SP: { label: "DARE-SP", url: "https://www4.fazenda.sp.gov.br/DareICMS/" },
};

function signedSped(result: SpedResult): number { return result.credit - result.payable; }
function resultLabel(value: number): string { return value >= 0 ? "Saldo credor" : "A recolher"; }
function money(value: number): string { return brl.format(Math.abs(value) / 100); }

export function SpedPanel({ month, rows, results, isOwner, onImported }: {
  month: string;
  rows: FiscalComparisonRow[];
  results: SpedResult[];
  isOwner: boolean;
  onImported: (result: SpedResult) => void;
}) {
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});

  function chooseFile(code: string, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (file && file.size > 30 * 1024 * 1024) {
      event.target.value = "";
      setFiles((items) => ({ ...items, [code]: null }));
      setFeedback((items) => ({ ...items, [code]: { ok: false, text: "O arquivo excede 30 MB." } }));
      return;
    }
    setFiles((items) => ({ ...items, [code]: file }));
    setFeedback((items) => { const copy = { ...items }; delete copy[code]; return copy; });
  }

  async function upload(code: string) {
    const file = files[code];
    if (!file) return;
    setUploading(code);
    setFeedback((items) => { const copy = { ...items }; delete copy[code]; return copy; });
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("month", month);
      form.set("filial", code);
      const response = await fetch("/api/fiscal/sped", { method: "POST", body: form, credentials: "same-origin" });
      const data = await response.json() as { ok?: boolean; result?: SpedResult; error?: string };
      if (!response.ok || !data.ok || !data.result) throw new Error(data.error ?? "Não foi possível processar o SPED.");
      onImported(data.result);
      setFiles((items) => ({ ...items, [code]: null }));
      const input = document.getElementById(`sped-${code}`) as HTMLInputElement | null;
      if (input) input.value = "";
      setFeedback((items) => ({ ...items, [code]: { ok: true, text: "SPED processado e comparado." } }));
    } catch (error) {
      setFeedback((items) => ({ ...items, [code]: { ok: false, text: error instanceof Error ? error.message : "Não foi possível processar o SPED." } }));
    } finally { setUploading(null); }
  }

  return <section className="surface-card">
    <div className="surface-heading"><div><p className="section-eyebrow">CONFERÊNCIA SPED</p><h3>Arquivos por filial · {monthLabel(month)}</h3><p className="surface-note mt-1">O site lê os campos de ICMS a recolher e saldo credor do registro E110. Aceita arquivos SPED com ou sem extensão .txt.</p></div><span className="admin-badge"><FileText size={15} /> {isOwner ? "Envio pelo administrador" : "Somente consulta"}</span></div>
    <div className="admin-table-scroll mt-4"><table className="w-full min-w-[1180px] text-sm"><thead><tr className="border-b bg-[#dcecf9] text-left text-[#15253e] dark:bg-[#294563] dark:text-white"><th className="p-3">Filial</th><th className="p-3">UF</th><th className="p-3 text-right">Apuração</th><th className="p-3 text-right">SPED</th><th className="p-3">Arquivo</th><th className="p-3">Conferência</th>{isOwner && <th className="p-3">Adicionar TXT</th>}</tr></thead><tbody>{rows.map((row) => {
      const sped = results.find((item) => item.month === month && item.filial === row.code);
      const spedValue = sped ? signedSped(sped) : null;
      const matches = row.result !== null && spedValue !== null && row.result === spedValue;
      const difference = row.result !== null && spedValue !== null ? row.result - spedValue : null;
      const state = branchStates[row.code] ?? "";
      const portal = paymentPortals[state];
      return <tr key={row.code} className="border-b align-top"><td className="p-3 font-semibold">{row.code} · {row.name}</td><td className="p-3">{state || "—"}</td><td className="p-3 text-right">{row.result === null ? "Pendente" : <><strong>{money(row.result)}</strong><small className="block">{resultLabel(row.result)}</small></>}</td><td className="p-3 text-right">{spedValue === null ? "—" : <><strong>{money(spedValue)}</strong><small className="block">{resultLabel(spedValue)}</small></>}</td><td className="p-3">{sped ? <><span className="block max-w-56 truncate" title={sped.filename}>{sped.filename}</span><small className="block">CNPJ {sped.cnpj} · {new Date(sped.importedAt).toLocaleString("pt-BR")}</small></> : "Não enviado"}</td><td className="p-3">{matches && portal ? <a className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-700" href={portal.url} target="_blank" rel="noreferrer"><CheckCircle2 size={16} /> Gerar guia {portal.label}<ExternalLink size={14} /></a> : difference !== null ? <span className="inline-flex items-center gap-2 font-semibold text-red-600 dark:text-red-300"><AlertTriangle size={16} /> Divergente · diferença {money(difference)}</span> : <span className="surface-note">{row.result === null ? "Informe o saldo anterior" : "Aguardando SPED"}</span>}</td>{isOwner && <td className="p-3"><div className="flex min-w-72 items-center gap-2"><input id={`sped-${row.code}`} type="file" onChange={(event) => chooseFile(row.code, event)} disabled={uploading !== null} /><button type="button" className="primary-button whitespace-nowrap" onClick={() => void upload(row.code)} disabled={!files[row.code] || uploading !== null}><Upload size={15} /> {uploading === row.code ? "Enviando…" : "Enviar"}</button></div>{feedback[row.code] && <p className={`${feedback[row.code].ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-600 dark:text-red-300"} mt-2 text-sm`} role="status">{feedback[row.code].text}</p>}</td>}</tr>;
    })}</tbody></table></div>
  </section>;
}

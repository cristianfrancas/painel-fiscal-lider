import { env } from "cloudflare:workers";
import type { FiscalActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { RH_SUPPLIER_SEED } from "@/lib/xml-rh-suppliers-seed";
import { XML_FLOW_START } from "@/lib/xml-flow-period";

const PREFIX = "xml_rh_supplier:";
export const normalizeCnpj = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

export async function protectedSuppliers(): Promise<Set<string>> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const result = await env.DB.prepare("SELECT key, value FROM site_state WHERE substr(key, 1, 16) = ?").bind(PREFIX).all<{ key: string; value: string }>();
  const cnpjs = new Set<string>(RH_SUPPLIER_SEED);
  for (const row of result.results) {
    const cnpj = row.key.slice(PREFIX.length);
    if (!/^\d{14}$/.test(cnpj)) continue;
    if (row.value === "1") cnpjs.add(cnpj);
    else if (row.value === "0") cnpjs.delete(cnpj);
  }
  return cnpjs;
}

export function canSeeFlowInvoice(actor: FiscalActor, invoice: { branch: string; supplierCnpj: string | null; accessKey: string }, restricted: Set<string>): boolean {
  if (actor.owner || actor.portalAccess.xmlFlowRole === "rh" || actor.portalAccess.xmlFlowRole === "fiscal") return true;
  if (!branchAllowed(actor.portalAccess, invoice.branch)) return false;
  const cnpj = normalizeCnpj(invoice.supplierCnpj) || (invoice.accessKey.length === 44 ? invoice.accessKey.slice(6, 20) : "");
  // Uma NFS-e sem emitente identificado não pode ser mostrada na fila comum.
  return cnpj.length === 14 && !restricted.has(cnpj);
}

export async function canAccessFlowDocument(actor: FiscalActor, id: string): Promise<boolean> {
  if (!env.DB || !/^01\d{2}:(?:\d{44}|[A-Z0-9]{50})$/i.test(id)) return false;
  const nfse = id.split(":")[1].length === 50;
  const invoice = await env.DB.prepare(`SELECT branch, supplier_cnpj AS supplierCnpj, access_key AS accessKey FROM ${nfse ? "received_nfse_documents" : "received_xml_invoices"} WHERE id = ? AND canceled = 0 AND issue_date >= ?`)
    .bind(id, XML_FLOW_START).first<{ branch: string; supplierCnpj: string | null; accessKey: string }>();
  return !!invoice && canSeeFlowInvoice(actor, invoice, await protectedSuppliers());
}

export async function setProtectedSupplier(cnpj: string, active: boolean): Promise<void> {
  if (!env.DB || !/^\d{14}$/.test(cnpj)) throw new Error("CNPJ inválido.");
  await env.DB.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(`${PREFIX}${cnpj}`, active ? "1" : "0").run();
}

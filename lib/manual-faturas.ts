import { env } from "cloudflare:workers";
import type { FiscalActor } from "@/lib/fiscal-access";
import { canSeeFlowInvoice, protectedSuppliers } from "@/lib/xml-flow-privacy";

export type ManualFatura = {
  id: string;
  branch: string;
  supplierCnpj: string;
  supplierName: string;
  invoiceNumber: string;
  normalizedNumber: string;
  issueDate: string;
  dueDate: string;
  amountCents: number;
  observation: string;
  attachmentKey: string;
  attachmentName: string;
  attachmentType: string;
  attachmentSize: number;
  createdAt: string;
  createdBy: string;
  purchase: string | null;
  bookkeeping: string | null;
  refusal: string | null;
};

export const validFaturaId = (value: string) => /^fat_[0-9a-f]{32}$/.test(value);

export function normalizeFaturaNumber(value: string): { display: string; normalized: string } | null {
  const display = value.trim().toUpperCase();
  if (!/^[A-Z0-9._/-]{1,20}$/.test(display)) return null;
  const normalized = /^\d+$/.test(display) ? display.replace(/^0+(?=\d)/, "") : display;
  return { display, normalized };
}

export function validIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const actual = new Date(Date.UTC(year, month - 1, day));
  return actual.getUTCFullYear() === year && actual.getUTCMonth() + 1 === month && actual.getUTCDate() === day;
}

export async function readManualFatura(id: string, actor: FiscalActor): Promise<ManualFatura | null> {
  if (!env.DB || !validFaturaId(id)) return null;
  const row = await env.DB.prepare(`SELECT f.id, f.branch, f.supplier_cnpj AS supplierCnpj,
    f.supplier_name AS supplierName, f.invoice_number AS invoiceNumber,
    f.normalized_number AS normalizedNumber, f.issue_date AS issueDate,
    f.due_date AS dueDate, f.amount_cents AS amountCents, f.observation,
    f.attachment_key AS attachmentKey, f.attachment_name AS attachmentName,
    f.attachment_type AS attachmentType, f.attachment_size AS attachmentSize,
    f.created_at AS createdAt, f.created_by AS createdBy,
    p.value AS purchase, b.value AS bookkeeping, r.value AS refusal
    FROM manual_faturas AS f
    LEFT JOIN site_state AS p ON p.key = 'xml_purchase:' || f.id
    LEFT JOIN site_state AS b ON b.key = 'fatura_sf1:' || f.id
    LEFT JOIN site_state AS r ON r.key = 'xml_purchase_refusal:' || f.id
    WHERE f.id = ?`).bind(id).first<ManualFatura>();
  if (!row) return null;
  const allowed = canSeeFlowInvoice(actor, { branch: row.branch, supplierCnpj: row.supplierCnpj, accessKey: "" }, await protectedSuppliers());
  return allowed ? row : null;
}

export function manualFaturaRecord(row: ManualFatura) {
  const status = row.bookkeeping ? (JSON.parse(row.bookkeeping) as { status?: string }).status : null;
  return {
    id: row.id, kind: "fatura" as const, branch: row.branch, accessKey: "",
    supplierName: row.supplierName, supplierCnpj: row.supplierCnpj,
    invoiceNumber: row.invoiceNumber, issueDate: row.issueDate, dueDate: row.dueDate,
    amountCents: row.amountCents, hasFullXml: 0, purchase: row.purchase,
    bookkeeping: row.bookkeeping, refusal: row.refusal, nonRealized: null,
    observation: row.observation, fileName: row.attachmentName,
    createdBy: row.createdBy,
    stage: status === "booked" ? "completed" : row.purchase ? "fiscal" : "awaiting",
  };
}

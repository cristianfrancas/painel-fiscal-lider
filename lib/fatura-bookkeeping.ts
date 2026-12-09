import { env } from "cloudflare:workers";
import { fiscalBookBranches } from "@/lib/fiscal-book-api";
import { findSf1FaturaByNumber, type Sf1Header } from "@/lib/invoice-api";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";

type FaturaToCheck = { id: string; invoiceNumber: string; supplierCnpj: string; amountCents: number };
type FaturaStatus = "booked" | "unbooked" | "review";
type CheckResult = { id: string; status: FaturaStatus; detail: string; entryDate: string | null };

export function compareFatura(row: FaturaToCheck, sf1: Sf1Header[]): CheckResult {
  const sameSupplier = sf1.filter((note) => note.supplierTaxId?.replace(/\D/g, "") === row.supplierCnpj &&
    (note as Sf1Header & { partnerType?: string }).partnerType !== "CUSTOMER");
  if (!sameSupplier.length) return { id: row.id, status: "unbooked",
    detail: "Fatura não localizada para este fornecedor na SF1 da filial.", entryDate: null };
  const sameAmount = sameSupplier.filter((note) => Math.round(note.totalValue * 100) === row.amountCents);
  if (!sameAmount.length) return { id: row.id, status: "review",
    detail: "Número e fornecedor localizados, mas o valor difere da fatura anexada.", entryDate: null };
  const classified = sameAmount.filter((note) => note.classified && note.itemCount > 0);
  if (!classified.length) return { id: row.id, status: "review",
    detail: "Documento encontrado na SF1, mas ainda não está classificado para escrituração.", entryDate: null };
  if (classified.length !== 1 || sameAmount.length !== 1) return { id: row.id, status: "review",
    detail: "Há mais de um lançamento com número, fornecedor e valor iguais. Confira a SF1.", entryDate: null };
  return { id: row.id, status: "booked", detail: "Fatura conferida na SF1 pelo número, filial, CNPJ e valor.",
    entryDate: classified[0].entryDate || null };
}

/** Executada por filial na mesma agenda horária de conferência de XMLs. */
export async function refreshFaturaBookkeeping(branch: string): Promise<{
  checked: number; booked: number; unbooked: number; review: number; errors: number;
}> {
  const db = env.DB;
  if (!db || !fiscalBookBranches.some((code) => code === branch)) throw new Error("Banco ou filial indisponível para conferência de faturas.");
  const rows = await db.prepare(`SELECT f.id, f.invoice_number AS invoiceNumber,
    f.supplier_cnpj AS supplierCnpj, f.amount_cents AS amountCents
    FROM manual_faturas AS f LEFT JOIN site_state AS b ON b.key = 'fatura_sf1:' || f.id
    WHERE f.branch = ? ORDER BY COALESCE(json_extract(b.value, '$.checkedAt'), '') ASC, f.created_at ASC LIMIT 25`)
    .bind(branch).all<FaturaToCheck>();
  const result = { checked: 0, booked: 0, unbooked: 0, review: 0, errors: 0 };
  if (!rows.results.length) return result;
  const credentials = await getStoredSftCredentials();
  const base = env.SFT_API_BASE_URL?.trim();
  if (!credentials || !base) throw new Error("Acesso guardado à SF1 indisponível para conferência de faturas.");
  for (let start = 0; start < rows.results.length; start += 3) {
    const batch = await Promise.allSettled(rows.results.slice(start, start + 3).map(async (row) => {
      const sf1 = await findSf1FaturaByNumber(base, branch, row.invoiceNumber, credentials);
      const checked = compareFatura(row, sf1);
      const value = JSON.stringify({ status: checked.status, detail: checked.detail,
        entryDate: checked.entryDate, checkedAt: new Date().toISOString() });
      await db.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(`fatura_sf1:${row.id}`, value).run();
      return checked.status;
    }));
    for (const item of batch) {
      if (item.status === "fulfilled") { result.checked++; result[item.value]++; }
      else { result.errors++; console.error(`Conferência de fatura na SF1, filial ${branch}:`, item.reason); }
    }
  }
  return result;
}

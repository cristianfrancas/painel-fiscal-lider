import { normalizeNumber, validNfeKey } from "@/lib/nfe-keys";
import type { Sf1Header } from "@/lib/invoice-api";

export type ReceivedXmlNote = {
  id: string; branch: string; accessKey: string; supplierName: string | null;
  supplierCnpj: string | null; invoiceNumber: string | null; issueDate: string | null;
  amountCents: number | null; canceled: number; hasFullXml: number;
};
export type ComparisonStatus = "conferida" | "pre_nota" | "sem_itens" | "valor_divergente" |
  "fornecedor_divergente" | "sf1_duplicada" | "chave_pendente" | "nao_localizada" | "cancelada";
export type ComparisonRow = {
  invoice: ReceivedXmlNote; status: ComparisonStatus; sf1: Sf1Header | null;
  detail: string;
};

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");
const seriesFromKey = (key: string) => normalizeNumber(key.slice(22, 25));
const invoiceFromKey = (key: string) => normalizeNumber(key.slice(25, 34));
const issuerFromKey = (key: string) => key.slice(6, 20);

export function compareXmlWithSf1(received: ReceivedXmlNote[], sf1: Sf1Header[]): {
  rows: ComparisonRow[]; sf1WithoutXml: Sf1Header[];
} {
  const active = sf1.filter((row) => !row.deleted);
  const byKey = new Map<string, Sf1Header[]>();
  for (const row of active) {
    const key = row.accessKey.trim();
    if (!validNfeKey(key)) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }
  const xmlKeys = new Set(received.map((row) => row.accessKey));
  const rows = received.map((invoice): ComparisonRow => {
    const exact = byKey.get(invoice.accessKey) ?? [];
    const matched = exact[0] ?? null;
    if (invoice.canceled) return { invoice, status: "cancelada", sf1: matched, detail: matched ? "NF-e cancelada; há registro na SF1 para revisão." : "NF-e cancelada; fora das pendências de entrada." };
    if (exact.length > 1) return { invoice, status: "sf1_duplicada", sf1: matched, detail: `${exact.length} registros ativos na SF1 com a mesma chave.` };
    if (matched) {
      const issuer = issuerFromKey(invoice.accessKey);
      if (digits(matched.supplierTaxId) && digits(matched.supplierTaxId) !== issuer) {
        return { invoice, status: "fornecedor_divergente", sf1: matched, detail: "A chave coincide, mas o CNPJ do fornecedor na SF1 difere do emitente da NF-e." };
      }
      if (invoice.amountCents !== null && Math.abs(Math.round(matched.totalValue * 100) - invoice.amountCents) > 1) {
        return { invoice, status: "valor_divergente", sf1: matched, detail: "A chave coincide, mas o total da SF1 difere do valor da NF-e." };
      }
      if (matched.itemCount === 0) return { invoice, status: "sem_itens", sf1: matched, detail: "Nota encontrada na SF1 sem itens de entrada." };
      if (!matched.classified || matched.preInvoiceItems > 0) return { invoice, status: "pre_nota", sf1: matched, detail: "Nota encontrada na SF1, ainda com item de pré-nota." };
      return { invoice, status: "conferida", sf1: matched, detail: "Chave, filial e valor coincidem; itens classificados na SF1." };
    }
    const number = normalizeNumber(invoice.invoiceNumber ?? "") || invoiceFromKey(invoice.accessKey);
    const series = seriesFromKey(invoice.accessKey);
    const issuer = issuerFromKey(invoice.accessKey);
    const candidate = active.find((row) => normalizeNumber(row.invoice) === number &&
      normalizeNumber(row.series) === series && digits(row.supplierTaxId) === issuer) ?? null;
    if (candidate) return { invoice, status: "chave_pendente", sf1: candidate, detail: "NF, série e fornecedor coincidem, mas a chave da SF1 está ausente ou é diferente. Confira antes de concluir." };
    return { invoice, status: "nao_localizada", sf1: null, detail: "Não localizada na SF1 ativa da filial no período de emissão selecionado." };
  });
  const sf1WithoutXml = active.filter((row) => validNfeKey(row.accessKey.trim()) && !xmlKeys.has(row.accessKey.trim()));
  return { rows, sf1WithoutXml };
}

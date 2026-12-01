import { normalizeNumber } from "./nfe-keys.ts";
import type { Sf1Header } from "./invoice-api.ts";

export type ReceivedNfseNote = { id: string; invoiceNumber: string | null; supplierCnpj: string | null;
  issueDate: string | null; grossAmountCents: number | null; netAmountCents: number | null; canceled: number };
export type NfseComparison = { note: ReceivedNfseNote; status: "booked" | "unbooked" | "review";
  detail: string; sf1: Sf1Header | null };

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");
export const normalizeSf1Date = (value: string | null | undefined): string | null => {
  const raw = (value ?? "").trim();
  if (/^20\d{2}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  if (/^20\d{6}$/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  if (/^20\d{2}\/\d{2}\/\d{2}$/.test(raw)) return raw.replaceAll("/", "-");
  if (/^\d{2}\/\d{2}\/20\d{2}$/.test(raw)) return `${raw.slice(6)}-${raw.slice(3, 5)}-${raw.slice(0, 2)}`;
  return null;
};

export function compareNfseWithSf1(notes: ReceivedNfseNote[], headers: Sf1Header[]): NfseComparison[] {
  const active = headers.filter((row) => !row.deleted);
  return notes.filter((note) => !note.canceled).map((note) => {
    const number = normalizeNumber(note.invoiceNumber ?? "");
    const supplier = digits(note.supplierCnpj);
    if (!number || supplier.length !== 14 || !note.issueDate) return {
      note, status: "review" as const, sf1: null, detail: "A NFS-e não traz todos os dados necessários para conferir número, prestador e data.",
    };
    const sameNumberAndSupplier = active.filter((row) => normalizeNumber(row.invoice) === number && digits(row.supplierTaxId) === supplier);
    const sameDate = sameNumberAndSupplier.filter((row) => normalizeSf1Date(row.issueDate) === note.issueDate);
    const missingSupplier = active.find((row) => normalizeNumber(row.invoice) === number &&
      normalizeSf1Date(row.issueDate) === note.issueDate && !digits(row.supplierTaxId));
    if (!sameDate.length && sameNumberAndSupplier.length) return {
      note, status: "review" as const, sf1: sameNumberAndSupplier[0], detail: "Número e CNPJ coincidem, mas a emissão na SF1 é diferente.",
    };
    if (!sameDate.length && missingSupplier) return {
      note, status: "review" as const, sf1: missingSupplier, detail: "Número e emissão coincidem, mas a SF1 não informa o CNPJ do prestador.",
    };
    if (!sameDate.length) return {
      note, status: "unbooked" as const, sf1: null, detail: "NFS-e não localizada na SF1 ativa da filial no período de emissão.",
    };
    if (sameDate.length > 1) return {
      note, status: "review" as const, sf1: sameDate[0], detail: "Há mais de uma entrada ativa com o mesmo número, prestador e emissão.",
    };
    const sf1 = sameDate[0];
    const values = [note.grossAmountCents, note.netAmountCents].filter((value): value is number => value !== null);
    if (!values.length) return {
      note, status: "review" as const, sf1, detail: "Número, prestador e emissão coincidem, mas o XML não informa valores verificáveis.",
    };
    const sf1Cents = Math.round(sf1.totalValue * 100);
    const matchingAmount = values.find((value) => Math.abs(sf1Cents - value) <= 1);
    if (matchingAmount === undefined) return {
      note, status: "review" as const, sf1, detail: "Número, prestador e emissão coincidem, mas o valor da SF1 difere dos valores bruto e líquido da NFS-e.",
    };
    if (sf1.itemCount === 0 || !sf1.classified || sf1.preInvoiceItems > 0) return {
      note, status: "review" as const, sf1, detail: "Entrada localizada na SF1, mas sem itens classificados ou ainda como pré-nota.",
    };
    const valueType = note.grossAmountCents !== null && Math.abs(sf1Cents - note.grossAmountCents) <= 1 ? "bruto" : "líquido";
    return { note, status: "booked" as const, sf1,
      detail: `Filial, número, CNPJ, emissão e valor ${valueType} coincidem; itens classificados na SF1.` };
  });
}

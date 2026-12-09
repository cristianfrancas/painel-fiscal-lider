import { fetchPurchaseOrders, supplierMatches, type PurchaseOrder } from "@/lib/xml-purchase-orders";
import { balanceCents } from "@/lib/xml-purchase-link";

export function parseFaturaOrderNumbers(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10 ||
    value.some((number) => typeof number !== "string" || !/^\d{1,12}$/.test(number)) ||
    new Set(value.map((number) => String(Number(number)))).size !== value.length) return null;
  return value as string[];
}

export async function validatedFaturaOrders(branch: string, cnpj: string, amountCents: number, numbers: string[]): Promise<PurchaseOrder[]> {
  const orders = await fetchPurchaseOrders(branch, numbers);
  const mismatch = orders.find((order) => !supplierMatches(cnpj, order.supplierCnpj));
  if (mismatch) throw new Error(`O fornecedor do pedido ${mismatch.number} não corresponde à fatura.`);
  const invalid = orders.find((order) => !["OPEN", "PARTIAL"].includes(order.status) || !["L", "B"].includes(order.approvalStatus));
  if (invalid) throw new Error(`Pedido ${invalid.number} não está disponível para vínculo (situação ou aprovação).`);
  const balance = balanceCents(orders);
  if (balance == null) throw new Error("Não foi possível confirmar o saldo dos pedidos no Protheus.");
  if (balance < amountCents) {
    const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
    throw new Error(`Saldo insuficiente: ${money(balance)} nos pedidos para uma fatura de ${money(amountCents)}. Faltam ${money(amountCents - balance)}.`);
  }
  return orders;
}

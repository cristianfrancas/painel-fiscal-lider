import type { PurchaseOrder } from "./xml-purchase-orders";

export type XmlPurchaseLink = {
  number: string;
  supplierName: string;
  supplierCnpj: string;
  approvalStatus: string;
  status: string;
  total: number | null;
  openValue?: number | null;
  orders?: PurchaseOrder[];
  linkedBy: string;
  linkedAt: string;
  checkedAt: string;
  lastCheckError?: string;
  observation?: string;
};

export function linkedOrders(link: XmlPurchaseLink | null): PurchaseOrder[] {
  if (!link) return [];
  if (Array.isArray(link.orders) && link.orders.length) return link.orders;
  return [{ number: link.number, supplierName: link.supplierName, supplierCnpj: link.supplierCnpj,
    approvalStatus: link.approvalStatus as PurchaseOrder["approvalStatus"], status: link.status,
    total: link.total, openValue: link.openValue ?? null, issueDate: "" }];
}

export function aggregateApproval(orders: PurchaseOrder[]): PurchaseOrder["approvalStatus"] {
  if (orders.some((order) => order.approvalStatus === "R")) return "R";
  if (orders.some((order) => order.approvalStatus === "B")) return "B";
  return orders.every((order) => order.approvalStatus === "L") ? "L" : "unknown";
}

export function balanceCents(orders: PurchaseOrder[]): number | null {
  if (orders.some((order) => order.openValue == null || !Number.isFinite(order.openValue))) return null;
  return orders.reduce((sum, order) => sum + Math.round((order.openValue ?? 0) * 100), 0);
}

export function makePurchaseLink(orders: PurchaseOrder[], actor: string, previous?: XmlPurchaseLink | null): XmlPurchaseLink {
  const first = orders[0];
  const now = new Date().toISOString();
  return { number: first.number, supplierName: first.supplierName, supplierCnpj: first.supplierCnpj,
    approvalStatus: aggregateApproval(orders), status: first.status, total: first.total,
    openValue: first.openValue, orders, linkedBy: previous?.linkedBy ?? actor,
    linkedAt: previous?.linkedAt ?? now, checkedAt: now,
    ...(previous?.observation ? { observation: previous.observation } : {}) };
}

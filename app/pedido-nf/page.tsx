import { redirect } from "next/navigation";
import { branches } from "@/lib/data-store";
import { getOrderInvoiceActor } from "@/lib/fiscal-access";
import { OrderInvoiceDashboard } from "./order-invoice-dashboard";
import { branchAllowed } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

export default async function OrderInvoicePage() {
  const actor = await getOrderInvoiceActor();
  if (!actor) redirect("/");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  const year = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date()));
  return <OrderInvoiceDashboard branches={Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)))} year={year} actor={actor} />;
}

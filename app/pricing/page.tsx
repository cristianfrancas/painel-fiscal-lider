import { redirect } from "next/navigation";
import { getPricingActor } from "@/lib/fiscal-access";
import { BRANCH_NAMES, branchAllowed } from "@/lib/portal-access";
import { PricingDashboard } from "./pricing-dashboard";

export const dynamic = "force-dynamic";

export default async function PricingPage() {
  const actor = await getPricingActor();
  if (!actor) redirect("/");
  return <PricingDashboard owner={actor.owner}
    branches={Object.entries(BRANCH_NAMES).filter(([code]) => branchAllowed(actor.portalAccess, code))} />;
}

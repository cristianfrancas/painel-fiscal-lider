import { redirect } from "next/navigation";
import { getRemittancesActor } from "@/lib/fiscal-access";
import { BRANCH_NAMES, branchAllowed } from "@/lib/portal-access";
import { RemittanceDashboard } from "./remittance-dashboard";

export const dynamic = "force-dynamic";

export default async function RemittancesPage() {
  const actor = await getRemittancesActor();
  if (!actor) redirect("/");
  return <RemittanceDashboard owner={actor.owner} username={actor.username}
    branches={Object.entries(BRANCH_NAMES).filter(([code]) => branchAllowed(actor.portalAccess, code))} />;
}

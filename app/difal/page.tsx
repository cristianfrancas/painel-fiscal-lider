import { redirect } from "next/navigation";
import { getDifalActor } from "@/lib/fiscal-access";
import { branchAllowed } from "@/lib/portal-access";
import { branches } from "@/lib/data-store";
import { DifalPanel } from "./difal-panel";

export const dynamic = "force-dynamic";

export default async function DifalPage() {
  const actor = await getDifalActor();
  if (!actor || actor.mustChangePassword) redirect("/");
  return <DifalPanel branches={Object.fromEntries(Object.entries(branches).filter(([code]) => branchAllowed(actor.portalAccess, code)))} />;
}

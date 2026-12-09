import { redirect } from "next/navigation";
import { getPortalActor } from "@/lib/fiscal-access";
import { XmlReceivedTabs } from "./xml-received-tabs";

export const dynamic = "force-dynamic";

export default async function XmlReceivedPage() {
  const actor = await getPortalActor();
  if (!actor || actor.mustChangePassword || (!actor.portalAccess.modules.xml && !actor.portalAccess.modules.fluxoXml)) redirect("/entrar");
  return <XmlReceivedTabs owner={actor.owner} xmlAccess={actor.portalAccess.modules.xml} flowAccess={actor.portalAccess.modules.fluxoXml} flowRole={actor.portalAccess.xmlFlowRole} />;
}

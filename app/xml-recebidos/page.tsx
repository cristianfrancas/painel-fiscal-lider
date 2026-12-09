import { redirect } from "next/navigation";
import { getPortalActor } from "@/lib/fiscal-access";
import { XmlReceivedTabs } from "./xml-received-tabs";

export const dynamic = "force-dynamic";

export default async function XmlReceivedPage({ searchParams }: { searchParams: Promise<{ origem?: string }> }) {
  const actor = await getPortalActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  if ((await searchParams).origem === "fluxo" && actor.portalAccess.modules.fluxoXml) redirect("/central-de-notas");
  if (!actor.portalAccess.modules.xml) redirect("/");
  return <XmlReceivedTabs />;
}

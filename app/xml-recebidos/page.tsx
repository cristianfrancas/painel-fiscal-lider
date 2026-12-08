import { redirect } from "next/navigation";
import { getXmlActor } from "@/lib/fiscal-access";
import { XmlReceivedTabs } from "./xml-received-tabs";

export const dynamic = "force-dynamic";

export default async function XmlReceivedPage() {
  const actor = await getXmlActor();
  if (!actor) redirect("/entrar");
  return <XmlReceivedTabs owner={actor.owner} />;
}

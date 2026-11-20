import { redirect } from "next/navigation";
import { getXmlActor } from "@/lib/fiscal-access";
import { XmlReceivedDashboard } from "./xml-received-dashboard";

export const dynamic = "force-dynamic";

export default async function XmlReceivedPage() {
  const actor = await getXmlActor();
  if (!actor) redirect("/entrar");
  return <XmlReceivedDashboard />;
}

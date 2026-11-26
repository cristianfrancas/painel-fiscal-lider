import { redirect } from "next/navigation";
import { getPortalActor } from "@/lib/fiscal-access";
import { PortalHome } from "./portal-home";

export const dynamic = "force-dynamic";

export default async function Home() {
  const actor = await getPortalActor();
  if (!actor) redirect("/entrar");
  if (actor.mustChangePassword) redirect("/trocar-senha");
  return <PortalHome access={actor.portalAccess} isOwner={actor.owner} username={actor.username} signOutPath={actor.signOutPath} />;
}

import { redirect } from "next/navigation";
import { getSftUpdateActor } from "@/lib/fiscal-access";
import { SftApiUpdate } from "./sft-api-update";

export const dynamic = "force-dynamic";

export default async function UpdateSftPage() {
  const actor = await getSftUpdateActor();
  if (!actor) redirect("/");
  return <SftApiUpdate />;
}

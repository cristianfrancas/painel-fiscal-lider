import { redirect } from "next/navigation";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches } from "@/lib/data-store";
import { DifalPanel } from "./difal-panel";

export const dynamic = "force-dynamic";

export default async function DifalPage() {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) redirect("/");
  return <DifalPanel branches={branches} />;
}

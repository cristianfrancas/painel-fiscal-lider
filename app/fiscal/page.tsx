import { redirect } from "next/navigation";
import { getChatGPTUser, chatGPTSignOutPath } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches, getFiscalData } from "@/lib/data-store";
import { FiscalDashboard } from "./fiscal-dashboard";

export const dynamic = "force-dynamic";

export default async function FiscalPage() {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) redirect("/");
  const data = await getFiscalData();
  return <FiscalDashboard {...data} branches={branches} userEmail={user.email} signOutPath={chatGPTSignOutPath("/")} />;
}

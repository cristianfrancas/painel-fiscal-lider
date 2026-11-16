import { redirect } from "next/navigation";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { branches } from "@/lib/data-store";
import { CommercialDashboard } from "./commercial-dashboard";
import "./commercial.css";

export const dynamic = "force-dynamic";

export default async function CommercialCrmPage() {
  const user = await getChatGPTUser();
  if (!user || !isOwner(user.email)) redirect("/entrar");
  return <CommercialDashboard userEmail={user.email} branches={branches} />;
}

import { redirect } from "next/navigation";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getViewerSession } from "@/lib/viewer-auth";
import { ChangePassword } from "./change-password";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const chatGPTUser = await getChatGPTUser();
  if (chatGPTUser && isOwner(chatGPTUser.email)) redirect("/");
  const viewer = await getViewerSession();
  if (!viewer) redirect("/entrar");
  return <ChangePassword username={viewer.username} firstAccess={viewer.mustChangePassword} />;
}

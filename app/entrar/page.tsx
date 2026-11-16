import { redirect } from "next/navigation";
import { chatGPTSignInPath, getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getViewerSession } from "@/lib/viewer-auth";
import { ViewerLogin } from "./viewer-login";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const chatGPTUser = await getChatGPTUser();
  if (chatGPTUser && isOwner(chatGPTUser.email)) redirect("/");
  const viewer = await getViewerSession();
  if (viewer?.mustChangePassword) redirect("/trocar-senha");
  if (viewer) redirect(viewer.crmBranches.length ? "/crm" : "/");
  return <ViewerLogin adminSignInPath={chatGPTSignInPath("/admin")} />;
}

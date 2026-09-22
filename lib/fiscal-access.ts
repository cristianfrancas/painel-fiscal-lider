import { chatGPTSignOutPath, getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getViewerSession } from "@/lib/viewer-auth";

export type FiscalActor = {
  username: string;
  owner: boolean;
  mustChangePassword: boolean;
  signOutPath: string;
};

export async function getFiscalActor(): Promise<FiscalActor | null> {
  const chatGPTUser = await getChatGPTUser();
  if (chatGPTUser && isOwner(chatGPTUser.email)) {
    return { username: chatGPTUser.email, owner: true, mustChangePassword: false, signOutPath: chatGPTSignOutPath("/") };
  }
  const viewer = await getViewerSession();
  if (!viewer?.fiscalAccess) return null;
  return { username: viewer.username, owner: false, mustChangePassword: viewer.mustChangePassword, signOutPath: "" };
}

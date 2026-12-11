import { chatGPTSignOutPath, getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getViewerSession } from "@/lib/viewer-auth";
import { PORTAL_MODULES, type PortalAccess } from "@/lib/portal-access";

export type FiscalActor = {
  username: string;
  owner: boolean;
  fiscalAccess: boolean;
  adjustmentAccess: boolean;
  toolboxAccess: boolean;
  crmAccess: boolean;
  crmModalitiesAccess: boolean;
  crmBranches: string[];
  transfersAccess: boolean;
  orderInvoiceAccess: boolean;
  xmlAccess: boolean;
  mustChangePassword: boolean;
  signOutPath: string;
  portalAccess: PortalAccess;
};

export async function getPortalActor(): Promise<FiscalActor | null> {
  const chatGPTUser = await getChatGPTUser();
  if (chatGPTUser && isOwner(chatGPTUser.email)) {
    return { username: chatGPTUser.email, owner: true, fiscalAccess: true, adjustmentAccess: true, toolboxAccess: true, crmAccess: true, crmModalitiesAccess: true, crmBranches: [], transfersAccess: true, orderInvoiceAccess: true, xmlAccess: true, mustChangePassword: false, signOutPath: chatGPTSignOutPath("/"),
      portalAccess: { modules: Object.fromEntries(PORTAL_MODULES.map(({ key }) => [key, true])) as PortalAccess["modules"], branchCodes: null, xmlFlowRole: "fiscal" } };
  }
  const viewer = await getViewerSession();
  if (!viewer) return null;
  return { username: viewer.username, owner: false, fiscalAccess: viewer.fiscalAccess, adjustmentAccess: viewer.adjustmentAccess, toolboxAccess: viewer.toolboxAccess, crmAccess: viewer.crmAccess, crmModalitiesAccess: viewer.crmModalitiesAccess, crmBranches: viewer.crmBranches, transfersAccess: viewer.transfersAccess, orderInvoiceAccess: viewer.orderInvoiceAccess, xmlAccess: viewer.xmlAccess, mustChangePassword: viewer.mustChangePassword, signOutPath: "", portalAccess: viewer.portalAccess };
}

export async function getCancellationActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.cancelamentos ? actor : null;
}

export async function getModalityActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.errosModalidade ? actor : null;
}

export async function getDifalActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.difal ? actor : null;
}

export async function getRemittancesActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.remessas && !actor.mustChangePassword ? actor : null;
}

export async function getSftUpdateActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.atualizarSft && !actor.mustChangePassword ? actor : null;
}

export async function getPricingActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.pricing && !actor.mustChangePassword ? actor : null;
}

export async function getMonitorActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.monitor && !actor.mustChangePassword ? actor : null;
}

export async function getFiscalActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.fiscalAccess ? actor : null;
}

export async function getToolboxActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.toolboxAccess ? actor : null;
}

export async function getTransfersActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.transfersAccess ? actor : null;
}

export async function getCrmActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.crmAccess ? actor : null;
}

export async function getOrderInvoiceActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.orderInvoiceAccess ? actor : null;
}

export async function getXmlActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.xmlAccess && !actor.mustChangePassword ? actor : null;
}

export async function getXmlFlowActor(): Promise<FiscalActor | null> {
  const actor = await getPortalActor();
  return actor?.portalAccess.modules.fluxoXml && !actor.mustChangePassword ? actor : null;
}

import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isOwner } from "@/lib/access";
import { getCrmData } from "@/lib/crm-store";
import {
  createViewerAccount, deleteViewerAccount, listViewerAccounts, normalizeUsername, resetViewerPassword,
  setViewerCrmBranches,
  setViewerActive, setViewerAdjustmentAccess, setViewerCrmAccess, setViewerCrmModalitiesAccess, setViewerFiscalAccess, setViewerToolboxAccess, setViewerTransfersAccess, setViewerOrderInvoiceAccess, setViewerXmlAccess, setViewerPortalAccess, validPassword, validUsername,
} from "@/lib/viewer-auth";
import { BRANCH_NAMES, PORTAL_MODULES, type PortalAccess } from "@/lib/portal-access";

export const dynamic = "force-dynamic";

function requestedCrmBranches(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 30 || value.some((branch) => typeof branch !== "string" || !branch.trim() || branch.trim().length > 100)) return null;
  const branches = value.map((branch: string) => branch.trim());
  return new Set(branches).size === branches.length ? branches : null;
}

async function validateCrmBranches(branches: string[], accounts: Awaited<ReturnType<typeof listViewerAccounts>>, except = ""): Promise<Response | null> {
  if (!branches.length) return null;
  const { entries } = await getCrmData();
  const available = new Set(entries.map((entry) => entry.row[0]));
  if (branches.some((branch) => !available.has(branch))) return Response.json({ error: "Uma das filiais não tem vendas na base do CRM." }, { status: 400 });
  if (accounts.some((account) => account.username !== except && branches.some((branch) => account.crmBranches.includes(branch)))) {
    return Response.json({ error: "Uma das filiais já está atribuída a outro gerente." }, { status: 409 });
  }
  return null;
}

function requestedPortalAccess(value: unknown): PortalAccess | null {
  if (!value || typeof value !== "object") return null;
  const item = value as { modules?: unknown; branchCodes?: unknown; xmlFlowRole?: unknown };
  if (!item.modules || typeof item.modules !== "object") return null;
  const modules = item.modules as Record<string, unknown>;
  if (PORTAL_MODULES.some(({ key }) => typeof modules[key] !== "boolean")) return null;
  const branchCodes = item.branchCodes;
  if (branchCodes !== null && (!Array.isArray(branchCodes) || branchCodes.length === 0 ||
    branchCodes.some((code) => typeof code !== "string" || !BRANCH_NAMES[code]) ||
    new Set(branchCodes).size !== branchCodes.length)) return null;
  if (modules.ajustes && !modules.apuracao) return null;
  if (modules.modalidadesCrm && !modules.crm) return null;
  if (item.xmlFlowRole !== "comum" && item.xmlFlowRole !== "rh" && item.xmlFlowRole !== "fiscal") return null;
  return { modules: Object.fromEntries(PORTAL_MODULES.map(({ key }) => [key, modules[key]])) as PortalAccess["modules"], branchCodes: branchCodes as string[] | null, xmlFlowRole: item.xmlFlowRole };
}

async function authorize(request: Request): Promise<Response | null> {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Entre com sua conta de administrador." }, { status: 401 });
  if (!isOwner(user.email)) return Response.json({ error: "Acesso não autorizado." }, { status: 403 });
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Formato de solicitação inválido." }, { status: 415 });
  }
  return null;
}

export async function POST(request: Request): Promise<Response> {
  const denied = await authorize(request);
  if (denied) return denied;
  try {
    const body = await request.json() as { username?: unknown; password?: unknown; crmBranches?: unknown; crmBranch?: unknown; portalAccess?: unknown };
    const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
    const password = typeof body.password === "string" ? body.password : "";
    const legacyBranch = typeof body.crmBranch === "string" ? body.crmBranch.trim() : "";
    const crmBranches = requestedCrmBranches(body.crmBranches ?? (legacyBranch ? [legacyBranch] : []));
    if (!crmBranches) return Response.json({ error: "Selecione filiais válidas, sem repetições." }, { status: 400 });
    if (!validUsername(username)) {
      return Response.json({ error: "O usuário deve ter de 3 a 32 caracteres: letras, números, ponto, traço ou sublinhado." }, { status: 400 });
    }
    if (!validPassword(password)) {
      return Response.json({ error: "A senha temporária deve ter exatamente 6 dígitos." }, { status: 400 });
    }
    const accounts = await listViewerAccounts();
    if (accounts.some((account) => account.username === username)) {
      return Response.json({ error: "Este usuário já existe." }, { status: 409 });
    }
    if (body.portalAccess !== undefined) {
      const access = requestedPortalAccess(body.portalAccess);
      if (!access) return Response.json({ error: "Confira as funções e filiais selecionadas." }, { status: 400 });
      await createViewerAccount(username, password);
      await setViewerPortalAccess(username, access);
    } else {
      const invalid = await validateCrmBranches(crmBranches, accounts);
      if (invalid) return invalid;
      await createViewerAccount(username, password, crmBranches);
    }
    return Response.json({ accounts: await listViewerAccounts() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao criar usuário de consulta:", error);
    return Response.json({ error: "Não foi possível criar o usuário. Tente novamente." }, { status: 503 });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const denied = await authorize(request);
  if (denied) return denied;
  try {
    const body = await request.json() as { username?: unknown; action?: unknown; password?: unknown; active?: unknown; fiscalAccess?: unknown; adjustmentAccess?: unknown; toolboxAccess?: unknown; crmAccess?: unknown; crmModalitiesAccess?: unknown; crmBranches?: unknown; transfersAccess?: unknown; orderInvoiceAccess?: unknown; xmlAccess?: unknown; portalAccess?: unknown };
    const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
    if (!validUsername(username)) return Response.json({ error: "Usuário inválido." }, { status: 400 });
    const account = (await listViewerAccounts()).find((item) => item.username === username);
    if (!account) {
      return Response.json({ error: "Usuário não encontrado." }, { status: 404 });
    }
    if (account.crmBranches.length && !["reset", "set_active", "set_crm_access", "set_crm_modalities_access", "set_crm_branches", "set_portal_access"].includes(String(body.action))) {
      return Response.json({ error: "O gerente de filial tem acesso restrito ao CRM." }, { status: 403 });
    }
    if (body.action === "set_portal_access") {
      const access = requestedPortalAccess(body.portalAccess);
      if (!access) return Response.json({ error: "Confira as funções e filiais selecionadas." }, { status: 400 });
      await setViewerPortalAccess(username, access);
    } else if (body.action === "set_crm_branches") {
      if (!account.crmBranches.length) return Response.json({ error: "Esta conta não é de gerente de filial." }, { status: 400 });
      const crmBranches = requestedCrmBranches(body.crmBranches);
      if (!crmBranches?.length) return Response.json({ error: "O gerente precisa ter ao menos uma filial." }, { status: 400 });
      const invalid = await validateCrmBranches(crmBranches, await listViewerAccounts(), username);
      if (invalid) return invalid;
      await setViewerCrmBranches(username, crmBranches);
    } else if (body.action === "reset") {
      if (typeof body.password !== "string" || !validPassword(body.password)) {
        return Response.json({ error: "A nova senha temporária deve ter exatamente 6 dígitos." }, { status: 400 });
      }
      await resetViewerPassword(username, body.password);
    } else if (body.action === "set_active" && typeof body.active === "boolean") {
      await setViewerActive(username, body.active);
    } else if (body.action === "set_fiscal_access" && typeof body.fiscalAccess === "boolean") {
      await setViewerFiscalAccess(username, body.fiscalAccess);
    } else if (body.action === "set_adjustment_access" && typeof body.adjustmentAccess === "boolean") {
      if (body.adjustmentAccess && !(await listViewerAccounts()).find((account) => account.username === username)?.fiscalAccess) {
        return Response.json({ error: "Libere a Apuração Fiscal antes de conceder Ajustes Fiscais." }, { status: 409 });
      }
      await setViewerAdjustmentAccess(username, body.adjustmentAccess);
    } else if (body.action === "set_toolbox_access" && typeof body.toolboxAccess === "boolean") {
      await setViewerToolboxAccess(username, body.toolboxAccess);
    } else if (body.action === "set_crm_access" && typeof body.crmAccess === "boolean") {
      await setViewerCrmAccess(username, body.crmAccess);
    } else if (body.action === "set_crm_modalities_access" && typeof body.crmModalitiesAccess === "boolean") {
      await setViewerCrmModalitiesAccess(username, body.crmModalitiesAccess);
    } else if (body.action === "set_transfers_access" && typeof body.transfersAccess === "boolean") {
      await setViewerTransfersAccess(username, body.transfersAccess);
    } else if (body.action === "set_order_invoice_access" && typeof body.orderInvoiceAccess === "boolean") {
      await setViewerOrderInvoiceAccess(username, body.orderInvoiceAccess);
    } else if (body.action === "set_xml_access" && typeof body.xmlAccess === "boolean") {
      await setViewerXmlAccess(username, body.xmlAccess);
    } else {
      return Response.json({ error: "Ação inválida." }, { status: 400 });
    }
    return Response.json({ accounts: await listViewerAccounts() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao alterar acesso de consulta:", error);
    return Response.json({ error: "Não foi possível alterar o acesso. Tente novamente." }, { status: 503 });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const denied = await authorize(request);
  if (denied) return denied;
  try {
    const body = await request.json() as { username?: unknown };
    const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
    if (!validUsername(username)) return Response.json({ error: "Usuário inválido." }, { status: 400 });
    const account = (await listViewerAccounts()).find((item) => item.username === username);
    if (!account) return Response.json({ error: "Usuário não encontrado." }, { status: 404 });
    await deleteViewerAccount(username);
    return Response.json({ accounts: await listViewerAccounts() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao excluir gerente de filial:", error);
    return Response.json({ error: "Não foi possível excluir o usuário. Tente novamente." }, { status: 503 });
  }
}

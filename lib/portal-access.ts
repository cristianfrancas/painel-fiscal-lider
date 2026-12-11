export const BRANCH_NAMES: Record<string, string> = {
  "0101": "Matriz", "0102": "Porto Alegre", "0103": "Joinville",
  "0104": "Cascavel", "0105": "Itajaí", "0106": "Campo Grande",
  "0107": "Ponta Grossa", "0108": "Curitiba", "0109": "Tubarão",
  "0110": "São Paulo", "0111": "Florianópolis", "0112": "Londrina",
};

export const PORTAL_MODULES = [
  { key: "cancelamentos", label: "Cancelamentos", href: "/cancelamentos", description: "Consulta e acompanhamento das notas", icon: "files" },
  { key: "apuracao", label: "Apuração Fiscal", href: "/fiscal", description: "ICMS e SPED por filial", icon: "calculator" },
  { key: "ajustes", label: "Ajustes Fiscais", href: "/fiscal?tab=ajustes", description: "Simulação proporcional de ICMS", icon: "adjustments" },
  { key: "agenda", label: "Agenda Fiscal", href: "/fiscal?tab=agenda", description: "Fechamento e conferência mensal", icon: "calendar" },
  { key: "errosModalidade", label: "Erro de Modalidade", href: "/erro-modalidade", description: "Alertas da série R", icon: "alert" },
  { key: "parcelamentos", label: "Parcelamentos", href: "/toolbox?area=parcelamentos", description: "Guias e lançamentos", icon: "wallet" },
  { key: "retidos", label: "Retidos", href: "/toolbox?area=retidos", description: "IRRF, CSRF, INSS e ISS", icon: "receipt" },
  { key: "transferencias", label: "Transferências", href: "/transferencias", description: "Conciliação entre filiais", icon: "transfer" },
  { key: "pedidoNf", label: "Pedido ↔ NF", href: "/pedido-nf", description: "Consulta rápida por pedido ou nota", icon: "search" },
  { key: "crm", label: "CRM Gerencial", href: "/crm", description: "Vendas, clientes e vendedores", icon: "users" },
  { key: "modalidadesCrm", label: "NFE e NFS-E", href: "/crm?tab=modalidades", description: "Notas de venda por tipo e ICMS", icon: "chart" },
  { key: "xml", label: "XML Recebidos", href: "/xml-recebidos", description: "Documentos de fornecedores", icon: "xml" },
  { key: "monitor", label: "Monitor", href: "/monitor", description: "NF-e transmitidas para conferir no Protheus", icon: "alert" },
  { key: "fluxoXml", label: "Central de Notas", href: "/central-de-notas", description: "Vínculo de pedidos e fila do fiscal", icon: "xml" },
  { key: "difal", label: "Simular DIFAL", href: "/difal", description: "Prévia por pedido", icon: "calculator" },
  { key: "remessas", label: "Saldo de Remessas", href: "/remessas", description: "Acompanhe vendas futuras da sua carteira", icon: "transfer" },
  { key: "atualizarSft", label: "Atualizar SFT pela API", href: "/atualizar-sft", description: "Consultar o Protheus e atualizar o painel", icon: "files" },
  { key: "pricing", label: "Pricing Intelligence", href: "/pricing", description: "Produtos, preços e mercado", icon: "chart" },
] as const;

export type PortalModule = typeof PORTAL_MODULES[number]["key"];
export type PortalPermissions = Record<PortalModule, boolean>;
export type XmlFlowRole = "comum" | "rh" | "fiscal";
export type PortalAccess = { modules: PortalPermissions; branchCodes: string[] | null; xmlFlowRole: XmlFlowRole };

type LegacyAccess = {
  fiscalAccess: boolean; adjustmentAccess: boolean; toolboxAccess: boolean;
  crmAccess: boolean; crmModalitiesAccess: boolean; crmBranches: string[];
  transfersAccess: boolean; orderInvoiceAccess: boolean; xmlAccess: boolean;
};

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLocaleUpperCase("pt-BR").replace(/\s+/g, " ").trim();

export function branchCodeForName(value: string): string | null {
  const name = normalize(value).replace(/^LIDER\s+/, "");
  return Object.entries(BRANCH_NAMES).find(([, label]) => normalize(label) === name)?.[0] ?? null;
}

export function crmNamesForBranchCodes(codes: string[] | null): string[] {
  return codes === null ? [] : codes.map((code) => BRANCH_NAMES[code] && `LIDER ${normalize(BRANCH_NAMES[code])}`).filter((value): value is string => Boolean(value));
}

export function legacyPortalAccess(legacy: LegacyAccess): PortalAccess {
  const manager = legacy.crmBranches.length > 0;
  return {
    modules: {
      cancelamentos: !manager, apuracao: legacy.fiscalAccess, ajustes: legacy.adjustmentAccess,
      agenda: legacy.toolboxAccess, errosModalidade: legacy.toolboxAccess,
      parcelamentos: legacy.toolboxAccess, retidos: legacy.toolboxAccess,
      transferencias: legacy.transfersAccess, pedidoNf: legacy.orderInvoiceAccess,
      crm: legacy.crmAccess, modalidadesCrm: legacy.crmModalitiesAccess,
      xml: legacy.xmlAccess, monitor: false, fluxoXml: false, difal: false, remessas: false, atualizarSft: false, pricing: false,
    },
    branchCodes: manager ? legacy.crmBranches.map(branchCodeForName).filter((code): code is string => Boolean(code)) : null,
    xmlFlowRole: "comum",
  };
}

export function parsePortalAccess(saved: string | null, legacy: LegacyAccess): PortalAccess {
  const fallback = legacyPortalAccess(legacy);
  if (saved === null) return fallback;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") throw new Error("Acesso inválido");
    const value = parsed as { modules?: unknown; branchCodes?: unknown; xmlFlowRole?: unknown };
    if (!value.modules || typeof value.modules !== "object") throw new Error("Funções inválidas");
    const modules = value.modules as Record<string, unknown>;
    // Permissões criadas depois do cadastro começam desligadas, sem apagar acessos antigos.
    const optionalModules: PortalModule[] = ["remessas", "atualizarSft", "pricing", "fluxoXml", "monitor"];
    if (PORTAL_MODULES.some(({ key }) => !optionalModules.includes(key) && typeof modules[key] !== "boolean")) throw new Error("Funções incompletas");
    if (value.branchCodes !== null && (!Array.isArray(value.branchCodes) || value.branchCodes.some((code) => typeof code !== "string" || !BRANCH_NAMES[code]))) throw new Error("Filiais inválidas");
    return { modules: Object.fromEntries(PORTAL_MODULES.map(({ key }) => [key, optionalModules.includes(key) ? modules[key] === true : modules[key]])) as PortalPermissions,
      branchCodes: value.branchCodes as string[] | null,
      xmlFlowRole: value.xmlFlowRole === "rh" || value.xmlFlowRole === "fiscal" ? value.xmlFlowRole : "comum" };
  } catch {
    // Uma configuração gravada mas inválida não deve conceder acesso irrestrito.
    return { modules: Object.fromEntries(PORTAL_MODULES.map(({ key }) => [key, false])) as PortalPermissions, branchCodes: [], xmlFlowRole: "comum" };
  }
}

export function branchAllowed(access: Pick<PortalAccess, "branchCodes">, code: string): boolean {
  return access.branchCodes === null || access.branchCodes.includes(code);
}

export function scopeByBranch<T extends { filial: string }>(rows: T[], access: Pick<PortalAccess, "branchCodes">): T[] {
  return access.branchCodes === null ? rows : rows.filter((row) => branchAllowed(access, row.filial));
}

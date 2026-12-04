// Grupos SBM conferidos no Protheus em 03/12/2026. Uma lista positiva impede
// que grupos administrativos novos apareçam automaticamente no Pricing.
const resaleGroupCodes = new Set([
  "0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008",
  "0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017",
  "0018", "0019", "0020", "0021", "0022", "0025", "0026", "0027",
  "0028", "0029", "0030", "MASS", "MTEL",
]);

export function isInternalPricingGroup(name: string): boolean {
  const normalized = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return /\b(?:escritorio|consumo|combustiveis?|lubrificantes?|limpeza|limpesa|manutencao|imobilizado|folha|pessoal|administrativas?)\b/.test(normalized);
}

export function isPricingResaleGroup(code: string, name: string): boolean {
  return resaleGroupCodes.has(code.trim().toUpperCase()) && !isInternalPricingGroup(name);
}

function normalizeProductText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

// Alguns itens de uso interno e serviços foram cadastrados em grupos de revenda.
// A descrição complementa o grupo; não basta confiar no nome "Acessórios".
export function isPricingResaleProduct(product: {
  code: string; description: string; group: string; groupName: string;
}): boolean {
  if (!isPricingResaleGroup(product.group, product.groupName)) return false;
  const code = product.code.trim().toUpperCase();
  if (code.startsWith("CONS.")) return false;
  const description = normalizeProductText(product.description);
  if (!description || description === "PRODUTO") return false;
  return !/\b(?:PERSIANA|TOALHA|CAMINHONEIRO|EXPOSITOR|PILHA|BOTINA|CAPACETE|LONA|PROJETO|ESCOP(?:O)?|SOLAR)\b/.test(description)
    && !/\b(?:MASCARA EPI|OCULOS DE SEGURANCA|LUVA PIGMENTADA|PROTETOR AURICULAR|FITA DE DEMARCACAO DE SOLO|REMOVEDOR DE FERRUGEM)\b/.test(description);
}

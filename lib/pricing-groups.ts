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

export function isInternalPricingGroup(name: string): boolean {
  const normalized = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return /\b(?:escritorio|consumo)\b/.test(normalized);
}

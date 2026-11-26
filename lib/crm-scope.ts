import type { CrmEntry, CrmFilters } from "./crm-analytics";

const normalizeBranch = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLocaleUpperCase("pt-BR").replace(/\s+/g, " ").trim();
const includesBranch = (branches: string[], branch: string) => branches.some((item) => normalizeBranch(item) === normalizeBranch(branch));

export function scopeCrmEntries(entries: CrmEntry[], crmBranches: string[]): CrmEntry[] {
  return crmBranches.length === 0 ? entries : entries.filter((entry) => includesBranch(crmBranches, entry.row[0]));
}

export function scopeCrmFilters(filters: CrmFilters, crmBranches: string[], entries: CrmEntry[] = []): CrmFilters {
  const requested = crmBranches.length === 1 ? crmBranches[0] : filters.filial;
  const actual = requested && entries.find((entry) => normalizeBranch(entry.row[0]) === normalizeBranch(requested))?.row[0];
  return { ...filters, filial: actual || requested };
}

export function crmBranchAllowed(crmBranches: string[], branch: string): boolean {
  return crmBranches.length === 0 || !branch || includesBranch(crmBranches, branch);
}

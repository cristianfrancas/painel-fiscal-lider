import type { CrmEntry, CrmFilters } from "./crm-analytics";

export function scopeCrmEntries(entries: CrmEntry[], crmBranches: string[]): CrmEntry[] {
  return crmBranches.length === 0 ? entries : entries.filter((entry) => crmBranches.includes(entry.row[0]));
}

export function scopeCrmFilters(filters: CrmFilters, crmBranches: string[]): CrmFilters {
  return crmBranches.length === 1 ? { ...filters, filial: crmBranches[0] } : filters;
}

export function crmBranchAllowed(crmBranches: string[], branch: string): boolean {
  return crmBranches.length === 0 || !branch || crmBranches.includes(branch);
}

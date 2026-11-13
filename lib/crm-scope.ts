import type { CrmEntry, CrmFilters } from "./crm-analytics";

export function scopeCrmEntries(entries: CrmEntry[], crmBranch: string | null): CrmEntry[] {
  return crmBranch === null ? entries : entries.filter((entry) => entry.row[0] === crmBranch);
}

export function scopeCrmFilters(filters: CrmFilters, crmBranch: string | null): CrmFilters {
  return crmBranch === null ? filters : { ...filters, filial: crmBranch };
}

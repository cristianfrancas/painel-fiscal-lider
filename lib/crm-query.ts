import { CRM_TABS, type CrmFilters, type CrmTab } from "@/lib/crm-analytics";

export function crmFilters(url: URL, exportAll = false): CrmFilters {
  const tab = url.searchParams.get("aba") ?? "executivo";
  const validTab: CrmTab = CRM_TABS.some((item) => item.id === tab) ? tab as CrmTab : "executivo";
  const month = (value: string | null) => value && /^20\d{2}(0[1-9]|1[0-2])$/.test(value) ? value : "";
  const page = Number(url.searchParams.get("pagina"));
  const riskDrop = Number(url.searchParams.get("riscoQueda") ?? .3);
  const riskMinimum = Number(url.searchParams.get("riscoMinimo") ?? 1000);
  return {
    aba: validTab,
    de: month(url.searchParams.get("de")) ?? "",
    ate: month(url.searchParams.get("ate")) ?? "",
    filial: (url.searchParams.get("filial") ?? "").slice(0, 100),
    vendedor: (url.searchParams.get("vendedor") ?? "").slice(0, 100),
    busca: (url.searchParams.get("busca") ?? "").slice(0, 100),
    pagina: exportAll ? 1 : Number.isInteger(page) && page > 0 ? page : 1,
    tamanho: exportAll ? 100_000 : 50,
    riscoCurva: ["A", "B", "C"].includes(url.searchParams.get("riscoCurva") ?? "") ? url.searchParams.get("riscoCurva")! : "",
    riscoQueda: Number.isFinite(riskDrop) && riskDrop >= 0 && riskDrop <= 1 ? riskDrop : .3,
    riscoMinimo: Number.isFinite(riskMinimum) && riskMinimum >= 0 && riskMinimum <= 100_000_000 ? riskMinimum : 1000,
  };
}

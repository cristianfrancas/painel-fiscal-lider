import type { FiscalBalance } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";
import { fiscalResult } from "@/lib/fiscal-agenda";

export type FiscalMonthExportRow = { filial: string; name: string; entradas: number; saidas: number; icmsAPagar: number };

export function fiscalMonthExportRows(month: string, branches: Record<string, string>, summaries: FiscalSummary[], balances: FiscalBalance[]): FiscalMonthExportRow[] {
  return Object.entries(branches).sort(([a], [b]) => a.localeCompare(b)).map(([filial, name]) => {
    const rows = summaries.filter((item) => item.month === month && item.filial === filial);
    const accounting = (direction: "Entradas" | "Saídas") => rows.filter((item) => item.direction === direction).reduce((sum, item) => sum + item.accounting, 0);
    const result = fiscalResult(month, filial, summaries, balances);
    if (result === null) throw new Error(`A filial ${filial} não tem apuração completa para exportar.`);
    return { filial, name, entradas: accounting("Entradas"), saidas: accounting("Saídas"), icmsAPagar: Math.max(0, -result) };
  });
}

function csvCell(value: string): string {
  const safe = /^[=+@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function fiscalMonthCsv(month: string, rows: FiscalMonthExportRow[]): string {
  const money = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  const table: string[][] = [
    ["Mês de apuração", "Filial", "Entradas (R$)", "Saídas (R$)", "ICMS a pagar (R$)"],
    ...rows.map((row) => [month, `${row.filial} · ${row.name}`, money(row.entradas), money(row.saidas), money(row.icmsAPagar)]),
    [month, "TOTAL", money(rows.reduce((sum, row) => sum + row.entradas, 0)), money(rows.reduce((sum, row) => sum + row.saidas, 0)), money(rows.reduce((sum, row) => sum + row.icmsAPagar, 0))],
  ];
  return "\uFEFF" + table.map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

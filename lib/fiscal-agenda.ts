import type { FiscalBalance, FiscalPeriod, SpedResult } from "@/lib/data-store";
import type { FiscalSummary } from "@/lib/parse-unified-sft";

export type AgendaGroup = "SC_SP" | "PR_RS";
export type AgendaPeriod = {
  month: string; closedAt: string; closedBy: string;
  scspClosedAt: string | null; prrsClosedAt: string | null;
};
export type AgendaStep = { month: string; filial: string; apuracaoAt: string | null; guideAt: string | null; financeAt: string | null; receiptVerifiedAt: string | null };
export type AgendaAttachmentKind = "guide" | "finance";
export type AgendaAttachment = {
  month: string; filial: string; kind: AgendaAttachmentKind;
  filename: string; mimeType: string; size: number; uploadedAt: string;
  validatedAmount: number | null; amountSource: "ocr" | "manual" | null;
};

export function currentAgendaAttachment(attachments: AgendaAttachment[], step: AgendaStep | undefined, kind: AgendaAttachmentKind): AgendaAttachment | undefined {
  if (!step?.guideAt) return undefined;
  const guide = attachments.find((item) => item.month === step.month && item.filial === step.filial && item.kind === "guide" && item.uploadedAt >= step.guideAt!);
  if (kind === "guide") return guide;
  if (!guide) return undefined;
  return attachments.find((item) => item.month === step.month && item.filial === step.filial && item.kind === "finance" && item.uploadedAt >= guide.uploadedAt);
}

export function agendaReceiptVerified(step: AgendaStep | undefined, sped: SpedResult | undefined): boolean {
  if (!step?.receiptVerifiedAt || !step.apuracaoAt || !sped) return false;
  const latestPrerequisite = [step.apuracaoAt, sped.importedAt, step.guideAt, step.financeAt]
    .filter((value): value is string => Boolean(value)).sort().at(-1)!;
  return step.receiptVerifiedAt >= latestPrerequisite;
}

export function agendaReadyForReceipt(row: AgendaRow, attachments: AgendaAttachment[], step: AgendaStep | undefined): boolean {
  if (!row.apuracaoDone || !row.spedMatches || row.result === null) return false;
  if (row.result >= 0) return true;
  return row.guideDone && row.financeDone && Boolean(currentAgendaAttachment(attachments, step, "guide")) && Boolean(currentAgendaAttachment(attachments, step, "finance"));
}

export const branchStates: Record<string, string> = {
  "0101": "PR", "0102": "RS", "0103": "SC", "0104": "PR", "0105": "SC",
  "0107": "PR", "0108": "PR", "0110": "SP", "0111": "SC", "0112": "PR",
};

// Inscrições estaduais de FILIAIS.xlsx, exceto 0112 informada pelo administrador.
export const branchStateRegistrations: Record<string, string> = {
  "0101": "9094553404", "0102": "0963911600", "0103": "261881523",
  "0104": "9097516674", "0105": "262123770", "0107": "9103563051",
  "0108": "9103809905", "0110": "158179101115", "0111": "264196368",
  "0112": "9126709614",
};

function isoDay(date: Date): string { return date.toISOString().slice(0, 10); }

export function todayInBrazil(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function agendaGroupForState(state: string): AgendaGroup {
  return state === "SC" || state === "SP" ? "SC_SP" : "PR_RS";
}

export function agendaGroupClosedAt(month: string, group: AgendaGroup, closures: AgendaPeriod[]): string | null {
  const closure = closures.find((item) => item.month === month);
  if (!closure) return null;
  const groupClosedAt = group === "SC_SP" ? closure.scspClosedAt : closure.prrsClosedAt;
  if (groupClosedAt) return groupClosedAt;
  if (closure.scspClosedAt || closure.prrsClosedAt) return null;
  // Fechamentos antigos eram mensais; aproveite-os só para grupos cujo prazo já havia começado.
  const state = group === "SC_SP" ? "SC" : "PR";
  return todayInBrazil(new Date(closure.closedAt)) >= agendaDates(month, state).readyOn ? closure.closedAt : null;
}

export function agendaDates(month: string, state: string): { monthEnd: string; cancelUntil: string; readyOn: string; icmsDue: string; spedDue: string } {
  const [year, selectedMonth] = month.split("-").map(Number);
  const end = new Date(Date.UTC(year, selectedMonth, 0));
  const windowDays = agendaGroupForState(state) === "PR_RS" ? 7 : 1;
  const cancelUntil = new Date(end.getTime() + windowDays * 86_400_000);
  const closingDay = agendaGroupForState(state) === "PR_RS" ? (month >= "2026-10" ? 4 : 8) : 2;
  const readyOn = new Date(Date.UTC(year, selectedMonth, closingDay));
  return {
    monthEnd: isoDay(end), cancelUntil: isoDay(cancelUntil), readyOn: isoDay(readyOn),
    icmsDue: isoDay(new Date(Date.UTC(year, selectedMonth, state === "SC" ? 10 : 12))),
    spedDue: isoDay(new Date(Date.UTC(year, selectedMonth, 20))),
  };
}

export function fiscalResult(month: string, filial: string, summaries: FiscalSummary[], balances: FiscalBalance[]): number | null {
  const rows = summaries.filter((item) => item.month === month && item.filial === filial);
  const balance = balances.find((item) => item.month === month && item.filial === filial);
  if (!rows.length || !balance) return null;
  const total = (direction: "Entradas" | "Saídas", field: "icms" | "icmsComplement") =>
    rows.filter((item) => item.direction === direction).reduce((sum, item) => sum + item[field], 0);
  return balance.amount + total("Entradas", "icms") - total("Saídas", "icms") - total("Entradas", "icmsComplement");
}

function previousFiscalMonth(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
}

export function carriedFiscalBalances(periods: FiscalPeriod[], summaries: FiscalSummary[], saved: FiscalBalance[]): FiscalBalance[] {
  const balances = [...saved];
  const months = new Set(periods.map((period) => period.month));
  for (const month of [...months].sort()) {
    const previous = previousFiscalMonth(month);
    if (!months.has(previous)) continue;
    const filiais = new Set(summaries.filter((row) => row.month === month).map((row) => row.filial));
    for (const filial of filiais) {
      if (balances.some((balance) => balance.month === month && balance.filial === filial)) continue;
      const result = fiscalResult(previous, filial, summaries, balances);
      if (result === null) continue;
      balances.push({ month, filial, amount: Math.max(0, result), source: "automatic", previousMonth: previous });
    }
  }
  return balances;
}

export type AgendaRow = {
  filial: string; name: string; state: string; result: number | null;
  spedMatches: boolean; spedUploaded: boolean; periodClosed: boolean;
  ready: boolean; apuracaoDone: boolean; guideDone: boolean; financeDone: boolean;
  dates: ReturnType<typeof agendaDates>;
};

export function agendaRows(month: string, branches: Record<string, string>, periods: FiscalPeriod[], summaries: FiscalSummary[], balances: FiscalBalance[], spedResults: SpedResult[], closures: AgendaPeriod[], steps: AgendaStep[], today = todayInBrazil()): AgendaRow[] {
  const period = periods.find((item) => item.month === month);
  return Object.entries(branches).sort(([a], [b]) => a.localeCompare(b)).map(([filial, name]) => {
    const state = branchStates[filial] ?? "";
    const dates = agendaDates(month, state);
    const periodClosed = Boolean(agendaGroupClosedAt(month, agendaGroupForState(state), closures));
    const result = fiscalResult(month, filial, summaries, balances);
    const sped = spedResults.find((item) => item.month === month && item.filial === filial);
    const spedMatches = Boolean(sped && result !== null && result === sped.credit - sped.payable);
    const step = steps.find((item) => item.month === month && item.filial === filial);
    const ready = Boolean(period && periodClosed && today >= dates.readyOn && result !== null);
    const apuracaoDone = ready && Boolean(step?.apuracaoAt);
    const guideDone = apuracaoDone && spedMatches && result !== null && result < 0 && Boolean(step?.guideAt);
    const financeDone = guideDone && Boolean(step?.financeAt);
    return { filial, name, state, result, spedMatches, spedUploaded: Boolean(sped), periodClosed,
      ready, apuracaoDone, guideDone, financeDone, dates };
  });
}

export function agendaMonthCompleted(month: string, rows: AgendaRow[], attachments: AgendaAttachment[], steps: AgendaStep[], spedResults: SpedResult[]): boolean {
  return rows.length > 0 && rows.every((row) => {
    const step = steps.find((item) => item.month === month && item.filial === row.filial);
    const sped = spedResults.find((item) => item.month === month && item.filial === row.filial);
    return agendaReadyForReceipt(row, attachments, step) && agendaReceiptVerified(step, sped);
  });
}

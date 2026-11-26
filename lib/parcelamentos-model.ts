export type ParcelamentoRow = {
  id: string; month: string; agency: string; branch: string; reference: string; installment: string;
  dueDate: string; principal: number; interest: number; fine: number; status: string; guideUrl: string;
  guideTotal?: number | null; guideTotalSource?: "pdf" | "informado" | null;
  source: "planilha" | "estimativa" | "ajustado" | "cadastro";
};

export type ParcelamentoAttachment = {
  key: string; rowId: string; kind: "guide" | "finance"; objectKey: string; filename: string;
  mimeType: string; size: number; uploadedAt: string; uploadedBy: string;
};

export type ParcelamentosData = { rows: ParcelamentoRow[]; attachments: ParcelamentoAttachment[]; closedMonths: string[]; storageAvailable: boolean };

// O cadastro histórico usa o nome antigo; preserve IDs e anexos, mas exiba a marca atual.
export function normalizeParcelamentoBranch(branch: string): string {
  return branch.replace(/^LAR(?=\s|$)/i, "LIDER");
}

export const GUIDE_URLS: Record<string, string> = {
  "SEFAZ SC": "https://www.sef.sc.gov.br/servicos/emitir-dare-parcelamento",
  "SEFAZ PR": "https://sgt.fazenda.pr.gov.br/servicos/Cidadao/Guias-para-pagamento/Emitir-GR-PR-de-parcelamento-dYo9vONL",
  RFB: "https://cav.receita.fazenda.gov.br/autenticacao",
};

// A aba de origem se chama 08.2026, mas C3/C4 e as parcelas indicam 09/2026.
// As linhas 7 e 8 são dois componentes distintos do mesmo parcelamento.
export const SEED_PARCELAMENTOS: ParcelamentoRow[] = [
  { id: "planilha-2026-09-7", month: "2026-09", agency: "SEFAZ SC", branch: "LIDER JOINVILLE", reference: "251100521018", installment: "10/60", dueDate: "2026-09-30", principal: 33810, interest: 25311, fine: 26506, status: "EM DIA", guideUrl: GUIDE_URLS["SEFAZ SC"], source: "planilha" },
  { id: "planilha-2026-09-8", month: "2026-09", agency: "SEFAZ SC", branch: "LIDER JOINVILLE", reference: "251100521018", installment: "10/60", dueDate: "2026-09-30", principal: 3381, interest: 2531, fine: 2651, status: "EM DIA", guideUrl: GUIDE_URLS["SEFAZ SC"], source: "planilha" },
  { id: "planilha-2026-09-13", month: "2026-09", agency: "SEFAZ PR", branch: "LIDER CURITIBA", reference: "21.062275-6", installment: "08/30", dueDate: "2026-09-30", principal: 242024, interest: 35432, fine: 48405, status: "EM DIA", guideUrl: GUIDE_URLS["SEFAZ PR"], source: "planilha" },
  { id: "planilha-2026-09-14", month: "2026-09", agency: "SEFAZ PR", branch: "LIDER CURITIBA", reference: "21.055638-9", installment: "09/24", dueDate: "2026-09-30", principal: 1053032, interest: 194021, fine: 105303, status: "EM DIA", guideUrl: GUIDE_URLS["SEFAZ PR"], source: "planilha" },
  { id: "planilha-2026-09-18", month: "2026-09", agency: "RFB", branch: "LIDER MATRIZ", reference: "0211.00012.0111364214.25-01", installment: "12/60", dueDate: "2026-09-30", principal: 243028, interest: 10766, fine: 0, status: "DEB AUTOMÁTICO", guideUrl: GUIDE_URLS.RFB, source: "planilha" },
];

const JULY_INTEREST: Record<string, number> = {
  "planilha-2026-09-7": 23918,
  "planilha-2026-09-8": 2392,
  "planilha-2026-09-13": 28724,
  "planilha-2026-09-14": 167264,
  "planilha-2026-09-18": 10766,
};

function nextInstallment(value: string): string {
  const [current, total] = value.split("/").map(Number);
  return `${String(current + 1).padStart(2, "0")}/${total}`;
}

// Prévia aprovada pelo administrador: julho → setembro cobre dois meses.
// Apenas os juros avançam pela variação mensal média; principal/multa ficam constantes.
// O vencimento é uma previsão e deve ser conferido com a guia oficial.
export const OCTOBER_ESTIMATES: ParcelamentoRow[] = SEED_PARCELAMENTOS.map((row) => ({
  ...row,
  id: `prev-2026-10-${row.id}`,
  month: "2026-10",
  installment: nextInstallment(row.installment),
  dueDate: "2026-10-30",
  interest: row.interest + Math.round((row.interest - JULY_INTEREST[row.id]) / 2),
  source: "estimativa",
}));

export const CLOSED_PARCELAMENTO_MONTHS = new Set(["2026-09"]);
export const isClosedParcelamentoMonth = (month: string, closedMonths: string[] = []) => CLOSED_PARCELAMENTO_MONTHS.has(month) || closedMonths.includes(month);
export function nextParcelamentoMonth(month: string): string {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number, 1));
  return next.toISOString().slice(0, 7);
}
export function forecastParcelamentos(rows: ParcelamentoRow[], previousRows: ParcelamentoRow[], nextMonth: string): ParcelamentoRow[] {
  return rows.flatMap((row) => {
    const [installment, total] = row.installment.split("/").map(Number);
    if (!Number.isInteger(installment) || !Number.isInteger(total) || installment >= total) return [];
    const baseId = row.id.replace(/^(?:prev-\d{4}-\d{2}-)+/, "");
    const previous = previousRows.find((item) => item.id.endsWith(baseId) && item.agency === row.agency && item.branch === row.branch && item.reference === row.reference);
    const day = Number(row.dueDate.slice(8, 10));
    const [year, month] = nextMonth.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return [{
      ...row,
      id: `prev-${nextMonth}-${baseId}`,
      month: nextMonth,
      installment: nextInstallment(row.installment),
      dueDate: `${nextMonth}-${String(Math.min(day, lastDay)).padStart(2, "0")}`,
      interest: Math.max(0, row.interest + (previous ? row.interest - previous.interest : 0)),
      guideTotal: null,
      guideTotalSource: null,
      source: "estimativa" as const,
    }];
  });
}
export const isAutomaticDebit = (row: ParcelamentoRow) => row.agency === "RFB" && /D[ÉE]B\s+AUTOM[ÁA]TICO/i.test(row.status);
// SC emite duas guias do mesmo parcelamento no mesmo PDF e registra um único pagamento.
export function scCombinedRows(row: ParcelamentoRow, rows: ParcelamentoRow[]): ParcelamentoRow[] {
  if (row.agency !== "SEFAZ SC") return [row];
  const pair = rows.filter((other) => other.agency === row.agency && other.month === row.month && other.branch === row.branch && other.reference === row.reference && other.installment === row.installment);
  return pair.length === 2 ? pair.sort((a, b) => b.principal - a.principal || a.id.localeCompare(b.id)) : [row];
}
// Cada filial faz um único lançamento financeiro por mês, mesmo com várias guias.
export function financialRows(row: ParcelamentoRow, rows: ParcelamentoRow[]): ParcelamentoRow[] {
  return rows.filter((other) => other.month === row.month && other.agency === row.agency && other.branch === row.branch && !isAutomaticDebit(other))
    .sort((a, b) => a.reference.localeCompare(b.reference, "pt-BR") || b.principal - a.principal || a.id.localeCompare(b.id));
}
export function parcelamentoAttachmentFor(attachments: ParcelamentoAttachment[], row: ParcelamentoRow, rows: ParcelamentoRow[], kind: "guide" | "finance") {
  const group = kind === "guide" ? scCombinedRows(row, rows) : financialRows(row, rows);
  return group.map((item) => attachmentFor(attachments, item.id, kind)).find(Boolean);
}
export function filialGuideTotal(group: ParcelamentoRow[], attachments: ParcelamentoAttachment[], rows: ParcelamentoRow[]): number | null {
  if (!group.length || group.some((item) => item.guideTotal == null || !parcelamentoAttachmentFor(attachments, item, rows, "guide"))) return null;
  return group.reduce((sum, item) => sum + item.guideTotal!, 0);
}
export function parcelamentoDocumentationComplete(row: ParcelamentoRow, attachments: ParcelamentoAttachment[], rows: ParcelamentoRow[] = [row], closedMonths: string[] = []): boolean {
  return isClosedParcelamentoMonth(row.month, closedMonths) || isAutomaticDebit(row) || Boolean(row.guideTotal != null && parcelamentoAttachmentFor(attachments, row, rows, "guide") && parcelamentoAttachmentFor(attachments, row, rows, "finance"));
}

export function parcelamentoTotal(row: ParcelamentoRow): number { return row.guideTotal ?? row.principal + row.interest + row.fine; }
export function attachmentFor(attachments: ParcelamentoAttachment[], rowId: string, kind: "guide" | "finance") {
  return attachments.find((attachment) => attachment.rowId === rowId && attachment.kind === kind);
}

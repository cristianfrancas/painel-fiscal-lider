export type Cancellation = {
  status: string;
  filial: string;
  nomeFilial: string;
  filialExibicao: string;
  documento: string;
  serie: string;
  dataEntrada: string | null;
  dataEmissao: string | null;
  dataCancelamento: string | null;
  mes: string;
  cliente: string;
  loja: string;
  uf: string;
  cfops: string;
  qtdItens: number;
  quantidade: number;
  valorCancelado: number;
  baseIcms: number;
  valorIcms: number;
  valorIpi: number;
  valorPis: number;
  valorCofins: number;
  valorCsll: number;
  valorTotalItens: number;
  observacao: string;
  chave: string;
  chaveNfe?: string;
  codigosItens?: string[];
  itensDetalhe?: SftItem[];
};

export type SftItem = {
  numero: string;
  codigo: string;
};

export type QueryRecord = Pick<
  Cancellation,
  "chave" | "filial" | "nomeFilial" | "documento" | "serie" |
  "dataEmissao" | "dataCancelamento" | "cliente" | "qtdItens" | "valorCancelado" |
  "chaveNfe" | "codigosItens" | "itensDetalhe"
>;

export function isActiveCancellation(record: Cancellation): boolean {
  return record.status.trim().toLocaleLowerCase("pt-BR") !== "não";
}

export type CubeCell = {
  mes: string;
  filial: string;
  documentos: number;
  itens: number;
  valor: number;
};

export type PublicData = {
  branches: { code: string; name: string }[];
  months: string[];
  cells: CubeCell[];
  lastDataDate: string | null;
};

export function makePublicData(
  records: Cancellation[],
  branchNames: Record<string, string>,
): PublicData {
  const cells = new Map<string, CubeCell>();
  let lastDataDate: string | null = null;
  for (const record of records) {
    if (!isActiveCancellation(record)) continue;
    if (!record.mes || !record.filial) continue;
    const key = record.mes + "|" + record.filial;
    const cell = cells.get(key) ?? {
      mes: record.mes,
      filial: record.filial,
      documentos: 0,
      itens: 0,
      valor: 0,
    };
    cell.documentos += 1;
    cell.itens += Number(record.qtdItens) || 0;
    cell.valor += Number(record.valorCancelado) || 0;
    cells.set(key, cell);
    if (record.dataCancelamento && (!lastDataDate || record.dataCancelamento > lastDataDate)) {
      lastDataDate = record.dataCancelamento;
    }
  }
  const branches = Object.entries(branchNames)
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.code.localeCompare(b.code));
  const months = [...new Set([...cells.values()].map((cell) => cell.mes))].sort();
  return {
    branches,
    months,
    cells: [...cells.values()].map((cell) => ({
      ...cell,
      valor: Math.round(cell.valor * 100) / 100,
    })),
    lastDataDate,
  };
}

export const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
export const integer = new Intl.NumberFormat("pt-BR");

export function monthLabel(value: string): string {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export function dateLabel(value: string | null): string {
  if (!value) return "—";
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

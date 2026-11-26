import type { QueryRecord } from "@/lib/dashboard";

export type QueryItemRow = {
  key: string;
  numero: string | null;
  codigo: string | null;
};

export type QueryGroup = {
  record: QueryRecord;
  rows: QueryItemRow[];
};

export type QueryFilters = {
  branch: string;
  startDate: string;
  endDate: string;
  item: string;
  nf: string;
};

function itemRows(record: QueryRecord): QueryItemRow[] {
  if (record.itensDetalhe?.length) {
    return record.itensDetalhe.map((item, index) => ({
      key: `${record.chave}|${index}`,
      numero: item.numero || null,
      codigo: item.codigo || null,
    }));
  }
  if (record.codigosItens?.length) {
    return record.codigosItens.map((codigo, index) => ({
      key: `${record.chave}|${index}`,
      numero: null,
      codigo,
    }));
  }
  return [{ key: `${record.chave}|0`, numero: null, codigo: null }];
}

export function makeQueryGroups(records: QueryRecord[], filters: QueryFilters): QueryGroup[] {
  const item = filters.item.trim().toLowerCase();
  const nf = filters.nf.trim().toLowerCase();
  return records
    .filter((record) =>
      (filters.branch === "all" || record.filial === filters.branch) &&
      (!filters.startDate || Boolean(record.dataCancelamento && record.dataCancelamento >= filters.startDate)) &&
      (!filters.endDate || Boolean(record.dataCancelamento && record.dataCancelamento <= filters.endDate)) &&
      (!nf || record.documento.toLowerCase().includes(nf)),
    )
    .map((record) => ({
      record,
      rows: itemRows(record).filter((row) => !item || Boolean(row.codigo?.toLowerCase().includes(item))),
    }))
    .filter((group) => group.rows.length > 0)
    .sort((a, b) =>
      (b.record.dataCancelamento ?? "").localeCompare(a.record.dataCancelamento ?? "") ||
      a.record.chave.localeCompare(b.record.chave));
}

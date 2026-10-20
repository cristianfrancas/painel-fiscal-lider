export type SeriesRLine = {
  id: string;
  month: string;
  filial: string;
  dataEntrada: string | null;
  dataEmissao: string | null;
  dataCancelamento: string | null;
  documento: string;
  serie: string;
  cliente: string;
  cfop: string;
  item: string;
  produto: string;
  icms: number;
};

export type ModalityError = {
  key: string;
  month: string;
  filial: string;
  documento: string;
  serie: string;
  dataEntrada: string | null;
  dataEmissao: string | null;
  cliente: string;
  cfops: string[];
  lines: number;
  icms: number;
  icmsAbsolute: number;
};

function documentKey(line: SeriesRLine): string {
  return `${line.month}|${line.filial}|R|${line.documento}`;
}

// Um alerta por NF; qualquer data de cancelamento exclui o documento inteiro do alerta.
export function consolidateModalityErrors(lines: SeriesRLine[]): ModalityError[] {
  const canceledDocuments = new Set(lines.filter((line) =>
    line.serie.toUpperCase() === "R" && Boolean(line.dataCancelamento?.trim()),
  ).map(documentKey));
  const documents = new Map<string, ModalityError & { cfopSet: Set<string> }>();
  for (const line of lines) {
    if (line.serie.toUpperCase() !== "R" || line.icms === 0) continue;
    const key = documentKey(line);
    if (canceledDocuments.has(key)) continue;
    const current = documents.get(key) ?? {
      key, month: line.month, filial: line.filial, documento: line.documento, serie: "R",
      dataEntrada: line.dataEntrada, dataEmissao: line.dataEmissao, cliente: line.cliente,
      cfops: [], cfopSet: new Set<string>(), lines: 0, icms: 0, icmsAbsolute: 0,
    };
    current.lines += 1;
    current.icms += line.icms;
    current.icmsAbsolute += Math.abs(line.icms);
    if (line.cfop) current.cfopSet.add(line.cfop);
    documents.set(key, current);
  }
  return [...documents.values()].map(({ cfopSet, ...document }) => ({
    ...document, cfops: [...cfopSet].sort(),
  })).sort((a, b) => b.month.localeCompare(a.month) || a.filial.localeCompare(b.filial) || a.documento.localeCompare(b.documento));
}

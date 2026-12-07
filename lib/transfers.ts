import type { FiscalLine } from "@/lib/parse-unified-sft";

export type TransferDirection = "out" | "in";
export type TransferStatus = "Concluída" | "Em trânsito" | "Pendente" | "Divergente";
export type TransferBranch = { code: string; cnpj: string; city: string; uf: string; ie: string; active: boolean };
export type TransferCfops = { outgoing: string[]; incoming: string[] };
export type TransferItem = { id: string; sourceRow: number; cfop: string; item: string; amount: number; dataEntrada: string; dataEmissao: string | null };
export type TransferDocument = {
  month: string; filial: string; direction: TransferDirection; documento: string; serie: string;
  chaveNfe: string; keyIssue: string | null; dataEmissao: string | null; dataSaida: string | null; dataEntrada: string;
  amount: number; cfops: string[]; transferCfops: string[]; items: TransferItem[];
};
export type TransferResult = {
  id: string; chaveNfe: string; documento: string; serie: string; dataEmissao: string | null;
  keyRecoveredFromEntry: boolean;
  dataSaida: string | null; dataEntrada: string | null; origin: string; destination: string | null;
  originUf: string; destinationUf: string | null; amount: number; entryAmount: number | null;
  cfopsOut: string[]; cfopsIn: string[]; daysElapsed: number | null; status: TransferStatus;
  reason: string; output: TransferDocument; input: TransferDocument | null; matches: TransferDocument[];
};

export const DEFAULT_TRANSFER_CFOPS: TransferCfops = {
  outgoing: ["5151", "5152", "6151", "6152"],
  incoming: ["1151", "1152", "2151", "2152"],
};

export const DEFAULT_TRANSFER_BRANCHES: TransferBranch[] = [
  { code: "0101", cnpj: "21615084000148", city: "Curitiba", uf: "PR", ie: "9094553404", active: true },
  { code: "0102", cnpj: "21615084000229", city: "Porto Alegre", uf: "RS", ie: "0963911600", active: true },
  { code: "0103", cnpj: "21615084000300", city: "Joinville", uf: "SC", ie: "261881523", active: true },
  { code: "0104", cnpj: "21615084000490", city: "Cascavel", uf: "PR", ie: "9097516674", active: true },
  { code: "0105", cnpj: "21615084000571", city: "Itajaí", uf: "SC", ie: "262123770", active: true },
  { code: "0106", cnpj: "21615084000652", city: "Campo Grande", uf: "MS", ie: "284894389", active: true },
  { code: "0107", cnpj: "21615084000733", city: "Ponta Grossa", uf: "PR", ie: "9103563051", active: true },
  { code: "0108", cnpj: "21615084000814", city: "Curitiba", uf: "PR", ie: "9103809905", active: true },
  { code: "0109", cnpj: "21615084000903", city: "Tubarão", uf: "SC", ie: "263725588", active: true },
  { code: "0110", cnpj: "21615084001039", city: "São Paulo", uf: "SP", ie: "158179101115", active: true },
  { code: "0111", cnpj: "21615084001110", city: "Florianópolis", uf: "SC", ie: "264196368", active: true },
  { code: "0112", cnpj: "21615084001209", city: "Londrina", uf: "PR", ie: "9126709614", active: true },
];

export function normalizeCfop(value: string): string { return value.replace(/\D/g, ""); }
export function validNfeKey(value: string): boolean { return /^\d{44}$/.test(value.trim()); }
export function canFetchTransferDanfe(result: TransferResult): boolean {
  return result.status !== "Concluída" && (validNfeKey(result.chaveNfe) ||
    /^\d{1,12}$/.test(result.documento) && /^\d{1,3}$/.test(result.serie));
}
export function documentIdentity(filial: string, serie: string, documento: string): string {
  const number = documento.replace(/^0+(?=\d)/, "");
  return `${filial}|${serie.replace(/^0+(?=\d)/, "").toUpperCase()}|${number}`;
}

export function datedDocumentIdentity(filial: string, serie: string, documento: string, emission: string | null): string | null {
  return emission ? `${documentIdentity(filial, serie, documento)}|${emission}` : null;
}

export function transferExclusionKey(doc: TransferDocument): string {
  return `${documentIdentity(doc.filial, doc.serie, doc.documento)}|${doc.dataEmissao ?? doc.month}`;
}

export function visibleTransferDocuments(documents: TransferDocument[], excluded: ReadonlySet<string>): TransferDocument[] {
  return documents.filter((doc) => doc.direction === "in" || !excluded.has(transferExclusionKey(doc)));
}

export function consolidateTransferDocuments(lines: FiscalLine[], cfops: TransferCfops, branches: TransferBranch[] = []): TransferDocument[] {
  const outgoing = new Set(cfops.outgoing.map(normalizeCfop));
  const incoming = new Set(cfops.incoming.map(normalizeCfop));
  const companyCnpjs = new Set(branches.map((branch) => branch.cnpj));
  const groups = new Map<string, FiscalLine[]>();
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    const direction: TransferDirection = line.direction === "Saídas" ? "out" : "in";
    const key = `${line.month}|${line.filial}|${direction}|${line.serie}|${line.documento}`;
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  const docs: TransferDocument[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    const direction: TransferDirection = first.direction === "Saídas" ? "out" : "in";
    const selected = direction === "out" ? outgoing : incoming;
    const keys = [...new Set(group.map((line) => line.chaveNfe.trim()).filter(Boolean))];
    const ownCompanyEntry = direction === "in" && keys.some((key) => validNfeKey(key) && companyCnpjs.has(key.slice(6, 20)));
    const transferCfops = [...new Set(group.map((line) => normalizeCfop(line.cfop)).filter((code) => ownCompanyEntry || selected.has(code)))].sort();
    if (!transferCfops.length) continue;
    const emissionDates = [...new Set(group.map((line) => line.dataEmissao).filter((value): value is string => Boolean(value)))];
    const exitDates = [...new Set(group.map((line) => line.dataSaida).filter((value): value is string => Boolean(value)))];
    const entryDates = [...new Set(group.map((line) => line.dataEntrada))];
    const keyIssue = keys.length > 1 ? "Itens da nota têm chaves NF-e diferentes." : null;
    docs.push({
      month: first.month, filial: first.filial, direction, documento: first.documento, serie: first.serie,
      chaveNfe: keys[0] ?? "", keyIssue: keyIssue ?? (emissionDates.length > 1 ? "Itens da nota têm datas de emissão diferentes." : exitDates.length > 1 ? "Itens da nota têm datas de saída diferentes." : null),
      dataEmissao: emissionDates[0] ?? null, dataSaida: exitDates[0] ?? null, dataEntrada: entryDates.sort()[0],
      amount: group.reduce((sum, line) => sum + line.accounting, 0),
      cfops: [...new Set(group.map((line) => normalizeCfop(line.cfop)))].sort(), transferCfops,
      items: group.map((line) => ({ id: line.id, sourceRow: line.sourceRow, cfop: normalizeCfop(line.cfop), item: line.item, amount: line.accounting, dataEntrada: line.dataEntrada, dataEmissao: line.dataEmissao })),
    });
  }
  return docs;
}

function daysBetween(start: string, end: string): number {
  return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

function sameSet(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function compatibleCfops(output: TransferDocument, input: TransferDocument, origin: TransferBranch, destination: TransferBranch): boolean {
  const interstate = origin.uf !== destination.uf;
  const expectedOutPrefix = interstate ? "6" : "5";
  const expectedInPrefix = interstate ? "2" : "1";
  const out = output.transferCfops.filter((code) => code.startsWith(expectedOutPrefix)).map((code) => code.slice(1)).sort();
  const incoming = input.transferCfops.filter((code) => code.startsWith(expectedInPrefix)).map((code) => code.slice(1)).sort();
  return out.length === output.transferCfops.length && incoming.length === input.transferCfops.length && sameSet(out, incoming);
}

function nfeIdentity(cnpj: string, serie: string, documento: string, emission: string | null): string | null {
  if (!emission || !/^\d{4}-\d{2}-\d{2}$/.test(emission)) return null;
  const seriesNumber = Number(serie);
  const invoiceNumber = Number(documento);
  if (!Number.isSafeInteger(seriesNumber) || !Number.isSafeInteger(invoiceNumber)) return null;
  return `${cnpj}|${seriesNumber}|${invoiceNumber}|${emission.slice(2, 4)}${emission.slice(5, 7)}`;
}

function nfeIdentityFromKey(key: string): string {
  return `${key.slice(6, 20)}|${Number(key.slice(22, 25))}|${Number(key.slice(25, 34))}|${key.slice(2, 6)}`;
}

export function reconcileTransfers(
  documents: TransferDocument[], branches: TransferBranch[], canceledKeys: string[], canceledDocuments: string[], today: string,
): TransferResult[] {
  const active = new Map(branches.filter((branch) => branch.active).map((branch) => [branch.code, branch]));
  const canceledKeySet = new Set(canceledKeys.filter(validNfeKey));
  const canceledDocSet = new Set(canceledDocuments);
  const eligible = documents.filter((doc) => active.has(doc.filial) && !canceledKeySet.has(doc.chaveNfe) &&
    !canceledDocSet.has(datedDocumentIdentity(doc.filial, doc.serie, doc.documento, doc.dataEmissao) ?? ""));
  const byIdentity = new Map<string, TransferDocument>();
  for (const doc of eligible) {
    const identity = `${doc.direction}|${doc.filial}|${validNfeKey(doc.chaveNfe) ? doc.chaveNfe : `${doc.month}|${documentIdentity(doc.filial, doc.serie, doc.documento)}`}`;
    const old = byIdentity.get(identity);
    if (!old || doc.items.length > old.items.length) byIdentity.set(identity, doc);
  }
  const collapsed = [...byIdentity.values()];
  const entries = new Map<string, TransferDocument[]>();
  const entryKeysByIdentity = new Map<string, Set<string>>();
  for (const doc of collapsed.filter((item) => item.direction === "in" && validNfeKey(item.chaveNfe))) {
    const group = entries.get(doc.chaveNfe) ?? [];
    group.push(doc);
    entries.set(doc.chaveNfe, group);
    const identity = nfeIdentityFromKey(doc.chaveNfe);
    const keys = entryKeysByIdentity.get(identity) ?? new Set<string>();
    keys.add(doc.chaveNfe);
    entryKeysByIdentity.set(identity, keys);
  }
  return collapsed.filter((doc) => doc.direction === "out").map((output) => {
    const origin = active.get(output.filial)!;
    const identity = !output.chaveNfe && !output.keyIssue ? nfeIdentity(origin.cnpj, output.serie, output.documento, output.dataEmissao) : null;
    const candidateKeys = identity ? [...(entryKeysByIdentity.get(identity) ?? [])] : [];
    const keyRecoveredFromEntry = !output.chaveNfe && candidateKeys.length === 1;
    const resolvedKey = keyRecoveredFromEntry ? candidateKeys[0] : output.chaveNfe;
    const possible = validNfeKey(resolvedKey) ? entries.get(resolvedKey) ?? [] : [];
    const other = possible.filter((item) => item.filial !== output.filial);
    const input = other.length === 1 ? other[0] : null;
    const destination = input ? active.get(input.filial)! : null;
    const outDate = output.dataSaida ?? output.dataEmissao;
    const elapsed = outDate ? daysBetween(outDate, today) : null;
    let status: TransferStatus;
    let reason: string;
    if (output.keyIssue) { status = "Divergente"; reason = output.keyIssue; }
    else if (candidateKeys.length > 1) { status = "Divergente"; reason = "Mais de uma chave de entrada corresponde ao CNPJ, série, número e mês da saída; conciliação ambígua."; }
    else if (!validNfeKey(resolvedKey)) { status = "Divergente"; reason = "Chave NF-e ausente ou inválida na saída e sem chave única correspondente na entrada da base disponível."; }
    else if (resolvedKey.slice(6, 20) !== origin.cnpj) { status = "Divergente"; reason = "CNPJ emitente da chave NF-e não corresponde à filial de saída."; }
    else if (Number(resolvedKey.slice(22, 25)) !== Number(output.serie) || Number(resolvedKey.slice(25, 34)) !== Number(output.documento)) {
      status = "Divergente"; reason = "Série ou número da nota diverge da chave NF-e.";
    }
    else if (elapsed === null || !Number.isFinite(elapsed) || elapsed < 0) { status = "Divergente"; reason = "Data de saída/emissão ausente ou posterior à data atual."; }
    else if (other.length > 1) { status = "Divergente"; reason = "A mesma chave foi escriturada como entrada em mais de uma filial."; }
    else if (possible.length && !other.length) { status = "Divergente"; reason = "Entrada com a mesma chave localizada apenas na própria filial emitente."; }
    else if (!input || !destination) {
      status = elapsed <= 5 ? "Em trânsito" : "Pendente";
      reason = "Entrada não localizada em outra filial na base SFT disponível.";
    }
    else if (input.keyIssue || input.chaveNfe !== resolvedKey) { status = "Divergente"; reason = "Identificação da chave NF-e diverge nos itens da entrada."; }
    else if (documentIdentity(input.filial, input.serie, input.documento).split("|").slice(1).join("|") !==
      documentIdentity(output.filial, output.serie, output.documento).split("|").slice(1).join("|")) {
      status = "Divergente"; reason = "Número ou série da entrada não corresponde à saída.";
    }
    else if (!compatibleCfops(output, input, origin, destination)) { status = "Divergente";
      reason = `CFOPs incompatíveis com a transferência entre as UFs: saída ${output.transferCfops.join(", ")}; entrada ${input.transferCfops.join(", ")}.`; }
    else if (input.amount !== output.amount) { status = "Divergente"; reason = "Valor contábil da entrada difere do valor da saída."; }
    else if (input.dataEntrada < outDate!) { status = "Divergente"; reason = "Data de entrada anterior à saída da nota."; }
    else { status = "Concluída"; reason = keyRecoveredFromEntry
      ? "Chave obtida da entrada: CNPJ da origem, série, NF, mês, filiais, CFOPs e valores conciliados. A chave está vazia na saída da SFT."
      : "Chave, filiais, CFOPs e valores conciliados."; }
    return {
      id: `${output.filial}|${resolvedKey || `${output.serie}|${output.documento}|${output.month}`}`,
      chaveNfe: resolvedKey, keyRecoveredFromEntry, documento: output.documento, serie: output.serie,
      dataEmissao: output.dataEmissao, dataSaida: outDate, dataEntrada: input?.dataEntrada ?? null,
      origin: output.filial, destination: input?.filial ?? (other.length > 1 ? other.map((item) => item.filial).join(", ") : null),
      originUf: origin.uf, destinationUf: destination?.uf ?? null, amount: output.amount, entryAmount: input?.amount ?? null,
      cfopsOut: output.transferCfops, cfopsIn: input?.transferCfops ?? [], daysElapsed: elapsed, status, reason, output, input, matches: possible,
    };
  }).sort((a, b) => (b.dataEmissao ?? "").localeCompare(a.dataEmissao ?? "") || a.id.localeCompare(b.id));
}

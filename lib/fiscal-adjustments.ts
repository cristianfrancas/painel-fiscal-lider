export type FiscalAdjustmentBranch = {
  code: string;
  name: string;
  entradas: number;
  saidas: number;
  resultado: number | null;
};

export type FiscalAdjustmentRow = FiscalAdjustmentBranch & {
  resultado: number;
  payableShare: number;
  simulatedResult: number;
  adjustment: number;
  weightPercent: number;
};

export type FiscalAdjustmentTransfer = {
  source: FiscalAdjustmentRow;
  destination: FiscalAdjustmentRow;
  amount: number;
};

export type FiscalAdjustmentSimulation =
  | { status: "blocked"; reason: string }
  | {
      status: "simulated";
      sources: FiscalAdjustmentRow[];
      rows: FiscalAdjustmentRow[];
      consolidatedResult: number;
      totalPayable: number;
      outgoingAdjustment: number;
      beyondAvailableCredit: number;
      transfers: FiscalAdjustmentTransfer[];
      reverseAdjustments: FiscalAdjustmentRow[];
    };

function proportionalPayables(totalPayable: number, rows: FiscalAdjustmentBranch[]): number[] {
  // One cent per branch keeps every simulated result payable; distribute the remainder
  // by outgoing accounting value, with deterministic cent-level rounding.
  const remainder = BigInt(totalPayable - rows.length);
  const revenue = rows.map((row) => BigInt(row.saidas));
  const totalRevenue = revenue.reduce((sum, value) => sum + value, BigInt(0));
  const shares = revenue.map((value) => BigInt(1) + (remainder * value) / totalRevenue);
  let undistributed = BigInt(totalPayable) - shares.reduce((sum, value) => sum + value, BigInt(0));
  const order = rows.map((row, index) => ({
    index,
    fraction: (remainder * revenue[index]) % totalRevenue,
    code: row.code,
  })).sort((a, b) => a.fraction === b.fraction ? a.code.localeCompare(b.code) : a.fraction > b.fraction ? -1 : 1);
  for (const item of order) {
    if (undistributed === BigInt(0)) break;
    shares[item.index] += BigInt(1);
    undistributed -= BigInt(1);
  }
  return shares.map(Number);
}

function allocateCents(total: number, weights: number[], codes: string[]): number[] {
  const sum = weights.reduce((value, weight) => value + weight, 0);
  if (total === 0) return weights.map(() => 0);
  const totalBig = BigInt(total);
  const sumBig = BigInt(sum);
  const shares = weights.map((weight) => Number(totalBig * BigInt(weight) / sumBig));
  let remainder = total - shares.reduce((value, share) => value + share, 0);
  const order = weights.map((weight, index) => ({
    index, fraction: totalBig * BigInt(weight) % sumBig, code: codes[index],
  })).sort((a, b) => a.fraction === b.fraction ? a.code.localeCompare(b.code) : a.fraction > b.fraction ? -1 : 1);
  for (const item of order) {
    if (!remainder) break;
    shares[item.index] += 1;
    remainder -= 1;
  }
  return shares;
}

export function simulateFiscalAdjustments(branches: FiscalAdjustmentBranch[]): FiscalAdjustmentSimulation {
  if (!branches.length) return { status: "blocked", reason: "Não há filiais com movimento neste mês." };
  if (branches.some((branch) => branch.resultado === null)) return { status: "blocked", reason: "Informe o saldo anterior de todas as filiais antes de simular." };
  if (branches.some((branch) => !Number.isSafeInteger(branch.resultado) || !Number.isSafeInteger(branch.saidas) || branch.saidas <= 0)) {
    return { status: "blocked", reason: "Todas as filiais precisam ter faturamento de saídas positivo e valores válidos para o rateio proporcional." };
  }
  const complete = branches as Array<FiscalAdjustmentBranch & { resultado: number }>;
  const largestCredit = [...complete].filter((branch) => branch.resultado > 0)
    .sort((a, b) => b.resultado - a.resultado || a.code.localeCompare(b.code))[0];
  if (!largestCredit) return { status: "blocked", reason: "Nenhuma filial apresenta saldo credor para ser a origem da simulação." };
  const consolidatedResult = complete.reduce((sum, branch) => sum + branch.resultado, 0);
  if (!Number.isSafeInteger(consolidatedResult)) return { status: "blocked", reason: "O resultado consolidado excede o limite seguro de cálculo." };
  if (consolidatedResult >= 0) return { status: "blocked", reason: "O grupo apresenta saldo credor ou zero. Só um ajuste adicional, além de redistribuir crédito, poderia deixar todas as filiais a pagar." };
  const totalPayable = -consolidatedResult;
  if (totalPayable < complete.length) return { status: "blocked", reason: "O valor consolidado a pagar é menor que um centavo por filial; não é possível deixar todas a pagar." };
  const totalRevenue = complete.reduce((sum, branch) => sum + branch.saidas, 0);
  if (!Number.isSafeInteger(totalRevenue)) return { status: "blocked", reason: "O faturamento consolidado excede o limite seguro de cálculo." };
  const shares = proportionalPayables(totalPayable, complete);
  const rows: FiscalAdjustmentRow[] = complete.map((branch, index) => {
    const payableShare = shares[index];
    const simulatedResult = -payableShare;
    return { ...branch, payableShare, simulatedResult,
      adjustment: simulatedResult - branch.resultado,
      weightPercent: branch.saidas / totalRevenue * 100,
    };
  });
  const preferredSources = rows.filter((row) => (row.code === "0108" || row.code === "0112") && row.resultado > 0);
  const sources = (preferredSources.length ? preferredSources : rows.filter((row) => row.code === largestCredit.code))
    .sort((a, b) => a.code.localeCompare(b.code));
  const sourceCodes = new Set(sources.map((row) => row.code));
  const destinations = rows.filter((row) => !sourceCodes.has(row.code) && row.adjustment > 0);
  const remaining = destinations.map((row) => row.adjustment);
  const transfers: FiscalAdjustmentTransfer[] = [];
  for (const source of sources) {
    const amounts = allocateCents(-source.adjustment, remaining, destinations.map((row) => row.code));
    amounts.forEach((amount, index) => {
      if (amount > 0) transfers.push({ source, destination: destinations[index], amount });
      remaining[index] -= amount;
    });
  }
  const outgoingAdjustment = sources.reduce((sum, row) => sum - row.adjustment, 0);
  return {
    status: "simulated", sources, rows, consolidatedResult, totalPayable,
    outgoingAdjustment, beyondAvailableCredit: Math.max(0, outgoingAdjustment - sources.reduce((sum, row) => sum + row.resultado, 0)),
    transfers,
    reverseAdjustments: rows.filter((row) => !sourceCodes.has(row.code) && row.adjustment < 0),
  };
}

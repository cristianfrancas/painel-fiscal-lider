export type FiscalAdjustmentBranch = {
  code: string;
  name: string;
  entradas: number;
  saidas: number;
  resultado: number | null;
};

// Londrina fica fora somente desta simulação até nova orientação do administrador.
const PAUSED_BRANCH_CODES = new Set(["0112"]);

export function fiscalAdjustmentParticipants(branches: FiscalAdjustmentBranch[]): FiscalAdjustmentBranch[] {
  return branches.filter((branch) => !PAUSED_BRANCH_CODES.has(branch.code));
}

export type FiscalAdjustmentRow = FiscalAdjustmentBranch & {
  resultado: number;
  payableShare: number;
  simulatedResult: number;
  adjustment: number;
  weightPercent: number;
};

export type FiscalAdjustmentSimulation =
  | { status: "blocked"; reason: string }
  | {
      status: "simulated";
      source: FiscalAdjustmentRow;
      rows: FiscalAdjustmentRow[];
      consolidatedResult: number;
      totalPayable: number;
      outgoingAdjustment: number;
      beyondAvailableCredit: number;
      transfers: FiscalAdjustmentRow[];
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

export function simulateFiscalAdjustments(branches: FiscalAdjustmentBranch[]): FiscalAdjustmentSimulation {
  if (!branches.length) return { status: "blocked", reason: "Não há filiais com movimento neste mês." };
  if (branches.some((branch) => branch.resultado === null)) return { status: "blocked", reason: "Informe o saldo anterior de todas as filiais antes de simular." };
  if (branches.some((branch) => !Number.isSafeInteger(branch.resultado) || !Number.isSafeInteger(branch.saidas) || branch.saidas <= 0)) {
    return { status: "blocked", reason: "Todas as filiais precisam ter faturamento de saídas positivo e valores válidos para o rateio proporcional." };
  }
  const complete = branches as Array<FiscalAdjustmentBranch & { resultado: number }>;
  const source = [...complete].filter((branch) => branch.resultado > 0)
    .sort((a, b) => b.resultado - a.resultado || a.code.localeCompare(b.code))[0];
  if (!source) return { status: "blocked", reason: "Nenhuma filial apresenta saldo credor para ser a origem da simulação." };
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
  const sourceRow = rows.find((row) => row.code === source.code)!;
  const outgoingAdjustment = -sourceRow.adjustment;
  return {
    status: "simulated", source: sourceRow, rows, consolidatedResult, totalPayable,
    outgoingAdjustment, beyondAvailableCredit: Math.max(0, outgoingAdjustment - sourceRow.resultado),
    transfers: rows.filter((row) => row.code !== source.code && row.adjustment > 0),
    reverseAdjustments: rows.filter((row) => row.code !== source.code && row.adjustment < 0),
  };
}

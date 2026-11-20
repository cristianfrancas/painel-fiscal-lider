export const modalDestinationRates: Record<string, { rate: number; source: string }> = {
  PR: { rate: 19.5, source: "RICMS/PR, art. 14, V (Lei 21.850/2023)" },
  RS: { rate: 17, source: "RICMS/RS, Livro I, art. 27, X" },
  SC: { rate: 17, source: "RICMS/SC, art. 26, I" },
  SP: { rate: 18, source: "RICMS/SP, art. 52, I" },
};

export type DifalOrderItem = {
  item: string; productCode: string; description: string; cfop: string; tes: string;
  total: number; origin: string | null; ncm: string | null;
};

export type DifalLine = DifalOrderItem & {
  freight: number; base: number; interstateRate: number | null; destinationRate: number;
  difal: number | null; rateReason: string;
};

function cents(value: number): number { return Math.round(value * 100); }
function brl(value: number): number { return Math.round(value) / 100; }

export function interstateRate(originState: string, destinationState: string, productOrigin: string | null):
  { rate: number | null; reason: string } {
  if (!productOrigin || !/^[0-8]$/.test(productOrigin)) return { rate: null, reason: "Origem do produto indisponível na API." };
  if (["1", "2", "3", "8"].includes(productOrigin)) return { rate: 4, reason: "Mercadoria importada ou com conteúdo importado: referência de 4%." };
  const southSoutheast = new Set(["PR", "RS", "SC", "SP", "RJ", "MG"]);
  const northNortheastCenterWestAndEs = new Set(["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "PA", "PB", "PE", "PI", "RN", "RO", "RR", "SE", "TO"]);
  const rate = southSoutheast.has(originState) && northNortheastCenterWestAndEs.has(destinationState) ? 7 : 12;
  return { rate, reason: `Mercadoria nacional: referência interestadual de ${rate}%.` };
}

export function simulateDifal(originState: string, destinationState: string, items: DifalOrderItem[], freight: number):
  { lines: DifalLine[]; totalBase: number; totalDifal: number | null; warnings: string[] } {
  const destination = modalDestinationRates[destinationState];
  if (!originState || !destination || originState === destinationState || !items.length ||
    items.some((item) => !Number.isFinite(item.total) || item.total < 0) || !Number.isFinite(freight) || freight < 0) {
    throw new Error("Pedido ou destino indisponível para esta simulação.");
  }
  const merchandiseCents = items.reduce((sum, item) => sum + cents(item.total), 0);
  if (merchandiseCents <= 0) throw new Error("O pedido não tem valor de mercadorias positivo.");
  const freightCents = cents(freight);
  let allocatedFreight = 0;
  const warnings: string[] = [];
  const lines = items.map((item, index): DifalLine => {
    const itemCents = cents(item.total);
    const itemFreight = index === items.length - 1 ? freightCents - allocatedFreight :
      Math.round(freightCents * itemCents / merchandiseCents);
    allocatedFreight += itemFreight;
    const baseCents = itemCents + itemFreight;
    const interstate = interstateRate(originState, destinationState, item.origin);
    if (interstate.rate === null) warnings.push(`Item ${item.item}: origem do produto indisponível; DIFAL não calculado.`);
    if (item.cfop && !item.cfop.startsWith("6")) warnings.push(`Item ${item.item}: CFOP ${item.cfop} não indica saída interestadual.`);
    return { ...item, freight: brl(itemFreight), base: brl(baseCents),
      interstateRate: interstate.rate, destinationRate: destination.rate,
      difal: interstate.rate === null ? null : brl(Math.round(baseCents * (destination.rate - interstate.rate) / 100)),
      rateReason: interstate.reason };
  });
  return { lines, totalBase: brl(merchandiseCents + freightCents),
    totalDifal: lines.some((line) => line.difal === null) ? null : brl(lines.reduce((sum, line) => sum + cents(line.difal ?? 0), 0)),
    warnings };
}

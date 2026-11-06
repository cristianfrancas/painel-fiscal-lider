export type CrmRow = [
  filial: string, codigo: string, loja: string, cliente: string, razao: string,
  documento: string, vendedor: string, frete: number, total: number, totalComFrete: number,
];

export type CrmEntry = { mes: string; row: CrmRow };
export type CrmTab = "executivo" | "clientes" | "criterios-clientes" | "vendedores" | "ranking" |
  "individual" | "top-clientes" | "perdidos" | "recuperados" | "evolucao" | "risco" | "retencao" | "criterios" | "base";
export type CrmFilters = { de: string; ate: string; filial: string; vendedor: string; busca: string; pagina: number; tamanho: number; aba: CrmTab; riscoCurva?: string; riscoQueda?: number; riscoMinimo?: number };

export const CRM_TABS: { id: CrmTab; label: string }[] = [
  { id: "executivo", label: "Dashboard Executivo" },
  { id: "clientes", label: "Análise de Clientes" },
  { id: "criterios-clientes", label: "Critérios Clientes" },
  { id: "vendedores", label: "Dashboard Geral" },
  { id: "ranking", label: "Ranking Vendedores" },
  { id: "individual", label: "Painel Individual" },
  { id: "top-clientes", label: "Top Clientes" },
  { id: "perdidos", label: "Clientes Perdidos" },
  { id: "recuperados", label: "Clientes Recuperados" },
  { id: "risco", label: "Clientes em Risco" },
  { id: "evolucao", label: "Evolução Filial e Vendedor" },
  { id: "retencao", label: "Retenção" },
  { id: "criterios", label: "Critérios" },
  { id: "base", label: "Base de Dados" },
];

export const CRM_HEADERS = ["Filial", "Cod Cliente", "Loja", "Nom Cliente", "Razão Social", "CPF / CNPJ", "Mês Ref", "Vendedor", "Frete", "Total", "Total C/ Frete"];
export const CRM_CUSTOMER_CRITERIA = [
  ["ATIVO", "Compra em um dos últimos 3 meses da base", "Carteira com compra recente"],
  ["ATENÇÃO", "Última compra há 3 a 5 meses", "Requer contato comercial"],
  ["INATIVO", "Última compra há 6 meses ou mais", "Prioridade de recuperação"],
  ["Novo cliente", "Primeira compra registrada no ano selecionado", "Considera a primeira compra disponível na base"],
  ["Recuperado", "Retorno após 3 meses completos sem compra", "O painel conta retornos dos últimos 3 meses"],
  ["Curva A", "Acumulado até aproximadamente 80% do faturamento", "Maior prioridade"],
  ["Curva B", "Faixa seguinte até aproximadamente 95%", "Acompanhamento"],
  ["Curva C", "Demais clientes", "Manutenção de carteira"],
];
export const CRM_SELLER_CRITERIA = [
  ["Cliente perdido", "Última compra há 3 meses ou mais", "Atribuído ao vendedor de maior venda no mês da última compra"],
  ["Cliente recuperado", "Retorno após pelo menos 3 meses completos sem compras", "Atribuído ao vendedor de maior venda no mês do retorno"],
  ["Novo cliente", "Primeira compra registrada no ano selecionado", "Atribuído ao vendedor de maior venda no primeiro mês"],
  ["Média por linha", "Faturamento dividido pela quantidade de linhas da base", "O arquivo não informa NF nem pedido; linhas não equivalem necessariamente a pedidos"],
  ["Faturamento", "Soma da coluna Total C/ Frete", "Os filtros de período, filial e vendedor afetam todas as métricas"],
];

export function canonicalCrmSeller(value: string): string {
  const name = value.trim().replace(/\s+/g, " ").toLocaleUpperCase("pt-BR");
  if (name === "CRISTIANE PRETZEL" || name === "CRISTIANE PRESTZEL") return "CRISTIANE PRESTZEL";
  if (name === "LUIZ GUSTAVO") return "LUIZ GUSTAVO";
  return value;
}

const number = (value: number) => Number.isFinite(value) ? value : 0;
const idx = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(4, 6));
const monthFrom = (index: number) => `${Math.floor((index - 1) / 12)}${String((index - 1) % 12 + 1).padStart(2, "0")}`;
const currentBrazilMonth = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}${parts.find((part) => part.type === "month")?.value}`;
};
export const monthRange = (start: string, end: string) => {
  const months: string[] = [];
  for (let i = idx(start); i <= idx(end); i++) months.push(monthFrom(i));
  return months;
};
const documentKey = (row: CrmRow) => row[5].replace(/\D/g, "") || `${row[0]}|${row[1]}|${row[2]}`;
const searchText = (value: unknown, search: string) => String(value ?? "").toLocaleLowerCase("pt-BR").includes(search);

type Customer = {
  key: string; codigo: string; loja: string; cliente: string; razao: string; documento: string;
  filiais: Set<string>; vendedores: Set<string>; meses: Map<string, number>;
  vendedorMes: Map<string, Map<string, number>>; primeira: string; ultima: string;
  historico: number; periodo: number; pedidos: number;
};
type Seller = {
  vendedor: string; faturamento: number; clientes: Set<string>; pedidos: number;
  novos: number; perdidos: number; valorPerdido: number; recuperados: number; valorRecuperado: number;
};
type Recovery = { vendedor: string; documento: string; cliente: string; compraAnterior: string; retorno: string; mesesAusente: number; valor: number };

function topSeller(customer: Customer, month: string): string {
  return [...(customer.vendedorMes.get(month)?.entries() ?? [])]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR"))[0]?.[0] ?? "";
}

function page<T>(rows: T[], pageNumber: number, size: number) {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, pageNumber), pages);
  return { rows: rows.slice((current - 1) * size, current * size), total, pages, page: current };
}

export function analyzeCrm(entries: CrmEntry[], filters: CrmFilters) {
  entries = entries.map((entry) => {
    const name = canonicalCrmSeller(entry.row[6]);
    if (name === entry.row[6]) return entry;
    const row = [...entry.row] as CrmRow;
    row[6] = name;
    return { mes: entry.mes, row };
  });
  const allMonths = [...new Set(entries.map((entry) => entry.mes))].sort();
  const allBranches = [...new Set(entries.map((entry) => entry.row[0]))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const allSellers = [...new Set(entries.map((entry) => entry.row[6]))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  if (!allMonths.length) return { months: [], branches: [], sellers: [], latest: "", totals: null, table: page([], 1, filters.tamanho), trend: [], branchRanking: [], sellerRanking: [], customerRanking: [], comparison: null, insights: null };
  const de = allMonths.includes(filters.de) ? filters.de : allMonths[0];
  const ate = allMonths.includes(filters.ate) ? filters.ate : allMonths[allMonths.length - 1];
  const start = de <= ate ? de : ate;
  const end = de <= ate ? ate : de;
  const currentMonth = currentBrazilMonth();
  const partialMonth = end >= currentMonth ? end : null;
  const closedMonth = end >= currentMonth ? monthFrom(idx(currentMonth) - 1) : end;
  const scoped = entries.filter((entry) => entry.mes <= end && (!filters.filial || entry.row[0] === filters.filial) && (!filters.vendedor || entry.row[6] === filters.vendedor));
  const period = scoped.filter((entry) => entry.mes >= start);
  const customers = new Map<string, Customer>();
  const sellers = new Map<string, Seller>();
  const monthly = new Map<string, { faturamento: number; clientes: Set<string>; pedidos: number }>();
  const branches = new Map<string, number>();
  const branchMonthly = new Map<string, number>();
  const sellerMonthlyAll = new Map<string, number>();
  const branchSellerMonthly = new Map<string, number>();
  const branchSellerPairs = new Set<string>();
  const sellerClient = new Map<string, { vendedor: string; key: string; cliente: string; documento: string; faturamento: number }>();
  let periodRevenue = 0;

  for (const { mes, row } of scoped) {
    const key = documentKey(row);
    const amount = number(row[9]);
    let c = customers.get(key);
    if (!c) {
      c = { key, codigo: row[1], loja: row[2], cliente: row[3], razao: row[4], documento: row[5], filiais: new Set(), vendedores: new Set(), meses: new Map(), vendedorMes: new Map(), primeira: mes, ultima: mes, historico: 0, periodo: 0, pedidos: 0 };
      customers.set(key, c);
    }
    c.filiais.add(row[0]); c.vendedores.add(row[6]);
    c.meses.set(mes, (c.meses.get(mes) ?? 0) + amount);
    const byVendor = c.vendedorMes.get(mes) ?? new Map<string, number>();
    byVendor.set(row[6], (byVendor.get(row[6]) ?? 0) + amount);
    c.vendedorMes.set(mes, byVendor);
    c.primeira = mes < c.primeira ? mes : c.primeira;
    c.ultima = mes > c.ultima ? mes : c.ultima;
    c.historico += amount;
    const pair = `${row[0]}\u001f${row[6]}`;
    branchSellerPairs.add(pair);
    branchMonthly.set(`${row[0]}\u001f${mes}`, (branchMonthly.get(`${row[0]}\u001f${mes}`) ?? 0) + amount);
    sellerMonthlyAll.set(`${row[6]}\u001f${mes}`, (sellerMonthlyAll.get(`${row[6]}\u001f${mes}`) ?? 0) + amount);
    branchSellerMonthly.set(`${pair}\u001f${mes}`, (branchSellerMonthly.get(`${pair}\u001f${mes}`) ?? 0) + amount);
    if (mes < start) continue;
    c.periodo += amount; c.pedidos += 1; periodRevenue += amount;
    const monthlyRow = monthly.get(mes) ?? { faturamento: 0, clientes: new Set<string>(), pedidos: 0 };
    monthlyRow.faturamento += amount; monthlyRow.clientes.add(key); monthlyRow.pedidos++;
    monthly.set(mes, monthlyRow);
    branches.set(row[0], (branches.get(row[0]) ?? 0) + amount);
    const s = sellers.get(row[6]) ?? { vendedor: row[6], faturamento: 0, clientes: new Set<string>(), pedidos: 0, novos: 0, perdidos: 0, valorPerdido: 0, recuperados: 0, valorRecuperado: 0 };
    s.faturamento += amount; s.clientes.add(key); s.pedidos++;
    sellers.set(row[6], s);
    const scKey = `${row[6]}|${key}`;
    const sc = sellerClient.get(scKey) ?? { vendedor: row[6], key, cliente: row[4] || row[3], documento: row[5], faturamento: 0 };
    sc.faturamento += amount; sellerClient.set(scKey, sc);
  }

  const selectedMonths = monthRange(start, end);
  const rankedCustomers = [...customers.values()].sort((a, b) => b.historico - a.historico || a.cliente.localeCompare(b.cliente, "pt-BR"));
  const grandHistorical = rankedCustomers.reduce((sum, c) => sum + c.historico, 0);
  const abc = new Map<string, string>();
  let cumulative = 0;
  for (const c of rankedCustomers) {
    const before = grandHistorical ? cumulative / grandHistorical : 1;
    abc.set(c.key, before < .8 ? "A" : before < .95 ? "B" : "C");
    cumulative += c.historico;
  }
  const lost: { vendedor: string; documento: string; cliente: string; ultima: string; mesesSemComprar: number; ultimaCompra: number; historico: number }[] = [];
  const recoveries: Recovery[] = [];
  const statusCount = { ativos: 0, atencao: 0, inativos: 0, novos: 0, recuperados: 0 };
  const recentRecoveryKeys = new Set<string>();
  for (const c of customers.values()) {
    const since = idx(end) - idx(c.ultima);
    if (since <= 2) statusCount.ativos++;
    else if (since <= 5) statusCount.atencao++;
    else statusCount.inativos++;
    if (c.primeira.slice(0, 4) === end.slice(0, 4)) {
      statusCount.novos++;
      const seller = sellers.get(topSeller(c, c.primeira));
      if (seller) seller.novos++;
    }
    if (since >= 3) {
      const last = c.meses.get(c.ultima) ?? 0;
      const seller = topSeller(c, c.ultima);
      lost.push({ vendedor: seller, documento: c.documento, cliente: c.razao || c.cliente, ultima: c.ultima, mesesSemComprar: since, ultimaCompra: last, historico: c.historico });
      if (sellers.has(seller)) { sellers.get(seller)!.perdidos++; sellers.get(seller)!.valorPerdido += c.historico; }
    }
    const purchased = [...c.meses.keys()].sort();
    for (let i = 1; i < purchased.length; i++) {
      const absence = idx(purchased[i]) - idx(purchased[i - 1]) - 1;
      if (absence < 3 || purchased[i] < start) continue;
      const sellerName = topSeller(c, purchased[i]);
      const value = c.meses.get(purchased[i]) ?? 0;
      recoveries.push({ vendedor: sellerName, documento: c.documento, cliente: c.razao || c.cliente, compraAnterior: purchased[i - 1], retorno: purchased[i], mesesAusente: absence, valor: value });
      if (idx(end) - idx(purchased[i]) <= 2) recentRecoveryKeys.add(c.key);
      const seller = sellers.get(sellerName);
      if (seller) { seller.recuperados++; seller.valorRecuperado += value; }
    }
  }
  statusCount.recuperados = recentRecoveryKeys.size;

  const sellerRanking = [...sellers.values()].sort((a, b) => b.faturamento - a.faturamento || a.vendedor.localeCompare(b.vendedor, "pt-BR"))
    .map((s, index) => ({ posicao: index + 1, vendedor: s.vendedor, faturamento: s.faturamento, clientes: s.clientes.size, pedidos: s.pedidos, ticketMedio: s.pedidos ? s.faturamento / s.pedidos : 0, vendaCliente: s.clientes.size ? s.faturamento / s.clientes.size : 0, novos: s.novos, perdidos: s.perdidos, valorPerdido: s.valorPerdido, recuperados: s.recuperados, valorRecuperado: s.valorRecuperado, participacao: periodRevenue ? s.faturamento / periodRevenue : 0 }));
  const compareYear = Number(closedMonth.slice(0, 4));
  const compareMonths = Number(closedMonth.slice(4, 6));
  const customerRanking = rankedCustomers.map((c, index) => {
    const yearTotal = (year: number) => [...c.meses].filter(([m]) => m.startsWith(String(year))).reduce((s, [,v]) => s+v, 0);
    const yearToDate = (year: number) => [...c.meses].filter(([m]) => Number(m.slice(0, 4)) === year && Number(m.slice(4)) <= compareMonths).reduce((s, [,v]) => s+v, 0);
    const anterior = yearToDate(compareYear - 1), atual = yearToDate(compareYear);
    return { posicao: index + 1, codigo: c.codigo, loja: c.loja, cliente: c.cliente, razao: c.razao, documento: c.documento, filiais: [...c.filiais].sort().join(" | "), vendedores: [...c.vendedores].sort().join(" | "), meses: Object.fromEntries(selectedMonths.map((month) => [month, c.meses.get(month) ?? 0])), total2024: yearTotal(2024), total2025: yearTotal(2025), total2026: yearTotal(2026), comparativoAnterior: anterior, comparativoAtual: atual, diferenca: atual - anterior, crescimento: anterior ? atual / anterior - 1 : null, totalGeral: c.historico, mediaMensal: c.historico / monthRange(allMonths[0], end).length, primeira: c.primeira, ultima: c.ultima, status: idx(end) - idx(c.ultima) <= 2 ? "ATIVO" : idx(end) - idx(c.ultima) <= 5 ? "ATENÇÃO" : "INATIVO", curva: abc.get(c.key), participacao: grandHistorical ? c.historico / grandHistorical : 0 };
  });
  const topBySeller = new Map<string, typeof sellerClient extends Map<string, infer V> ? V[] : never>();
  for (const record of sellerClient.values()) {
    const rows = topBySeller.get(record.vendedor) ?? [];
    rows.push(record);
    topBySeller.set(record.vendedor, rows);
  }
  const topClients = [...topBySeller.entries()].sort(([a], [b]) => a.localeCompare(b, "pt-BR"))
    .flatMap(([, rows]) => rows.sort((a, b) => b.faturamento - a.faturamento || a.cliente.localeCompare(b.cliente, "pt-BR"))
      .slice(0, 10).map((record, index) => ({ ...record, posicao: index + 1 })));
  const filteredSearch = filters.busca.trim().toLocaleLowerCase("pt-BR");
  const matches = (record: Record<string, unknown>) => !filteredSearch || Object.values(record).some((value) => searchText(value, filteredSearch));
  const trend = selectedMonths.map((mes) => ({ mes, faturamento: monthly.get(mes)?.faturamento ?? 0, clientes: monthly.get(mes)?.clientes.size ?? 0, pedidos: monthly.get(mes)?.pedidos ?? 0 }));
  const branchRanking = [...branches].map(([filial, faturamento]) => ({ filial, faturamento })).sort((a, b) => b.faturamento - a.faturamento);
  const periodCustomers = new Set(period.map(({ row }) => documentKey(row))).size;
  const compareRevenue = (year: number) => scoped.reduce((sum, entry) => sum + (Number(entry.mes.slice(0, 4)) === year && Number(entry.mes.slice(4, 6)) <= compareMonths ? number(entry.row[9]) : 0), 0);
  const current = compareRevenue(compareYear), previous = compareRevenue(compareYear - 1);
  const comparison = { anoAtual: compareYear, anoAnterior: compareYear - 1, ateMes: compareMonths, atual: current, anterior: previous, crescimento: previous ? current / previous - 1 : null };
  const lastThree = monthRange(monthFrom(idx(closedMonth) - 2), closedMonth);
  const priorThree = monthRange(monthFrom(idx(closedMonth) - 5), monthFrom(idx(closedMonth) - 3));
  const minHistorical = filters.riscoMinimo ?? 1000;
  const minDecline = filters.riscoQueda ?? .3;
  const riskRows = [...customers.values()].flatMap((c) => {
    const baseline = priorThree.reduce((sum, month) => sum + (c.meses.get(month) ?? 0), 0);
    const recent = lastThree.reduce((sum, month) => sum + (c.meses.get(month) ?? 0), 0);
    const decline = baseline > 0 ? 1 - recent / baseline : 0;
    if (baseline < minHistorical || decline < minDecline || (filters.riscoCurva && abc.get(c.key) !== filters.riscoCurva)) return [];
    const lastPurchase = [...c.meses.keys()].filter((month) => month <= closedMonth).sort().at(-1) ?? "";
    return [{ cliente: c.razao || c.cliente, documento: c.documento, filial: [...c.filiais].sort().join(" | "), vendedor: lastPurchase ? topSeller(c, lastPurchase) : "", curva: abc.get(c.key) ?? "C", ultima: lastPurchase, mesesSemComprar: lastPurchase ? idx(closedMonth) - idx(lastPurchase) : 0, anterior: baseline, atual: recent, queda: decline, oportunidade: Math.max(0, baseline - recent), situacao: recent <= 0 ? "Sem compra nos últimos 3 meses" : "Compra em queda" }];
  }).sort((a, b) => b.oportunidade - a.oportunidade || a.cliente.localeCompare(b.cliente, "pt-BR"));
  const comparisonMonth = monthFrom(idx(closedMonth) - 1);
  const yearAgo = monthFrom(idx(closedMonth) - 12);
  const evolutionRows = [...branchSellerPairs].map((pair) => {
    const [filial, vendedor] = pair.split("\u001f");
    const atual = branchSellerMonthly.get(`${pair}\u001f${closedMonth}`) ?? 0;
    const anterior = branchSellerMonthly.get(`${pair}\u001f${comparisonMonth}`) ?? 0;
    const anoAnterior = branchSellerMonthly.get(`${pair}\u001f${yearAgo}`) ?? 0;
    return { filial, vendedor, mes: closedMonth, atual, anterior, anoAnterior, diferenca: atual - anterior, variacao: anterior ? atual / anterior - 1 : null, variacaoAnual: anoAnterior ? atual / anoAnterior - 1 : null, atencao: anterior > 0 && atual === 0 ? "Sem venda" : anterior > 0 && atual < anterior * .8 ? "Atenção" : anterior > atual ? "Queda" : "Estável / alta" };
  }).filter((row) => row.atual || row.anterior || row.anoAnterior)
    .sort((a, b) => a.diferenca - b.diferenca || a.filial.localeCompare(b.filial, "pt-BR") || a.vendedor.localeCompare(b.vendedor, "pt-BR"));
  const chartMonths = selectedMonths.slice(-12);
  const chartSeries = (source: Map<string, number>) => {
    const totals = new Map<string, number>();
    for (const [key, value] of source) {
      const at = key.lastIndexOf("\u001f");
      const month = key.slice(at + 1);
      if (chartMonths.includes(month)) totals.set(key.slice(0, at), (totals.get(key.slice(0, at)) ?? 0) + value);
    }
    return [...totals].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => ({ name, values: chartMonths.map((mes) => ({ mes, faturamento: source.get(`${name}\u001f${mes}`) ?? 0 })) }));
  };
  const activeCustomers = new Map<string, number>();
  const retentionByMonth = new Map<string, { mes: string; novos: number; recorrentes: number; retornos: number; recuperados: number; clientes: number }>();
  for (const c of customers.values()) {
    const purchased = [...c.meses.keys()].filter((month) => month <= closedMonth).sort();
    purchased.forEach((mes, index) => {
      activeCustomers.set(mes, (activeCustomers.get(mes) ?? 0) + 1);
      const item = retentionByMonth.get(mes) ?? { mes, novos: 0, recorrentes: 0, retornos: 0, recuperados: 0, clientes: 0 };
      if (!index) item.novos++;
      else {
        const gap = idx(mes) - idx(purchased[index - 1]);
        if (gap === 1) item.recorrentes++;
        else if (gap >= 4) item.recuperados++;
        else item.retornos++;
      }
      item.clientes++;
      retentionByMonth.set(mes, item);
    });
  }
  const retentionRows = selectedMonths.filter((month) => month <= closedMonth).map((month) => {
    const item = retentionByMonth.get(month) ?? { mes: month, novos: 0, recorrentes: 0, retornos: 0, recuperados: 0, clientes: 0 };
    const previousActive = activeCustomers.get(monthFrom(idx(month) - 1)) ?? 0;
    return { ...item, retencao: previousActive ? item.recorrentes / previousActive : null };
  });
  const insights = { closedMonth, partialMonth, riskCount: riskRows.length, riskGap: riskRows.reduce((sum, row) => sum + row.oportunidade, 0), evolutionAttention: evolutionRows.filter((row) => row.atencao === "Sem venda" || row.atencao === "Atenção").length, branchSeries: chartSeries(branchMonthly), sellerSeries: chartSeries(sellerMonthlyAll), retentionRows };
  let tableRows: Record<string, unknown>[] = [];
  switch (filters.aba) {
    case "clientes": tableRows = customerRanking.filter(matches); break;
    case "vendedores": case "ranking": tableRows = sellerRanking.filter(matches); break;
    case "individual": tableRows = sellerRanking.filter((s) => !filters.vendedor || s.vendedor === filters.vendedor).filter(matches); break;
    case "top-clientes": tableRows = topClients.filter((r) => !filters.vendedor || r.vendedor === filters.vendedor).filter(matches); break;
    case "perdidos": tableRows = lost.sort((a,b) => b.mesesSemComprar-a.mesesSemComprar || b.historico-a.historico).filter(matches); break;
    case "recuperados": tableRows = recoveries.sort((a,b) => b.retorno.localeCompare(a.retorno) || b.valor-a.valor).filter(matches); break;
    case "risco": tableRows = riskRows.filter(matches); break;
    case "evolucao": tableRows = evolutionRows.filter(matches); break;
    case "retencao": tableRows = retentionRows.filter(matches); break;
    case "base": tableRows = period.map(({mes,row},index) => ({ linha:index+1, filial:row[0], codigo:row[1], loja:row[2], cliente:row[3], razao:row[4], documento:row[5], mes, vendedor:row[6], frete:row[7], total:row[8], totalComFrete:row[9] })).filter(matches); break;
    case "criterios-clientes": tableRows = CRM_CUSTOMER_CRITERIA.map(([indicador,regra,finalidade]) => ({indicador,regra,finalidade})); break;
    case "criterios": tableRows = CRM_SELLER_CRITERIA.map(([indicador,regra,observacao]) => ({indicador,regra,observacao})); break;
    default: tableRows = [];
  }
  return {
    months: allMonths, selectedMonths, branches: allBranches, sellers: allSellers, latest: allMonths[allMonths.length-1],
    filters: { de:start, ate:end, filial:filters.filial, vendedor:filters.vendedor },
    totals: { faturamento:periodRevenue, clientes:periodCustomers, pedidos:period.length, ticketMedio:period.length ? periodRevenue/period.length : 0, clientesHistoricos:customers.size, ...statusCount, filiais:branchRanking.length, vendedores:sellerRanking.length },
    table: page(tableRows, filters.pagina, filters.tamanho), trend, branchRanking, sellerRanking: sellerRanking.slice(0,10), customerRanking: customerRanking.slice(0,10),
    sellerHighlights: {
      maiorFaturamento: sellerRanking[0] ?? null,
      maiorCarteira: [...sellerRanking].sort((a, b) => b.clientes - a.clientes)[0] ?? null,
      maiorPerda: [...sellerRanking].sort((a, b) => b.perdidos - a.perdidos)[0] ?? null,
      maiorRecuperacao: [...sellerRanking].sort((a, b) => b.recuperados - a.recuperados)[0] ?? null,
    }, comparison, insights,
  };
}

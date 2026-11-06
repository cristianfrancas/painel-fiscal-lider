import type { CrmTab } from "@/lib/crm-analytics";

export type CrmColumn = { key: string; label: string; kind?: "money" | "number" | "percent" | "month" };
const col = (key: string, label: string, kind?: CrmColumn["kind"]): CrmColumn => ({ key, label, kind });
export function crmColumns(tab: CrmTab, months: string[] = []): CrmColumn[] {
  const compareYear = Number(months.at(-1)?.slice(0, 4) ?? "2026");
  const compareMonth = months.at(-1)?.slice(4) ?? "12";
  switch (tab) {
    case "clientes": return [col("posicao","Ranking","number"),col("codigo","Código"),col("loja","Loja"),col("cliente","Cliente"),col("razao","Razão social"),col("documento","CPF/CNPJ"),col("filiais","Filiais"),col("vendedores","Vendedores"),
      ...months.map((month) => col(`meses.${month}`, `${month.slice(4)}/${month.slice(2,4)}`, "money")),
      col("total2024","Total 2024","money"),col("total2025","Total 2025","money"),col("total2026","Total 2026","money"),
      col("comparativoAnterior",`Jan–${compareMonth}/${compareYear - 1}`,"money"),col("comparativoAtual",`Jan–${compareMonth}/${compareYear}`,"money"),col("diferenca","Diferença","money"),col("crescimento","Crescimento","percent"),
      col("totalGeral","Total geral","money"),col("mediaMensal","Média mensal","money"),col("primeira","Primeira compra","month"),col("ultima","Última compra","month"),col("status","Status"),col("curva","Curva ABC"),col("participacao","Participação","percent")];
    case "vendedores": case "ranking": case "individual": return [col("posicao","Ranking","number"),col("vendedor","Vendedor"),col("faturamento","Faturamento","money"),col("clientes","Clientes","number"),col("pedidos","Linhas da base","number"),col("ticketMedio","Média por linha","money"),col("vendaCliente","Venda/cliente","money"),col("novos","Novos clientes","number"),col("perdidos","Clientes perdidos","number"),col("valorPerdido","Valor histórico perdido","money"),col("recuperados","Clientes recuperados","number"),col("valorRecuperado","Valor recuperado","money"),col("participacao","Participação","percent")];
    case "top-clientes": return [col("vendedor","Vendedor"),col("posicao","Posição","number"),col("documento","CPF/CNPJ"),col("cliente","Cliente"),col("faturamento","Faturamento","money")];
    case "perdidos": return [col("vendedor","Vendedor"),col("documento","CPF/CNPJ"),col("cliente","Cliente"),col("ultima","Última compra","month"),col("mesesSemComprar","Meses sem comprar","number"),col("ultimaCompra","Venda na última compra","money"),col("historico","Faturamento histórico","money")];
    case "recuperados": return [col("vendedor","Vendedor"),col("documento","CPF/CNPJ"),col("cliente","Cliente"),col("compraAnterior","Compra antes da pausa","month"),col("retorno","Mês do retorno","month"),col("mesesAusente","Meses ausente","number"),col("valor","Valor no retorno","money")];
    case "risco": return [col("cliente","Cliente"),col("documento","CPF/CNPJ"),col("filial","Filial"),col("vendedor","Vendedor responsável"),col("curva","Curva"),col("ultima","Última compra","month"),col("mesesSemComprar","Meses sem comprar","number"),col("anterior","3 meses anteriores","money"),col("atual","3 meses recentes","money"),col("queda","Queda","percent"),col("oportunidade","Diferença de receita","money"),col("situacao","Situação")];
    case "evolucao": return [col("filial","Filial"),col("vendedor","Vendedor"),col("mes","Mês analisado","month"),col("atual","Vendas do mês","money"),col("anterior","Mês anterior","money"),col("diferenca","Diferença","money"),col("variacao","Variação mensal","percent"),col("anoAnterior","Mesmo mês do ano anterior","money"),col("variacaoAnual","Variação anual","percent"),col("atencao","Situação")];
    case "retencao": return [col("mes","Mês","month"),col("clientes","Clientes compradores","number"),col("novos","Novos","number"),col("recorrentes","Compraram também no mês anterior","number"),col("retornos","Voltaram após 1–2 meses","number"),col("recuperados","Recuperados após 3+ meses","number"),col("retencao","Retenção mensal","percent")];
    case "criterios-clientes": return [col("indicador","Indicador"),col("regra","Regra"),col("finalidade","Finalidade")];
    case "criterios": return [col("indicador","Indicador"),col("regra","Critério"),col("observacao","Observação")];
    case "base": return [col("linha","Linha","number"),col("filial","Filial"),col("codigo","Cod Cliente"),col("loja","Loja"),col("cliente","Nom Cliente"),col("razao","Razão Social"),col("documento","CPF / CNPJ"),col("mes","Mês Ref","month"),col("vendedor","Vendedor"),col("frete","Frete","money"),col("total","Total","money"),col("totalComFrete","Total C/ Frete","money")];
    default: return [];
  }
}

export function crmValue(row: Record<string, unknown>, key: string): unknown {
  if (key.startsWith("meses.")) return (row.meses as Record<string, unknown> | undefined)?.[key.slice(6)] ?? 0;
  return row[key];
}

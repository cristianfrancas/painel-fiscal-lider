import type { FiscalLine } from "@/lib/parse-unified-sft";

export type CfopAlert = { code: string; reason: string };

// Triagem de ICMS próprio: a SFT não contém CST nem os documentos de suporte.
// Um alerta pede conferência fiscal; não altera automaticamente crédito ou débito.
export function getCfopAlert(line: Pick<FiscalLine, "cfop" | "direction" | "icms">): CfopAlert | null {
  if (line.icms === 0) return null;
  const cfop = line.cfop.trim();
  if (!/^[1256]\d{3}$/.test(cfop) ||
      (["Entradas", "Saídas"][(Number(cfop[0]) >= 5) ? 1 : 0] !== line.direction)) {
    return { code: "cfop-invalido", reason: "CFOP fora do formato de quatro dígitos ou incompatível com entrada/saída; confira o crédito ou débito de ICMS." };
  }
  if (/^[12](556|407)$/.test(cfop)) {
    return { code: "uso-consumo", reason: "Compra para uso ou consumo com crédito de ICMS; confira a destinação e o direito ao crédito." };
  }
  if (/^[1256]933$/.test(cfop)) {
    return { code: "servico-iss", reason: "CFOP de serviço sujeito ao ISS com ICMS próprio; confira a tributação e a classificação." };
  }
  if (cfop === "5405") {
    return { code: "st-substituido", reason: "Venda na condição de substituído com débito de ICMS próprio; confira CST e tratamento da ST." };
  }
  if (/^[1256]949$/.test(cfop)) {
    return { code: "cfop-generico", reason: "CFOP genérico com ICMS próprio; confira se há código mais específico para a operação." };
  }
  return null;
}

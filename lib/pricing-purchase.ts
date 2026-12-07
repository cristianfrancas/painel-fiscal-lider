/** A filial não é um fornecedor externo para a referência de última compra. */
export function isExternalPricingSupplier(supplierCgc: unknown, branchCnpjs: readonly string[]): boolean {
  const supplier = String(supplierCgc ?? "").replace(/\D/g, "");
  if (supplier.length === 11) return true;
  if (supplier.length !== 14) return false;
  const companyRoots = new Set(branchCnpjs.map((cnpj) => cnpj.replace(/\D/g, "").slice(0, 8)));
  return !companyRoots.has(supplier.slice(0, 8));
}

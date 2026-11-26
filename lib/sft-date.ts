// A SFT representa datas vazias como // em alguns registros.
export function hasSftDate(value: string): boolean {
  return value.replace(/[\s/]/g, "") !== "";
}

type ProductCandidate = { code: string; description: string; barcode?: string };
export type MarketSuggestion = { url: string; nameHint: string; score: number; reason: string };

const stopwords = new Set(["para", "com", "sem", "das", "dos", "uma", "metro", "metros", "peca", "pecas", "unidade", "unidades", "mm", "cm", "br", "z120", "z275"]);

export function normalizedProductTokens(text: string): string[] {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/(\d),([0-9])/g, "$1.$2")
    .replace(/[^a-z0-9.]+/g, " ").split(/\s+/)
    .map((token) => token.replace(/\.$/, ""))
    .filter((token) => token.length > 1 && !stopwords.has(token));
}

export function catalogProductName(url: string): string {
  const path = new URL(url).pathname.replace(/\/p\/?$/, "");
  return decodeURIComponent(path.split("/").filter(Boolean).at(-1) ?? "")
    .replace(/(\d)-(\d{1,2})(?=-|$)/g, "$1.$2").replace(/-/g, " ");
}

export function suggestMarketProducts(products: ProductCandidate[], urls: string[]): Record<string, MarketSuggestion[]> {
  const candidates = urls.slice(0, 3000).map((url) => ({ url, nameHint: catalogProductName(url),
    tokens: normalizedProductTokens(catalogProductName(url)) }));
  const index = new Map<string, number[]>();
  candidates.forEach((candidate, indexNumber) => {
    for (const token of new Set(candidate.tokens.filter((part) => /[a-z]/.test(part)))) {
      const bucket = index.get(token) ?? [];
      bucket.push(indexNumber); index.set(token, bucket);
    }
  });
  const output: Record<string, MarketSuggestion[]> = {};
  for (const product of products) {
    const tokens = normalizedProductTokens(product.description);
    const words = [...new Set(tokens.filter((part) => /[a-z]/.test(part) && part.length >= 4))];
    const numbers = [...new Set(tokens.filter((part) => /\d/.test(part)))];
    const seed = words.sort((a, b) => (index.get(a)?.length ?? 9999) - (index.get(b)?.length ?? 9999))[0];
    const pool = seed ? (index.get(seed) ?? []) : [];
    const hits: MarketSuggestion[] = [];
    for (const candidateIndex of pool.slice(0, 350)) {
      const candidate = candidates[candidateIndex];
      const otherWords = new Set(candidate.tokens.filter((part) => /[a-z]/.test(part)));
      const otherNumbers = new Set(candidate.tokens.filter((part) => /\d/.test(part)));
      if (numbers.some((part) => part.length >= 3 && !otherNumbers.has(part))) continue;
      const numberMatch = numbers.length ? numbers.filter((part) => otherNumbers.has(part)).length / numbers.length : 1;
      if (numberMatch < 0.75) continue;
      const wordMatch = words.length ? words.filter((part) => otherWords.has(part)).length / words.length : 0;
      const extraWords = [...otherWords].filter((part) => !words.includes(part)).length;
      const score = Math.max(0, Math.min(1, wordMatch * 0.65 + numberMatch * 0.35 - extraWords * 0.025));
      if (score >= 0.55) hits.push({ url: candidate.url, nameHint: candidate.nameHint, score: Math.round(score * 100),
        reason: "Descrição e medidas semelhantes; confirmar marca, unidade e especificação." });
    }
    output[product.code] = hits.sort((a, b) => b.score - a.score).slice(0, 3);
  }
  return output;
}

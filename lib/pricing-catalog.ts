import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { siteState } from "@/db/schema";
import { collectCatalogProducts, publicProductUrls } from "@/lib/pricing-collector";
import { catalogProductName } from "@/lib/pricing-similarity";

const pageSize = 12;
const catalogAgeMs = 6 * 60 * 60 * 1000;
const priceAgeMs = 6 * 60 * 60 * 1000;

export type CompetitorPrice = {
  url: string; name: string; priceCents: number | null; availability: string | null;
  status: string; message: string | null; checkedAt: string;
};

type UrlCache = { website: string; urls: string[]; checkedAt: string };

function fresh(checkedAt: string, maxAge: number) {
  const age = Date.now() - Date.parse(checkedAt);
  return Number.isFinite(age) && age >= 0 && age < maxAge;
}

function searchText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

function priceKey(id: string, url: string) {
  const parsed = new URL(url);
  return `pricing:catalog:price:${id}:${parsed.hostname}${parsed.pathname}`;
}

async function catalogUrls(id: string, website: string) {
  const db = getDb();
  const key = `pricing:catalog:urls:${id}`;
  const cached = await db.select({ value: siteState.value }).from(siteState).where(eq(siteState.key, key)).limit(1);
  if (cached.length) {
    try {
      const parsed = JSON.parse(cached[0].value) as UrlCache;
      if (parsed.website === website && Array.isArray(parsed.urls) && fresh(parsed.checkedAt, catalogAgeMs)) return parsed;
    } catch { /* Refaz o catálogo inválido. */ }
  }
  const data = { website, urls: await publicProductUrls(website), checkedAt: new Date().toISOString() };
  await db.insert(siteState).values({ key, value: JSON.stringify(data) })
    .onConflictDoUpdate({ target: siteState.key, set: { value: JSON.stringify(data) } });
  return data;
}

export async function listCompetitorPrices(competitor: { id: string; website: string }, page: number,
  query: string, refresh: boolean) {
  const catalog = await catalogUrls(competitor.id, competitor.website);
  const needle = searchText(query.trim());
  const urls = needle ? catalog.urls.filter((url) => searchText(catalogProductName(url)).includes(needle)) : catalog.urls;
  const totalPages = Math.max(1, Math.ceil(urls.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const selected = urls.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const keys = selected.map((url) => priceKey(competitor.id, url));
  const db = getDb();
  const stored = keys.length ? await db.select({ key: siteState.key, value: siteState.value }).from(siteState)
    .where(inArray(siteState.key, keys)) : [];
  const prior = new Map<string, CompetitorPrice>();
  for (const row of stored) {
    try { prior.set(row.key, JSON.parse(row.value) as CompetitorPrice); }
    catch { /* Atualiza a linha inválida. */ }
  }
  const toFetch = selected.filter((url, index) => refresh || !prior.get(keys[index]) ||
    !fresh(prior.get(keys[index])!.checkedAt, priceAgeMs));
  if (toFetch.length) {
    const checkedAt = new Date().toISOString();
    const found = await collectCatalogProducts(competitor.website, toFetch);
    await Promise.all(found.map(async (row) => {
      const key = priceKey(competitor.id, row.url);
      const value: CompetitorPrice = { url: row.url, name: row.productName || catalogProductName(row.url),
        priceCents: row.priceCents, availability: row.availability, status: row.status,
        message: row.message, checkedAt };
      prior.set(key, value);
      await db.insert(siteState).values({ key, value: JSON.stringify(value) })
        .onConflictDoUpdate({ target: siteState.key, set: { value: JSON.stringify(value) } });
    }));
  }
  return { items: keys.map((key) => prior.get(key)).filter((item): item is CompetitorPrice => Boolean(item)),
    page: currentPage, total: urls.length, totalPages, catalogCheckedAt: catalog.checkedAt };
}

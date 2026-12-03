import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { pricingCompetitors, pricingPriceObservations, pricingProductLinks } from "@/db/schema";
import { BRANCH_NAMES } from "@/lib/portal-access";

export function publicSiteUrl(input: string): URL {
  if (input.length > 1200) throw new Error("Endereço muito longo.");
  let url: URL;
  try { url = new URL(input); } catch { throw new Error("Informe uma URL HTTPS completa."); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
    host.length > 253 || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(host) || host.includes("..") ||
    host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost") ||
    host.includes("cloudflare") && host.endsWith(".internal"))
    throw new Error("Use um domínio público HTTPS, sem credenciais ou porta personalizada.");
  return url;
}

export function samePublicHost(website: string, productUrl: string): URL {
  const site = publicSiteUrl(website);
  const product = publicSiteUrl(productUrl);
  if (site.hostname !== product.hostname) throw new Error("O produto deve estar no domínio cadastrado para o concorrente.");
  return product;
}

export type CompetitorInput = {
  name: string; website: string; city: string; state: string; region: string;
  segment: string; channel: "atacado" | "varejo" | "ambos"; zipCode: string;
  branchCodes: string[]; frequency: "manual" | "diaria" | "semanal" | "mensal"; active: boolean;
};

export function parseCompetitor(raw: Record<string, unknown>): CompetitorInput {
  const str = (key: string, max: number) => {
    const value = raw[key];
    if (typeof value !== "string" || value.trim().length > max || /[\x00-\x1f\x7f]/.test(value))
      throw new Error(`Campo ${key} inválido.`);
    return value.trim();
  };
  const name = str("name", 120);
  if (name.length < 2) throw new Error("Informe o nome do concorrente.");
  const website = publicSiteUrl(str("website", 1200)).origin;
  const city = str("city", 80), state = str("state", 2).toUpperCase(), region = str("region", 100);
  const segment = str("segment", 100), zipCode = str("zipCode", 9);
  if (state && !/^[A-Z]{2}$/.test(state)) throw new Error("UF inválida.");
  if (zipCode && !/^\d{5}-?\d{3}$/.test(zipCode)) throw new Error("CEP inválido.");
  const channel = raw.channel, frequency = raw.frequency;
  if (channel !== "atacado" && channel !== "varejo" && channel !== "ambos") throw new Error("Canal inválido.");
  if (frequency !== "manual" && frequency !== "diaria" && frequency !== "semanal" && frequency !== "mensal") throw new Error("Frequência inválida.");
  if (!Array.isArray(raw.branchCodes) || raw.branchCodes.some((code) => typeof code !== "string" || !BRANCH_NAMES[code]))
    throw new Error("Filiais relacionadas inválidas.");
  return { name, website, city, state, region, segment, channel, zipCode,
    branchCodes: [...new Set(raw.branchCodes as string[])], frequency, active: raw.active !== false };
}

export async function listPricingMarket() {
  const db = getDb();
  const [competitors, links, observations] = await Promise.all([
    db.select().from(pricingCompetitors).orderBy(pricingCompetitors.name),
    db.select().from(pricingProductLinks).orderBy(desc(pricingProductLinks.createdAt)).limit(300),
    db.select().from(pricingPriceObservations).orderBy(desc(pricingPriceObservations.observedAt)).limit(500),
  ]);
  return { competitors: competitors.map((row) => ({ ...row, branchCodes: JSON.parse(row.branchCodes) as string[] })),
    links, observations };
}

export async function saveCompetitor(raw: Record<string, unknown>, user: string) {
  const input = parseCompetitor(raw);
  const now = new Date().toISOString();
  const db = getDb();
  const id = typeof raw.id === "string" && /^[a-f0-9-]{36}$/.test(raw.id) ? raw.id : crypto.randomUUID();
  const prior = await db.select({ id: pricingCompetitors.id }).from(pricingCompetitors).where(eq(pricingCompetitors.id, id)).limit(1);
  const row = { ...input, id, branchCodes: JSON.stringify(input.branchCodes), active: input.active ? 1 : 0, updatedAt: now, updatedBy: user };
  if (prior.length) await db.update(pricingCompetitors).set(row).where(eq(pricingCompetitors.id, id));
  else await db.insert(pricingCompetitors).values({ ...row, createdAt: now });
  return id;
}

export async function saveProductLink(raw: Record<string, unknown>, user: string) {
  const competitorId = raw.competitorId, branch = raw.branch, code = raw.productCode, url = raw.productUrl;
  if (typeof competitorId !== "string" || typeof branch !== "string" || !BRANCH_NAMES[branch] ||
    typeof code !== "string" || !/^[A-Za-z0-9._-]{1,40}$/.test(code) || typeof url !== "string")
    throw new Error("Informe concorrente, filial, código do produto e URL.");
  const db = getDb();
  const competitor = await db.select().from(pricingCompetitors).where(eq(pricingCompetitors.id, competitorId)).limit(1);
  if (!competitor.length || !competitor[0].active) throw new Error("Concorrente não está ativo.");
  if (!(JSON.parse(competitor[0].branchCodes) as string[]).includes(branch)) throw new Error("Filial não está vinculada ao concorrente.");
  const productUrl = samePublicHost(competitor[0].website, url).href;
  const now = new Date().toISOString();
  const classification = raw.classification === "identico" || raw.classification === "equivalente" || raw.classification === "similar"
    ? raw.classification : "pendente";
  const id = typeof raw.id === "string" && /^[a-f0-9-]{36}$/.test(raw.id) ? raw.id : crypto.randomUUID();
  const existing = await db.select({ id: pricingProductLinks.id }).from(pricingProductLinks).where(eq(pricingProductLinks.id, id)).limit(1);
  if (existing.length) throw new Error("Este vínculo já existe. Crie outro para preservar o histórico das pesquisas anteriores.");
  const row = { id, competitorId, branch, productCode: code, productUrl, classification,
    note: typeof raw.note === "string" ? raw.note.slice(0, 500).trim() : "", updatedAt: now, updatedBy: user };
  await db.insert(pricingProductLinks).values({ ...row, createdAt: now });
  return id;
}

export async function updateLinkClassification(id: string, classification: string, user: string) {
  if (!/^[a-f0-9-]{36}$/.test(id) || !["pendente", "identico", "equivalente", "similar", "rejeitado"].includes(classification))
    throw new Error("Classificação inválida.");
  const db = getDb();
  const existing = await db.select({ id: pricingProductLinks.id }).from(pricingProductLinks).where(eq(pricingProductLinks.id, id)).limit(1);
  if (!existing.length) throw new Error("Vínculo não encontrado.");
  await db.update(pricingProductLinks).set({ classification, updatedAt: new Date().toISOString(), updatedBy: user })
    .where(eq(pricingProductLinks.id, id));
}

export async function pricingLinkWithCompetitor(id: string) {
  const db = getDb();
  const links = await db.select().from(pricingProductLinks).where(eq(pricingProductLinks.id, id)).limit(1);
  if (!links.length) throw new Error("Produto vinculado não encontrado.");
  const competitors = await db.select().from(pricingCompetitors).where(and(eq(pricingCompetitors.id, links[0].competitorId), eq(pricingCompetitors.active, 1))).limit(1);
  if (!competitors.length) throw new Error("Concorrente inativo.");
  return { link: links[0], competitor: competitors[0] };
}

export async function recordPriceObservation(input: {
  linkId: string; priceCents: number | null; ourBasePriceCents: number | null; currency: string; productName: string | null;
  availability: string | null; status: string; message: string | null; sourceUrl: string;
}) {
  const row = { ...input, id: crypto.randomUUID(), observedAt: new Date().toISOString() };
  await getDb().insert(pricingPriceObservations).values(row);
  return row;
}

import { publicSiteUrl, samePublicHost } from "@/lib/pricing-market";

const userAgent = "LiderPricingResearch/1.0";
const maxBytes = 1_000_000;

function globallyRoutable(address: string): boolean {
  if (address.includes(":")) {
    const value = address.toLowerCase();
    return !/^(::|::1|fc|fd|fe8|fe9|fea|feb|ff|2001:db8)/.test(value) && !value.startsWith("::ffff:");
  }
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 ||
    a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 ||
    a === 192 && b === 0 && c === 0 || a === 198 && (b === 18 || b === 19) ||
    a === 192 && b === 0 && c === 2 || a === 198 && b === 51 && c === 100 || a === 203 && b === 0 && c === 113);
}

async function assertPublicDns(host: string): Promise<void> {
  let addresses: string[] = [];
  for (const type of ["A", "AAAA"]) {
    const url = new URL("https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", host); url.searchParams.set("type", type);
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(6_000),
      headers: { Accept: "application/dns-json" }, cache: "no-store" });
    if (!response.ok) throw new Error("Não foi possível validar o endereço público do concorrente.");
    const body = await response.json() as { Answer?: Array<{ type?: number; data?: string }> };
    addresses = addresses.concat((body.Answer ?? []).filter((row) => row.type === 1 || row.type === 28)
      .map((row) => row.data ?? ""));
  }
  if (!addresses.length || addresses.some((address) => !globallyRoutable(address)))
    throw new Error("O domínio do concorrente não resolve exclusivamente para endereços públicos.");
}

async function readBounded(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("Página muito grande para esta consulta.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Página muito grande para esta consulta.");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder().decode(bytes);
}

export function robotsAllows(robots: string, path: string): boolean {
  let agents: string[] = [];
  let seenRules = false;
  let bestLength = -1;
  let allowed = true;
  const candidate = path;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.split("#", 1)[0].trim();
    const match = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase(), value = match[2].trim();
    if (key === "user-agent") {
      if (seenRules) { agents = []; seenRules = false; }
      agents.push(value.toLowerCase());
      continue;
    }
    if (key !== "allow" && key !== "disallow") continue;
    seenRules = true;
    if (!value || !agents.some((agent) => agent === "*" || agent === userAgent.toLowerCase())) continue;
    const suffix = value.endsWith("$") ? "$" : "";
    const pattern = value.replace(/\$$/, "").replace(/[|\\{}()[\]^$+?.]/g, "\\$&").replace(/\*/g, ".*");
    if (new RegExp(`^${pattern}${suffix}`).test(candidate)) {
      const length = value.replace(/[\*$]/g, "").length;
      if (length > bestLength || length === bestLength && key === "allow") {
        bestLength = length;
        allowed = key === "allow";
      }
    }
  }
  return allowed;
}

async function fetchPublic(url: URL): Promise<{ html: string; status: number }> {
  await assertPublicDns(url.hostname);
  const response = await fetch(url, { method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(12_000),
    headers: { Accept: "text/html,application/json", "User-Agent": userAgent } });
  if (response.status >= 300 && response.status < 400) throw new Error("O site redirecionou a consulta; configure o endereço final HTTPS.");
  if (!response.ok) throw new Error(`O site retornou HTTP ${response.status}.`);
  if (!/^(text\/html|application\/json)/i.test(response.headers.get("content-type") ?? ""))
    throw new Error("O endereço não retornou uma página HTML ou JSON.");
  return { html: await readBounded(response), status: response.status };
}

async function publicRobots(origin: string): Promise<string> {
  const robotsUrl = new URL("/robots.txt", origin);
  const robots = await fetch(robotsUrl, { method: "GET", redirect: "manual", cache: "no-store",
    signal: AbortSignal.timeout(8_000), headers: { "User-Agent": userAgent } });
  if (robots.status === 404) return "";
  if (robots.status !== 200) throw new Error("Não foi possível verificar as regras públicas do site.");
  return readBounded(robots);
}

async function publicXml(url: URL): Promise<string> {
  await assertPublicDns(url.hostname);
  const response = await fetch(url, { method: "GET", redirect: "manual", cache: "no-store",
    signal: AbortSignal.timeout(12_000), headers: { Accept: "application/xml,text/xml", "User-Agent": userAgent } });
  if (!response.ok || response.status >= 300 && response.status < 400) throw new Error(`Sitemap indisponível (HTTP ${response.status}).`);
  if (!/xml/i.test(response.headers.get("content-type") ?? "")) throw new Error("O sitemap não retornou XML.");
  return readBounded(response);
}

export async function publicProductUrls(website: string): Promise<string[]> {
  const site = publicSiteUrl(website);
  const robots = await publicRobots(site.origin);
  if (!robotsAllows(robots, "/sitemap.xml")) throw new Error("O site não permite consultar o sitemap.");
  const root = await publicXml(new URL("/sitemap.xml", site.origin));
  const locations = (xml: string) => [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)]
    .map((match) => match[1].replace(/&amp;/g, "&"));
  const urls = root.includes("<sitemapindex") ? [] : locations(root);
  if (root.includes("<sitemapindex")) {
    const children = locations(root).filter((value) => /product/i.test(value)).slice(0, 6);
    for (const child of children) {
      const childUrl = samePublicHost(site.origin, child);
      if (!robotsAllows(robots, childUrl.pathname + childUrl.search)) continue;
      urls.push(...locations(await publicXml(childUrl)));
    }
  }
  return [...new Set(urls)].filter((value) => {
    try { const url = samePublicHost(site.origin, value);
      return /\/p\/?$/.test(url.pathname) && robotsAllows(robots, url.pathname + url.search);
    } catch { return false; }
  }).slice(0, 3000);
}

export async function testCompetitorConnection(website: string) {
  const url = publicSiteUrl(website);
  const page = await fetchPublic(url);
  return { status: page.status, accessible: true, structuredProducts: extractProductSchemas(page.html).length,
    checkedAt: new Date().toISOString(), note: "Acesso público verificado. Isso não garante que o site permita coleta ou exponha preços." };
}

function flattenJsonLd(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!value || typeof value !== "object") return [];
  const row = value as Record<string, unknown>;
  return [row, ...flattenJsonLd(row["@graph"])];
}

export function extractProductSchemas(html: string): Record<string, unknown>[] {
  const products: Record<string, unknown>[] = [];
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(match[1]) as unknown;
      for (const row of flattenJsonLd(data)) {
        const type = row["@type"];
        if (type === "Product" || Array.isArray(type) && type.includes("Product")) products.push(row);
      }
    } catch { /* Ignora blocos estruturados inválidos sem inventar preço. */ }
  }
  return products;
}

export function productPriceFromHtml(html: string): {
  priceCents: number | null; currency: string; productName: string | null; availability: string | null; status: string; message: string | null;
} {
  for (const product of extractProductSchemas(html)) {
    const offers = Array.isArray(product.offers) ? product.offers : product.offers ? [product.offers] : [];
    for (const offer of offers) {
      if (!offer || typeof offer !== "object") continue;
      const row = offer as Record<string, unknown>;
      const currency = String(row.priceCurrency ?? "").toUpperCase();
      const rawPrice = row.price;
      const price = typeof rawPrice === "number" ? rawPrice : Number(String(rawPrice ?? "").replace(",", "."));
      if (currency === "BRL" && Number.isFinite(price) && price > 0 && price < 1e9) {
        return { priceCents: Math.round(price * 100), currency, productName: String(product.name ?? "").slice(0, 300) || null,
          availability: String(row.availability ?? "").slice(0, 120) || null, status: "encontrado", message: null };
      }
    }
  }
  return { priceCents: null, currency: "BRL", productName: null, availability: null, status: "sem_preco",
    message: "A página não publicou um preço BRL em dados estruturados Product/Offer." };
}

export async function collectLinkedProduct(website: string, productUrl: string) {
  const url = samePublicHost(website, productUrl);
  await assertPublicDns(url.hostname);
  const robots = await publicRobots(url.origin);
  if (!robotsAllows(robots, url.pathname + url.search)) throw new Error("O site não permite consultar este caminho em robots.txt.");
  const page = await fetchPublic(url);
  return productPriceFromHtml(page.html);
}

export async function collectCatalogProducts(website: string, productUrls: string[]) {
  const site = publicSiteUrl(website);
  const robots = await publicRobots(site.origin);
  return Promise.all(productUrls.map(async (productUrl) => {
    const url = samePublicHost(site.origin, productUrl);
    if (!robotsAllows(robots, url.pathname + url.search)) return { url: url.href, ...productPriceFromHtml(""),
      status: "bloqueado", message: "A página não permite consulta automática." };
    try { return { url: url.href, ...productPriceFromHtml((await fetchPublic(url)).html) }; }
    catch (error) { return { url: url.href, ...productPriceFromHtml(""), status: "erro",
      message: error instanceof Error ? error.message : "Página indisponível." }; }
  }));
}

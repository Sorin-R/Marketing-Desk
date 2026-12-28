import { createHash } from "node:crypto";
import type { PageKind } from "../shared/events.ts";
import { decode } from "./page.ts";
import { NotRead, type Visitor } from "./sources.ts";

/*
 * Most websites keep a list of their own pages for search engines. The app reads it once a day, and so it sees a new page
 * without walking through the whole website. The list comes from strangers: everything is read once from start to end.
 */

/** A list can point to other lists. */
const MOST_FILES = 12;
export const MOST_ADDRESSES = 20_000;
const DAY = 86_400_000;

function listed(text: string): { files: boolean; found: string[] } {
  const found: string[] = [];
  for (let at = 0; found.length < MOST_ADDRESSES; ) {
    const from = text.indexOf("<loc>", at);
    if (from < 0) break;
    const to = text.indexOf("</loc>", from);
    if (to < 0) break;
    const inside = text.slice(from + 5, Math.min(to, from + 2_100)).trim();
    found.push(decode(inside.startsWith("<![CDATA[") ? inside.slice(9).split("]]>")[0]! : inside).trim());
    at = to + 6;
  }
  return { files: text.slice(0, 5_000).includes("<sitemapindex"), found };
}

/** Lists of pictures, tags and authors hold nothing that a customer would call a page. */
const NO_PAGES = /image|video|tag|author|category|taxonom|attachment|media|archive/i;
const FILE = /\.(?:jpe?g|png|gif|webp|svg|pdf|mp4|zip|xml|gz|css|js|json|txt)$/i;

/** The addresses of all pages of a website. Throws when it keeps no list. */
export async function addressesOf(visitor: Visitor, origin: string): Promise<string[]> {
  const same = (address: string) => URL.canParse(address) && new URL(address).hostname.replace(/^www\./, "") === new URL(origin).hostname.replace(/^www\./, "");
  const named = (await visitor.sitemaps(origin)).filter(same);
  const queue = named.length ? named : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`];
  const guessed = !named.length;
  const pages = new Set<string>(), opened = new Set<string>();
  let last: unknown = null, some = false;
  while (queue.length && opened.size < MOST_FILES && pages.size < MOST_ADDRESSES) {
    const file = queue.shift()!;
    if (opened.has(file) || /\.gz$/i.test(file)) continue;
    opened.add(file);
    try {
      const r = await visitor.open(file, "application/xml,text/xml;q=0.9,*/*;q=0.5", /./);
      const { files, found } = listed(r.text);
      if (!found.length) continue;
      some = true;
      if (files) queue.push(...found.filter((f) => same(f) && !NO_PAGES.test(new URL(f).pathname)));
      else for (const f of found) if (same(f) && !FILE.test(new URL(f).pathname) && pages.size < MOST_ADDRESSES) pages.add(f.split("#")[0]!);
      // The usual names were only tried. One of them is enough.
      if (guessed) queue.splice(0, queue.length, ...queue.filter((f) => !/\/(?:sitemap|sitemap_index|wp-sitemap)\.xml$/.test(f)));
    } catch (e) {
      if (!(e instanceof NotRead)) throw e;
      last = e;
    }
  }
  if (some && pages.size) return [...pages];
  // It is there, but nobody could read it now. That is another thing than a website without a list.
  if (last instanceof NotRead && (last.answered || !/no longer exists/.test(last.message))) throw last;
  throw new NotRead("This website keeps no list of its pages, so the app cannot see new ones. The pages that you added yourself are still read.", 7 * DAY);
}

/** Short, because the app has to remember thousands. */
export const markOf = (address: string): string => {
  const url = new URL(address);
  return createHash("sha1").update(`${url.pathname.replace(/\/+$/, "")}${url.search}`).digest("hex").slice(0, 10);
};

const WORDS: [PageKind, RegExp][] = [
  ["news", /(?:^|[/_-])(?:blog|news|journal|magazin|magazine|stories|article|articles|aktuell|aktuelles|noutati|stiri|articole|actualites|noticias|notizie|events?|20\d\d)(?:[/_-]|$)/],
  ["other", /(?:^|\/)(?:privacy|terms|cookie|impressum|datenschutz|agb|legal|cart|basket|checkout|account|login|tag|category|author|thank-you|thanks|test)(?:[/_-]|$)/],
  ["job", /(?:^|[/_-])(?:jobs?|careers?|vacanc(?:y|ies)|hiring|join-us|karriere|stellen\w*|cariere|angajari|joburi|emplois?|recrutement|empleos?|lavora\w*)(?:[/_-]|$)/],
  ["product", /(?:^|\/)(?:products?|shop|store|p|item|items|produkte?|produse?|produs|magazin-online|produits?|boutique|productos?|tienda|prodotti|prodotto|negozio)\//],
  ["town", /(?:^|[/_-])(?:areas?|locations?|areas?-we-cover|towns?|branches|branch|standorte?|filialen?|orase|locatii|zone|villes?|agences?|ciudades|sedi|near-me)(?:[/_-]|$)/],
  ["service", /(?:^|[/_-])(?:services?|leistung(?:en)?|servicii|serviciu|prestations?|servicios?|servizi|treatments?|courses?|classes|packages?|menu|repairs?|installations?)(?:[/_-]|$)/],
];
export function kindOf(address: string): PageKind {
  let path = new URL(address).pathname.toLowerCase();
  try { path = decodeURIComponent(path); } catch { /* Some addresses are broken, and are still an address. */ }
  return WORDS.find(([, word]) => word.test(path))?.[0] ?? "other";
}
/** "/services/garden-lighting/" is "Garden lighting", until the app has read its title. */
export function nameFromAddress(address: string): string {
  let last = new URL(address).pathname.split("/").filter(Boolean).at(-1) ?? "";
  try { last = decodeURIComponent(last); } catch { /* As above. */ }
  const words = last.replace(/\.\w{2,5}$/, "").replace(/[-_+]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1, 100) : new URL(address).hostname;
}

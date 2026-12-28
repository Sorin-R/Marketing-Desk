import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { type Ctx, UserError } from "./context.ts";

const MAX_BYTES = 3_000_000;

// Two lists, because Node.js also compares an IPv4 address with IPv6 rules.
const blocked4 = new net.BlockList();
const blocked6 = new net.BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked4.addSubnet(address, bits, "ipv4");
// Only 2000::/3 is public IPv6. The special ranges inside it are blocked one by one.
for (const [address, bits] of [["::", 3], ["4000::", 2], ["8000::", 1], ["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) blocked6.addSubnet(address, bits, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (!family) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicAddress(mapped);
  return family === 6 ? !blocked6.check(ip, "ipv6") : !blocked4.check(ip, "ipv4");
}

const REFUSED = "This address belongs to a private network, so it is not opened.";

/**
 * The AI can ask to open a page, and a page can try to trick the AI. So the address is checked at the
 * moment of connecting, after the name was looked up, and again for every redirect.
 */
const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, list) => {
    if (error) return callback(error, "", 4);
    const bad = list.find((a) => !isPublicAddress(a.address));
    if (bad || !list[0]) return callback(Object.assign(new Error(REFUSED), { code: "EPRIVATE" }), "", 4);
    if (options.all) (callback as unknown as (e: null, l: dns.LookupAddress[]) => void)(null, list);
    else callback(null, list[0].address, list[0].family);
  });
};

/** With `whole: false` only the first line of the answer counts, and the page itself is not loaded. */
function get(url: URL, allowPrivate: boolean, whole = true, accept = "text/html,application/xhtml+xml,text/plain;q=0.8"): Promise<{ status: number; location?: string; type: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!allowPrivate && net.isIP(host) && !isPublicAddress(host)) return reject(new UserError(REFUSED));
    const request = (url.protocol === "https:" ? https : http).get(
      url,
      {
        lookup: allowPrivate ? undefined : safeLookup,
        headers: { "user-agent": "Mozilla/5.0 (compatible; MarketingDesk/0.1)", accept, "accept-encoding": "identity" },
        signal: AbortSignal.timeout(whole ? 20_000 : 8_000),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        const done = () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, type: res.headers["content-type"] ?? "", body: Buffer.concat(chunks) });
        if (!whole) {
          done();
          return void res.destroy();
        }
        res.on("data", (c: Buffer) => {
          chunks.push(c);
          total += c.length;
          if (total > MAX_BYTES) {
            done();
            res.destroy();
          }
        });
        res.on("end", done);
        res.on("error", () => reject(new UserError(`The page ${url.host} stopped answering.`)));
      },
    );
    request.on("error", (e: NodeJS.ErrnoException) => reject(Object.assign(new UserError(e.code === "EPRIVATE" ? REFUSED : `The page ${url.host} could not be opened.`), { code: e.code })));
  });
}

export interface Page {
  url: string;
  title: string;
  description: string;
  text: string;
  links: { url: string; label: string }[];
  /** Where a program finds the news of this website. */
  feeds: string[];
  images: { url: string; hint: string }[];
  colors: string[];
  /** What the page tells search engines in a fixed form (JSON-LD), such as its products. Nobody has looked into it yet. */
  data: string[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", pound: "£", copy: "©", reg: "®", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
/** Letters with a sign on them, as older websites write them. Here a big letter is another one. */
const LETTERS: Record<string, string> = Object.fromEntries(("auml ä ouml ö uuml ü Auml Ä Ouml Ö Uuml Ü szlig ß eacute é Eacute É egrave è ecirc ê euml ë agrave à Agrave À aacute á acirc â Acirc Â atilde ã aring å Aring Å aelig æ oslash ø Oslash Ø ccedil ç Ccedil Ç iacute í icirc î Icirc Î iuml ï ntilde ñ oacute ó ocirc ô otilde õ uacute ú ugrave ù ucirc û abreve ă Abreve Ă scedil ş tcedil ţ lstrok ł zdot ż eogon ę aogon ą sacute ś cacute ć nacute ń ccaron č scaron š zcaron ž rcaron ř ecaron ě deg ° middot · bull • times × frac12 ½ sup2 ² laquo « raquo » sbquo ‚ bdquo „ thinsp   ensp   emsp  ".match(/\w+ \S?/g) ?? []).map((p) => { const [k, v] = p.split(" "); return [k!, v || " "]; }));
export const decode = (s: string): string =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return Object.hasOwn(LETTERS, code) ? LETTERS[code]! : Object.hasOwn(ENTITIES, code.toLowerCase()) ? ENTITIES[code.toLowerCase()]! : whole;
    const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : +code.slice(1);
    // The numbers in between are halves of a letter.
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
const attr = (tag: string, name: string) => decode(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? "").trim();

/*
 * The next three walk through a page once, from the start to the end. A pattern that looks for its end again from every
 * "<" is shorter, but a page made for that would keep the whole app busy for hours.
 */

/** Cuts the page into tags and the text between them. */
function* pieces(html: string): Generator<{ tag: boolean; text: string }> {
  const start = /<(?=[a-z/!?])/gi;
  for (let at = 0; ; ) {
    start.lastIndex = at;
    const from = start.exec(html)?.index ?? html.length;
    if (from > at) yield { tag: false, text: html.slice(at, from) };
    const end = html.indexOf(">", from);
    if (end < 0) return;
    yield { tag: true, text: html.slice(from, end + 1) };
    at = end + 1;
  }
}

/** Takes out whole parts, such as programs, with everything in them. */
function without(html: string, parts: RegExp): string {
  const open = new Set<string>();
  let out = "";
  let at = 0;
  for (const m of html.matchAll(parts)) {
    const name = m[0].slice(1).toLowerCase();
    if (m.index < at || open.has(name)) continue;
    const end = name === "!--" ? /-->/g : new RegExp(`</${name}\\s*>`, "gi");
    end.lastIndex = m.index + 2;
    // When the end is missing once, it is missing for all that follow.
    if (!end.exec(html)) { open.add(name); continue; }
    out += `${html.slice(at, m.index)} `;
    at = end.lastIndex;
  }
  return out + html.slice(at);
}

/** The parts that are written for search engines. */
function dataOf(html: string): string[] {
  const found: string[] = [];
  const open = /<script\b/gi, close = /<\/script\s*>/gi;
  for (let at = 0; found.length < 30; ) {
    open.lastIndex = at;
    const from = open.exec(html)?.index ?? -1;
    const start = from < 0 ? -1 : html.indexOf(">", from) + 1;
    if (start < 1) break;
    close.lastIndex = start;
    const end = close.exec(html);
    if (!end) break;
    if (/ld\+json/i.test(html.slice(from, Math.min(start, from + 500))) && end.index - start < 500_000) found.push(html.slice(start, end.index).trim());
    at = close.lastIndex;
  }
  return found;
}

function titleOf(html: string): string {
  const open = html.search(/<title\b/i);
  const from = open < 0 ? 0 : html.indexOf(">", open) + 1;
  const rest = from ? html.slice(from) : "";
  return decode(rest.slice(0, Math.max(rest.search(/<\/title\s*>/i), 0))).trim();
}

export function parsePage(html: string, address: string): Page {
  const absolute = (href: string) => (URL.canParse(href, address) ? new URL(href, address).href : "");
  const tags = Array.from(pieces(html)).filter((p) => p.tag).map((p) => p.text);
  const some = (kind: RegExp, most: number) => tags.filter((t) => kind.test(t)).slice(0, most);
  const metas = some(/^<meta\b/i, 500);
  const meta = (...names: string[]) => metas.filter((m) => names.includes((attr(m, "name") || attr(m, "property")).toLowerCase())).map((m) => attr(m, "content")).find(Boolean) ?? "";

  const colors = new Map<string, number>();
  const theme = meta("theme-color");
  if (/^#[\da-f]{6}$/i.test(theme)) colors.set(theme.toLowerCase(), 1000);
  for (const m of html.matchAll(/#([\da-f]{6})\b/gi)) {
    const hex = `#${m[1]!.toLowerCase()}`;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 40) colors.set(hex, (colors.get(hex) ?? 0) + 1); // greys say nothing about a brand
  }

  const images = some(/^<img\b/i, 1_000).map((t) => ({ url: absolute(attr(t, "src")), hint: `${attr(t, "alt")} ${attr(t, "class")} ${attr(t, "id")} ${attr(t, "src")}` }));
  for (const t of some(/^<link\b/i, 500)) if (/apple-touch-icon/i.test(attr(t, "rel"))) images.push({ url: absolute(attr(t, "href")), hint: "logo icon" });

  const feeds = some(/^<link\b/i, 500).filter((t) => /\balternate\b/i.test(attr(t, "rel")) && /^application\/(rss|atom)\+xml/i.test(attr(t, "type"))).map((t) => absolute(attr(t, "href")));

  const words: string[] = [];
  const links: Page["links"] = [];
  let link: { href: string; from: number } | null = null;
  for (const { tag, text } of pieces(without(html, /<(?:!--|(?:head|script|style|noscript|svg|template|iframe)\b)/gi))) {
    if (!tag) words.push(text);
    else if (/^<a\b/i.test(text)) link = { href: attr(text, "href"), from: words.length };
    else if (link && /^<\/a\b/i.test(text)) {
      const url = absolute(link.href).split("#")[0]!;
      if (/^https?:/.test(url) && links.length < 5_000) links.push({ url, label: decode(words.slice(link.from).join("")).replace(/\s+/g, " ").trim() });
      link = null;
    }
    if (tag) words.push(/^<(?:br|\/p|\/div|\/li|\/h\d|\/tr|\/section|\/header|\/footer)\b/i.test(text) ? "\n" : " ");
  }
  const text = decode(words.join(""))
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s\n]*/g, "\n")
    .trim();
  return {
    url: address,
    title: titleOf(html) || meta("og:title"),
    description: meta("description", "og:description"),
    text,
    links,
    feeds: [...new Set(feeds.filter((f) => /^https?:/.test(f)))],
    images: images.filter((i) => /^https?:/.test(i.url)),
    colors: [...colors].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c]) => c),
    data: dataOf(html),
  };
}

/** Browsers show a warning in the place of such a page. */
const CERTIFICATE = ["CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID"];

/**
 * What is wrong with a link, in words for the owner, or null. Many websites turn programs away although every person
 * can open them, so only clear answers count.
 */
export async function brokenLink(ctx: Ctx, address: string, own: boolean): Promise<string | null> {
  if (!URL.canParse(address)) return "is not a complete web address.";
  let url = new URL(address);
  try {
    for (let hop = 0; hop < 6; hop++) {
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      const r = await get(url, !!ctx.allowPrivatePages, false);
      if (r.status >= 300 && r.status < 400 && r.location && URL.canParse(r.location, url)) {
        url = new URL(r.location, url);
        continue;
      }
      if (r.status === 404 || r.status === 410) return "leads to a page that does not exist.";
      // Some shops answer 503 to every program.
      return r.status >= 500 && (own || r.status !== 503) ? `does not open right now (error ${r.status}).` : null;
    }
    return "sends its visitors around in a circle.";
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "ENOTFOUND") return "was not found. Is it spelled right?";
    if (code === "ECONNREFUSED") return "does not open right now.";
    if (CERTIFICATE.includes(code)) return "opens with a security warning, because its certificate is not valid.";
    return e instanceof UserError && e.message === REFUSED ? "works only inside your own network, not for your readers." : null;
  }
}

export interface Opened { url: string; status: number; type: string; text: string }

/** Opens an address and follows it when it has moved. `before` is asked about every address on the way and can say no with an error. */
export async function open(ctx: Ctx, address: string, o: { accept?: string; types?: RegExp; before?: (url: URL) => Promise<void> } = {}): Promise<Opened> {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(address.trim()) ? address.trim() : `https://${address.trim()}`);
  } catch {
    throw new UserError("This is not a valid web address.");
  }
  for (let hop = 0; hop < 6; hop++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new UserError("Only web pages can be opened.");
    if (url.username || url.password) throw new UserError("The web address must not contain login details.");
    await o.before?.(url);
    const r = await get(url, !!ctx.allowPrivatePages, true, o.accept);
    if (r.status >= 300 && r.status < 400 && r.location) {
      url = new URL(r.location, url);
      continue;
    }
    if (r.status < 400 && !(o.types ?? /text\/|xml|^$/).test(r.type)) throw new UserError("This address is a file, not a web page.");
    const charset = /charset=["']?([\w-]+)/i.exec(r.type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(r.body.subarray(0, 2048).toString("latin1"))?.[1] ?? "utf-8";
    let text: string;
    try {
      text = new TextDecoder(charset).decode(r.body);
    } catch {
      text = r.body.toString("utf8");
    }
    return { url: url.href, status: r.status, type: r.type, text };
  }
  throw new UserError("The page redirects too many times.");
}

export async function readPage(ctx: Ctx, address: string, before?: (url: URL) => Promise<void>): Promise<Page> {
  const r = await open(ctx, address, { before });
  if (r.status >= 400) throw new UserError(`The page answered with error ${r.status}.`);
  return parsePage(r.text, r.url);
}

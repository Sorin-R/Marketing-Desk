import { type Form, type FoundCompetitor, isRead, maybeMastodon, PLACE_NAMES, type PlaceKind, type Spot, spotFrom } from "../shared/competitors.ts";
import type { Numbers } from "../shared/results.ts";
import { connectorCtx, freshCredentials, listAccounts } from "./accounts.ts";
import { connector } from "./connectors/index.ts";
import { type Look, PublishError } from "./connectors/types.ts";
import { type Ctx, UserError } from "./context.ts";
import { type News, readFeed, robots, sitemapsIn } from "./feeds.ts";
import { type Opened, open, type Page, parsePage } from "./page.ts";
import { addressesOf } from "./sitemap.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Something could not be read. `wait`: how long the app leaves it alone. */
export class NotRead extends Error {
  wait: number;
  /** The website is there. It only does not want programs. */
  answered: boolean;
  constructor(message: string, wait = 6 * HOUR, answered = false) {
    super(message);
    this.wait = wait;
    this.answered = answered;
  }
}
const DAYS = 24 * HOUR;

/**
 * Visits the websites of others as a guest should: it asks robots.txt first, says who it is, and leaves some time
 * between two visits to the same website.
 */
export class Visitor {
  #ctx: Ctx;
  #rules = new Map<string, { until: number; may: (path: string) => boolean; sitemaps: string[] }>();
  #next = new Map<string, number>();
  /** Milliseconds between two visits. */
  gap = 1_000;

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  async #turn(origin: string): Promise<void> {
    const at = Math.max(Date.now(), this.#next.get(origin) ?? 0);
    this.#next.set(origin, at + this.gap);
    if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
  }

  async #known(url: URL) {
    const known = this.#rules.get(url.origin);
    if (known && known.until > this.#ctx.now()) return known;
    const r = await open(this.#ctx, `${url.origin}/robots.txt`, { accept: "text/plain,*/*;q=0.5", types: /./ });
    // Without the file, everything is allowed. When the website cannot say it right now, nothing is.
    if (r.status >= 500) throw new NotRead(`${url.host} has a problem on its side right now.`);
    // Some websites answer every wrong address with their home page.
    const none = r.status >= 400 || /html/i.test(r.type);
    const rules = { until: this.#ctx.now() + DAYS, may: none ? () => true : robots(r.text), sitemaps: none ? [] : sitemapsIn(r.text) };
    if (this.#rules.size > 200) this.#rules.clear();
    this.#rules.set(url.origin, rules);
    return rules;
  }
  #may = async (url: URL): Promise<boolean> => (await this.#known(url)).may(url.pathname + url.search);

  /** Where the website itself says that the list of its pages is. */
  async sitemaps(origin: string): Promise<string[]> {
    try {
      return (await this.#known(new URL(origin))).sitemaps;
    } catch (e) {
      throw e instanceof UserError ? new NotRead(e.message) : e;
    }
  }

  /** Opens an address of a website, if the website allows it. */
  async open(address: string, accept?: string, types?: RegExp): Promise<Opened> {
    try {
      const r = await open(this.#ctx, address, {
        accept, types,
        before: async (url) => {
          if (!(await this.#may(url))) throw new NotRead(`${url.host} does not want programs to read this page, so the app leaves it alone. You can still open it yourself.`, 7 * DAYS, true);
          await this.#turn(url.origin);
        },
      });
      if (r.status === 404 || r.status === 410) throw new NotRead("This page no longer exists.", 3 * DAYS);
      if (r.status === 401 || r.status === 403 || r.status === 429) throw new NotRead(`${new URL(r.url).host} turns programs away. You can still open it yourself.`, 3 * DAYS, true);
      if (r.status >= 400) throw new NotRead(`${new URL(r.url).host} answered with error ${r.status}.`);
      return r;
    } catch (e) {
      throw e instanceof UserError ? new NotRead(e.message) : e;
    }
  }

  page = async (address: string): Promise<Page> => { const r = await this.open(address); return parsePage(r.text, r.url); };
  /** null: there is something, but no news. */
  feed = async (address: string): Promise<News[] | null> => { const r = await this.open(address, "application/rss+xml,application/atom+xml,application/xml;q=0.9,text/xml;q=0.8"); return readFeed(r.text, r.url); };

  /** Asks a server for data. Such an address is made for programs, and its server says no by itself if it does not want to answer. */
  async data<T>(address: string): Promise<T> {
    let r: Opened;
    try {
      await this.#turn(new URL(address).origin);
      r = await open(this.#ctx, address, { accept: "application/json", types: /json/ });
    } catch (e) {
      throw e instanceof UserError ? new NotRead(`${new URL(address).host} could not be reached.`) : e;
    }
    if (r.status === 404 || r.status === 410) throw new NotRead(`${new URL(address).host} knows nobody with this name.`, 3 * DAYS);
    if (r.status === 401 || r.status === 403 || r.status === 422) throw new NotRead(`${new URL(address).host} shows this only to people who are signed in there.`, 3 * DAYS);
    if (r.status >= 400) throw new NotRead(`${new URL(address).host} answered with error ${r.status}.`);
    try {
      return JSON.parse(r.text) as T;
    } catch {
      throw new NotRead(`${new URL(address).host} sent an answer that could not be read.`);
    }
  }
}

interface Toot { id: string; created_at: string; content?: string; spoiler_text?: string; url?: string | null; reblog?: unknown; media_attachments?: { type?: string }[]; favourites_count?: number; replies_count?: number; reblogs_count?: number; quotes_count?: number }
async function mastodonLook(visitor: Visitor, spot: Spot): Promise<Look> {
  const { origin } = new URL(spot.url);
  const name = spot.handle.split("@")[0]!;
  const who = await visitor.data<{ id?: string; followers_count?: number; statuses_count?: number; display_name?: string; note?: string; fields?: { value?: string }[] }>(`${origin}/api/v1/accounts/lookup?${new URLSearchParams({ acct: name })}`);
  if (typeof who.id !== "string" || !/^[\w-]+$/.test(who.id)) throw new NotRead(`${new URL(origin).host} knows nobody with this name.`, 3 * DAYS);
  const list = await visitor.data<Toot[]>(`${origin}/api/v1/accounts/${who.id}/statuses?exclude_replies=true&exclude_reblogs=true&limit=30`);
  return {
    followers: who.followers_count, total: who.statuses_count,
    profile: { name: who.display_name, about: parsePage((who.note ?? "").slice(0, 20_000), origin).text, link: parsePage((who.fields?.map((f) => f.value).find((v) => v?.includes("href=")) ?? "").slice(0, 2_000), origin).links[0]?.url },
    posts: (Array.isArray(list) ? list : []).filter((t) => !t.reblog).map((t) => ({
      id: t.id, at: Date.parse(t.created_at), url: t.url ?? null, form: t.media_attachments?.some((m) => m.type === "video" || m.type === "gifv") ? "video" as const : t.media_attachments?.length ? "picture" as const : "text" as const,
      text: [t.spoiler_text ?? "", parsePage((t.content ?? "").slice(0, 50_000), origin).text].filter(Boolean).join("\n"),
      numbers: { likes: t.favourites_count, comments: t.replies_count, shares: t.reblogs_count === undefined ? undefined : t.reblogs_count + (t.quotes_count ?? 0) } as Numbers,
    })),
  };
}

/** Bluesky shows everything without a login. Instagram and YouTube answer the owner's own connection. */
async function networkLook(ctx: Ctx, spot: Spot): Promise<Look> {
  const c = connector(ctx, spot.kind)!;
  if (spot.kind === "bluesky") return c.look!(connectorCtx(ctx, c, {}), spot.handle);
  const own = listAccounts(ctx).filter((a) => a.network === spot.kind);
  const working = own.find((a) => a.status === "ok");
  if (!working) throw new NotRead(own.length ? `Your own ${PLACE_NAMES[spot.kind]} needs to be connected again on the page Channels. The app reads others with it.` : `Connect your own ${PLACE_NAMES[spot.kind]} on the page Channels. The app reads others with it.`, HOUR);
  return c.look!(connectorCtx(ctx, c, await freshCredentials(ctx, working.id)), spot.handle);
}

const MOST_LINES = 3_000;
/** What a visitor reads on a page, line by line. */
const linesOf = (p: Page): string[] => p.text.split("\n").map((l) => l.trim().slice(0, 300)).filter((l) => l.length > 1).slice(0, MOST_LINES);

export interface Seen extends Partial<Look> {
  /** The text of a page. */
  lines?: string[];
  /** What the page tells search engines about its products. */
  data?: string[];
  /** All pages of a website. */
  addresses?: string[];
}

/** Looks at one place. Says in words for the owner why something could not be read. */
export async function look(ctx: Ctx, visitor: Visitor, spot: Spot): Promise<Seen> {
  if (spot.kind === "page") {
    const page = await visitor.page(spot.url);
    const lines = linesOf(page);
    if (lines.join("").length < 40) throw new NotRead("This page shows its text only in a browser, so the app cannot read it.", 7 * DAYS);
    return { lines, data: page.data };
  }
  if (spot.kind === "site") return { addresses: await addressesOf(visitor, new URL(spot.url).origin) };
  if (spot.kind === "feed") {
    const news = await visitor.feed(spot.url);
    if (!news) throw new NotRead("There is no list of news at this address any more.", 3 * DAYS);
    return { posts: news.map((n) => ({ id: n.id, at: n.at, text: [n.title, n.text].filter(Boolean).join("\n"), url: n.url, form: "article" as Form, numbers: {} })) };
  }
  if (spot.kind === "mastodon") return mastodonLook(visitor, spot);
  try {
    return await networkLook(ctx, spot);
  } catch (e) {
    if (!(e instanceof PublishError)) throw e;
    throw new NotRead(e.message, e.kind === "retry" ? Math.max(HOUR, e.retryAfter ?? 0) : e.code === 110 ? 3 * DAYS : 6 * HOUR);
  }
}

/** The website as a whole, where the app looks for new pages. */
export const siteSpot = (origin: string): Spot => ({ kind: "site", handle: origin, url: `${origin}/` });

const NEWS = /blog|news|journal|magazin|stories|aktuell|noutat|noutăț|știri|stiri|actualit|noticia|notizie|articol/i;
/** Of these pages, the ones where a change matters most stand first. The first two are ticked in the window. */
const MONEY = /pric|tarif|preis|preț|pret|precio|prezzi|prix|offer|ofert|angebot|deal|promo|rabat|reducer|soldes|sconti/i;
/** A link with a whole sentence describes the page, and any word can stand in it. */
const LONG_LABEL = 40;
const WORTH = /pric|tarif|preis|preț|pret|preturi|precio|prezzi|prix|offer|ofert|angebot|deal|sale|promo|rabat|reducer|soldes|sconti|menu|meniu|carte|speise|package|pachet|plan|service|servici|leistung/i;

export function nameFrom(page: Page): string {
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  const own = host.split(".").slice(0, -1).sort((a, b) => b.length - a.length)[0] ?? host;
  const flat = (s: string) => s.normalize("NFD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const parts = page.title.split(/\s+[|–—·•»-]\s+|:\s+/).map((p) => p.trim()).filter((p) => p && p.length <= 60);
  return parts.find((p) => flat(p) === flat(own)) ?? parts.find((p) => flat(p).length > 2 && (flat(own).includes(flat(p)) || flat(p).includes(flat(own)))) ?? own.charAt(0).toUpperCase() + own.slice(1);
}

/** Links to other pages of the same website, without files. */
const insideOf = (home: Page) => home.links.filter((l) => new URL(l.url).origin === new URL(home.url).origin && l.url !== home.url && !/\.(pdf|jpe?g|png|zip|webp|mp4|xml)$/i.test(new URL(l.url).pathname));

/** Where a program finds the news of this website: named on the page, on the page of its blog, or at the usual place. */
export async function feedOf(visitor: Visitor, home: Page): Promise<string | null> {
  const candidates = home.feeds.filter((f) => !/comments/i.test(f)).slice(0, 2);
  const blog = insideOf(home).find((l) => NEWS.test(new URL(l.url).pathname) || NEWS.test(l.label));
  if (!candidates.length && blog) candidates.push(...(await visitor.page(blog.url).then((p) => p.feeds, () => [])).filter((f) => !/comments/i.test(f)).slice(0, 2));
  if (!candidates.length) candidates.push(`${new URL(home.url).origin}/feed/`);
  for (const f of candidates) if ((await visitor.feed(f).catch(() => null))?.length) return f;
  return null;
}

/** The list of news at an address that somebody typed: the address itself, or the list that the website names. */
export async function feedAt(visitor: Visitor, address: string): Promise<string | null> {
  const full = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
  if (!URL.canParse(full) || !new URL(full).hostname.includes(".")) throw new UserError("Type the address of a website, for example your-shop.com/blog.");
  try {
    const r = await visitor.open(full, "text/html,application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.5");
    return readFeed(r.text, r.url)?.length ? r.url : await feedOf(visitor, parsePage(r.text, r.url));
  } catch (e) {
    throw e instanceof NotRead ? new UserError(e.message) : e;
  }
}

/** Looks for the channels and the interesting pages of a website. Nothing is saved: the owner says first what is right. */
export async function findCompetitor(visitor: Visitor, address: string): Promise<FoundCompetitor> {
  const only = spotFrom(address);
  if (only) return { name: only.handle.replace(/^@/, "").split("@")[0]!, site: "", about: "", spots: [only], pages: [], note: null };
  const full = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
  if (!URL.canParse(full) || !new URL(full).hostname.includes(".")) throw new UserError("Type the address of a website, for example their-shop.com, or of a profile.");
  let home: Page;
  try {
    home = await visitor.page(full);
  } catch (e) {
    if (!(e instanceof NotRead)) throw e;
    const url = new URL(full);
    const own = url.hostname.replace(/^www\./, "").split(".")[0]!;
    return { name: own.charAt(0).toUpperCase() + own.slice(1), site: url.origin, about: "", spots: [], pages: [], note: e.message };
  }
  const { origin } = new URL(home.url);
  const found = new Map<string, Spot>();
  const perKind = new Map<PlaceKind, number>();
  const add = (s: Spot | null) => {
    if (!s || found.has(`${s.kind} ${s.handle}`) || (perKind.get(s.kind) ?? 0) >= 2) return;
    found.set(`${s.kind} ${s.handle}`, s);
    perKind.set(s.kind, (perKind.get(s.kind) ?? 0) + 1);
  };
  for (const l of home.links) add(spotFrom(l.url));
  for (const s of new Map(home.links.flatMap((l) => { const m = maybeMastodon(l.url); return m && new URL(l.url).origin !== origin ? [[m.handle, m] as const] : []; })).values()) {
    if ((perKind.get("mastodon") ?? 0) < 1 && (await mastodonLook(visitor, s).then(() => true, () => false))) add(s);
  }

  const inside = insideOf(home);
  const feed = await feedOf(visitor, home);
  if (feed) add({ kind: "feed", handle: feed, url: feed });

  add(siteSpot(origin));
  const pages = new Map<string, { url: string; label: string }>();
  for (const l of inside) if (WORTH.test(`${decodeURI_(new URL(l.url).pathname)} ${l.label.length > LONG_LABEL ? "" : l.label}`) && !/login|cart|checkout|account|privacy|terms|cookie/i.test(l.url)) pages.set(l.url, pages.get(l.url) ?? { url: l.url, label: l.label.slice(0, 80) || new URL(l.url).pathname });
  const order = (s: Spot) => (isRead(s.kind) ? 0 : 1);
  return { name: nameFrom(home).slice(0, 80), site: origin, about: home.description.slice(0, 500), spots: [...found.values()].sort((a, b) => order(a) - order(b)), pages: [...pages.values()].sort((a, b) => Number(MONEY.test(b.url + b.label)) - Number(MONEY.test(a.url + a.label))).slice(0, 6), note: null };
}
const decodeURI_ = (s: string) => { try { return decodeURI(s); } catch { return s; } };

/** What an address is that the owner typed in for one competitor. `as`: the search has found it, so nobody has to look again. */
export async function spotAt(visitor: Visitor, address: string, as?: "feed" | "page" | "mastodon" | "site"): Promise<Spot> {
  const known = spotFrom(address);
  if (known) return known;
  const full = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
  if (!URL.canParse(full) || !new URL(full).hostname.includes(".")) throw new UserError("Type a web address, for example their-shop.com/prices, or the address of a profile.");
  const url = new URL(full);
  url.hash = "";
  const fedi = maybeMastodon(url.href);
  if (as === "mastodon" && fedi) return fedi;
  if (as === "site") return siteSpot(url.origin);
  if (as === "feed" || as === "page") return { kind: as, handle: url.href, url: url.href };
  if (fedi && (await mastodonLook(visitor, fedi).then(() => true, () => false))) return fedi;
  try {
    const r = await visitor.open(url.href, "text/html,application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.5");
    return { kind: readFeed(r.text, r.url)?.length ? "feed" : "page", handle: url.href, url: url.href };
  } catch (e) {
    throw e instanceof NotRead ? new UserError(e.message) : e;
  }
}

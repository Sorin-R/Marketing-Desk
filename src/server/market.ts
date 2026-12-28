import { differences } from "../shared/competitors.ts";
import { change, type EventKind, type MarketView, type OfferView, PAGE_KINDS, type PageKind, percent, priceText, type PriceView, type Weight } from "../shared/events.ts";
import { ALIKE, comparePrices, keyOf, likeness, moneyIn, type Offer, offerKey, type Price, pricesOf, readOffers, readPrices, saysMoney, showWhole, wordsOf } from "../shared/prices.ts";
import { utcToLocal } from "../shared/time.ts";
import { getBrain } from "./brain.ts";
import { type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run } from "./db.ts";
import { kindOf, markOf, MOST_ADDRESSES, nameFromAddress } from "./sitemap.ts";
import type { Visitor } from "./sources.ts";

const DAY = 86_400_000;
/** Prices, offers and changes stay for one year. */
export const KEEP = 365 * DAY;
/** So many new pages are opened to read their title. */
const TITLES = 5;
/** More new pages than this in one day: the website was built anew, or it moved. */
const FLOOD = 30;
/** Something that comes back so soon was never really gone. Shops hide a product for a day when it is sold out. */
const BACK = 30 * DAY;

/** Something that happened, found by simple rules. */
export interface Happening { kind: EventKind; /** Never told twice for the same competitor. */ stamp: string; title: string; before?: string; after?: string; url: string | null; weight: Weight; why: string; move: string }
export interface Place { id: number; competitor_id: number; url: string; seen: string | null; priced: number }
interface PriceRow { id: number; place_id: number; key: string; name: string; amount: number; currency: string; unit: string; least: number; was: number | null; line: string; since: number; until: number | null; first: number; find_id: number | null }
interface OfferRow { id: number; place_id: number; key: string; text: string; starts: string | null; ends: string | null; since: number; until: number | null; first: number; find_id: number | null }
/** What stood in something that the owner added. */
export interface Found { id: number; at: number; prices: Omit<Price, "line">[]; offers: Offer[] }
export interface NewPage { url: string; title: string; kind: PageKind }

const asPrice = (r: PriceRow): Price => ({ name: r.name, amount: r.amount, currency: r.currency, unit: r.unit, least: !!r.least, was: r.was, line: r.line });
const lines = (list: string[], most = 8): string => [...list.slice(0, most).map((l) => l.slice(0, 200)), ...(list.length > most ? [`and ${list.length - most} more`] : [])].join("\n");
const cut = (s: string, most: number): string => (s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s);
export const pathOf = (url: string): string => { try { const u = new URL(url); return u.pathname === "/" ? u.hostname.replace(/^www\./, "") : decodeURI(u.pathname); } catch { return url; } };

/** An own price is free text, such as "from £6.50" or only "6.50". Then it has the money of the other one. */
function ownPrice(text: string, currency: string): Price | null {
  const bare = /^\s*\d[\d.,]*\s*$/.test(text);
  return readPrices([`Own product: ${text.trim()}${bare ? ` ${currency}` : ""}`]).prices[0] ?? null;
}
const SAME_UNIT = ["", "piece", "visit"];
const sameUnit = (a: string, b: string) => a === b || (SAME_UNIT.includes(a) && SAME_UNIT.includes(b));

/** What competitors sell and for how much, read from their pages without an AI. */
export class Market {
  #ctx: Ctx;
  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  #today = (now: number): string => utcToLocal(now, getSettings(this.#ctx).timezone).slice(0, 10);
  #products = () => getBrain(this.#ctx).products.filter((p) => p.name.trim());

  /** The own product beside one of theirs: what the owner chose, or else one with a similar name. */
  #own(p: Price, chosen: string | undefined): PriceView["own"] {
    const list = this.#products();
    const best = chosen !== undefined ? list.find((o) => o.name === chosen) : list.map((o) => ({ o, like: likeness(o.name, p.name) })).filter((x) => x.like >= ALIKE).sort((a, b) => b.like - a.like)[0]?.o;
    if (!best) return null;
    const mine = best.price.trim() ? ownPrice(best.price, p.currency) : null;
    // "from £20" and "£25" say nothing about which one is cheaper.
    const fair = mine && mine.currency === p.currency && sameUnit(mine.unit, p.unit) && mine.least === p.least && mine.amount > 0;
    return { name: best.name, price: best.price.trim(), gap: fair ? p.amount / mine.amount - 1 : null };
  }
  #pair = (place: number, key: string): string | undefined => one<{ own: string }>(this.#ctx.db, "SELECT own FROM competitor_pairs WHERE place_id = ? AND key = ?", place, key)?.own;

  #insert(place: number, p: Price, now: number, first: boolean, find: number | null = null): void {
    run(this.#ctx.db, "INSERT INTO competitor_prices (place_id, key, name, amount, currency, unit, least, was, line, since, first, find_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", place, keyOf(p), p.name, p.amount, p.currency, p.unit, Number(p.least), p.was, p.line.slice(0, 300), now, Number(first), find);
  }

  /**
   * Keeps the prices and offers of something that the owner added, and tells which prices are different from the last time.
   * A leaflet never shows everything that a business sells, so nothing is gone because it is missing there. They have to come in their order.
   */
  found(competitor: number, f: Found): Happening[] {
    const { db } = this.#ctx;
    const place = this.#shelf(competitor);
    const news: Happening[] = [], moved: { before: Price; after: Price }[] = [];
    for (const p of new Map(f.prices.map((x) => [keyOf(x), { ...x, line: `${x.name}: ${showWhole(x)}` }])).values()) {
      const old = one<PriceRow>(db, "SELECT * FROM competitor_prices WHERE place_id = ? AND key = ? AND until IS NULL", place.id, keyOf(p));
      if (old && old.amount === p.amount && old.currency === p.currency) continue;
      if (old) run(db, "UPDATE competitor_prices SET until = ? WHERE id = ?", f.at, old.id);
      this.#insert(place.id, p, f.at, !old, f.id);
      if (old?.currency === p.currency) moved.push({ before: asPrice(old), after: p });
    }
    for (const o of f.offers) {
      const old = one<{ id: number }>(db, "SELECT id FROM competitor_offers WHERE place_id = ? AND key = ?", place.id, offerKey(o));
      if (!old) run(db, "INSERT INTO competitor_offers (place_id, key, text, starts, ends, since, find_id) VALUES (?, ?, ?, ?, ?, ?, ?)", place.id, offerKey(o), o.text, o.starts, o.ends, f.at, f.id);
    }
    this.#priceNews(place, moved, this.#today(f.at), (h) => news.push({ url: null, ...h, stamp: `${h.stamp}:${f.id}` }));
    return news;
  }
  /** Something was taken out again, or belongs to somebody else. So everything that is left is put in once more, in its order. */
  foundAgain(competitor: number, list: Found[]): void {
    const { id } = this.#shelf(competitor);
    run(this.#ctx.db, "DELETE FROM competitor_prices WHERE place_id = ?", id);
    run(this.#ctx.db, "DELETE FROM competitor_offers WHERE place_id = ?", id);
    for (const f of list) this.found(competitor, f);
  }
  #shelf(competitor: number): Place {
    const { db } = this.#ctx;
    run(db, "INSERT OR IGNORE INTO competitor_places (competitor_id, kind, handle, url) VALUES (?, 'found', 'found', '')", competitor);
    return one<Place>(db, "SELECT * FROM competitor_places WHERE competitor_id = ? AND kind = 'found'", competitor)!;
  }

  /**
   * Keeps what stands on a page now, and tells what is different from the last time. `read`: the prices that an AI found.
   * null: the page has not changed since the AI read it.
   */
  page(place: Place, page: { lines: string[]; data?: string[]; read?: Price[] | null }, now: number): { news: Happening[]; note: string | null } {
    const { db } = this.#ctx;
    const news: Happening[] = [];
    const today = this.#today(now);
    const add = (h: Omit<Happening, "url"> & { url?: string }) => news.push({ url: place.url, ...h });
    const started = place.priced === 1;
    let note: string | null = null;

    // Prices
    const old = all<PriceRow>(db, "SELECT * FROM competitor_prices WHERE place_id = ? AND until IS NULL ORDER BY id", place.id);
    const own = page.read !== undefined;
    const { prices, unnamed } = own ? { prices: page.read ?? [], unnamed: 0 } : pricesOf(page.lines, page.data ?? []);
    if (!own) run(db, "UPDATE competitor_places SET mixed = ? WHERE id = ?", Number(unnamed >= 3 && unnamed > (unnamed + prices.length) * 0.4), place.id);
    if (page.read === null) {
      // Nothing new to compare.
    } else if (!prices.length && old.length >= 3) {
      note = "The app found no prices on this page today, so it still shows the last ones. Open the page to see whether it was rebuilt.";
    } else {
      const { changed, renamed, same, gone, added } = comparePrices(old.map((r) => ({ ...asPrice(r), row: r })), prices);
      const swapped = changed.filter((m) => m.before.currency !== m.after.currency).length;
      // Another shop system, or the page of another country. Then nothing can be said about single prices.
      const rebuilt = started && old.length >= 5 && (gone.length > old.length * 0.6 || swapped > old.length * 0.6) && prices.length > 0;
      const end = (r: PriceRow) => run(db, "UPDATE competitor_prices SET until = ? WHERE id = ?", now, r.id);
      if (!started || rebuilt) {
        for (const r of old) end(r);
        for (const p of prices) this.#insert(place.id, p, now, true);
        if (rebuilt) add({ kind: "product", stamp: `rebuilt:${place.id}:${today}`, title: `The prices on “${pathOf(place.url)}” are listed in a new way`, before: lines(old.map((r) => `${r.name}: ${showWhole(asPrice(r))}`)), after: lines(prices.map((p) => `${p.name}: ${showWhole(p)}`)), weight: 1, why: "The page looks rebuilt, so the app cannot say which single prices are new.", move: "Have a look at the page once." });
      } else {
        for (const m of same) if (m.before.row.line !== m.after.line) run(db, "UPDATE competitor_prices SET line = ? WHERE id = ?", m.after.line.slice(0, 300), m.before.row.id);
        for (const m of renamed) {
          run(db, "UPDATE competitor_prices SET key = ?, name = ?, line = ? WHERE place_id = ? AND key = ?", keyOf(m.after), m.after.name, m.after.line.slice(0, 300), place.id, m.before.row.key);
          run(db, "UPDATE OR REPLACE competitor_pairs SET key = ? WHERE place_id = ? AND key = ?", keyOf(m.after), place.id, m.before.row.key);
        }
        for (const m of changed) {
          end(m.before.row);
          this.#insert(place.id, m.after, now, false);
        }
        for (const p of gone) end(p.row);
        const moved: { before: Price; after: Price }[] = [...changed];
        const really = added.filter((p) => {
          const back = one<PriceRow>(db, "SELECT * FROM competitor_prices WHERE place_id = ? AND key = ? AND until > ? ORDER BY until DESC LIMIT 1", place.id, keyOf(p), now - BACK);
          if (back && back.amount === p.amount && back.currency === p.currency) {
            run(db, "UPDATE competitor_prices SET until = NULL, was = ?, line = ? WHERE id = ?", p.was, p.line.slice(0, 300), back.id);
            return false;
          }
          this.#insert(place.id, p, now, false);
          if (back) moved.push({ before: asPrice(back), after: p });
          return !back;
        });
        this.#priceNews(place, moved.filter((m) => m.before.amount !== m.after.amount && m.before.currency === m.after.currency), today, add);
        if (really.length) {
          add({
            kind: "product", stamp: `new:${place.id}:${today}`, title: cut(really.length === 1 ? `New: ${really[0]!.name}, ${showWhole(really[0]!)}` : `${really.length} new products with a price`, 160), after: lines(really.map((p) => p.line)), weight: 2,
            why: "This was not on the page before, so they sell something new or show it for the first time.", move: "If you have something like it, show yours this week.",
          });
        }
        if (gone.length) {
          add({
            kind: "product", stamp: `gone:${place.id}:${today}`, title: cut(gone.length === 1 ? `No longer there: ${gone[0]!.name}, ${showWhole(gone[0]!)}` : `${gone.length} products are no longer there`, 160), before: lines(gone.map((p) => p.line)), weight: 1,
            why: "They may have stopped selling it, or it is sold out.", move: "If people can get it from you, say so.",
          });
        }
      }
    }

    // Offers
    const there = all<OfferRow>(db, "SELECT * FROM competitor_offers WHERE place_id = ? AND until IS NULL ORDER BY id", place.id);
    const offers = readOffers(page.lines, today);
    const left = new Map(there.map((o) => [o.key, o]));
    const fresh: Offer[] = [];
    /** The numbers that make an offer another offer. A countdown is no such number. */
    const worth = (t: string) => [...(t.match(/\d+(?=\s?%)/g) ?? []), ...moneyIn(t).map((m) => m.amount)].join(" ");
    for (const o of offers) {
      const known = left.get(offerKey(o)) ?? [...left.values()].find((x) => likeness(x.text, o.text) >= 0.8 && worth(x.text) === worth(o.text));
      if (known) {
        left.delete(known.key);
        run(db, "UPDATE competitor_offers SET key = ?, text = ?, starts = ?, ends = ? WHERE id = ?", offerKey(o), o.text, o.starts, o.ends, known.id);
        continue;
      }
      const back = one<{ id: number }>(db, "SELECT id FROM competitor_offers WHERE place_id = ? AND key = ? AND until > ? ORDER BY until DESC LIMIT 1", place.id, offerKey(o), now - BACK);
      if (back) { run(db, "UPDATE competitor_offers SET until = NULL WHERE id = ?", back.id); continue; }
      run(db, "INSERT INTO competitor_offers (place_id, key, text, starts, ends, since, first) VALUES (?, ?, ?, ?, ?, ?, ?)", place.id, offerKey(o), o.text, o.starts, o.ends, now, Number(!started));
      if (!o.ends || o.ends >= today) fresh.push(o);
    }
    for (const o of left.values()) run(db, "UPDATE competitor_offers SET until = ? WHERE id = ?", now, o.id);
    if (started && fresh.length) {
      const [o] = fresh as [Offer];
      add({
        kind: "offer", stamp: `offer:${place.id}:${today}`, title: cut(fresh.length === 1 ? `New offer: ${o.text}` : `${fresh.length} new offers`, 160), after: lines(fresh.map((x) => x.text)), weight: 3,
        why: fresh.length === 1 && o.ends ? `An offer gives people a reason to go there now. This one runs until ${showDay(o.ends)}.` : "An offer gives people a reason to go there now.", move: "You do not need the same discount. Show what people get from you for your normal price.",
      });
    }

    // Everything else. Whether it matters, only somebody who reads it can say.
    if (place.seen !== null && started) {
      const { gone, added } = differences(JSON.parse(place.seen) as string[], page.lines);
      const bare = (l: string) => l.replace(/\d+/g, "").replace(/\s+/g, " ").trim().toLowerCase();
      const said = (list: string[], other: string[]) => { const o = new Set(other.map(bare)); return list.filter((l) => wordsOf(l).length >= 4 && !saysMoney(l) && !o.has(bare(l))); };
      const [out, inn] = [said(gone, added), said(added, gone)];
      if (wordsOf([...out, ...inn].join(" ")).length >= 8) {
        add({ kind: "words", stamp: `words:${place.id}:${today}`, title: `Changed words on “${pathOf(place.url)}”`, before: lines(out, 6), after: lines(inn, 6), weight: 1, why: "The app cannot tell by itself whether this matters.", move: "Read the lines once." });
      }
    }
    run(db, "UPDATE competitor_places SET priced = 1 WHERE id = ?", place.id);
    run(db, "DELETE FROM competitor_prices WHERE place_id = ? AND until < ?", place.id, now - KEEP);
    run(db, "DELETE FROM competitor_offers WHERE place_id = ? AND until < ?", place.id, now - KEEP);
    return { news, note };
  }

  #priceNews(place: Place, moved: { before: Price; after: Price }[], today: string, add: (h: Omit<Happening, "url">) => void): void {
    const say = (list: { before: Price; after: Price }[], down: boolean) => {
      if (!list.length) return;
      const parts = list.map((m) => Math.abs(change(m)!));
      const usual = parts.reduce((a, b) => a + b, 0) / parts.length;
      const [m] = list as [{ before: Price; after: Price }];
      const mine = list.length === 1 ? this.#own(m.after, this.#pair(place.id, keyOf(m.after))) : null;
      const beside = mine?.price ? ` You ask ${mine.price} for “${mine.name}”.` : "";
      add({
        kind: "price", stamp: `${down ? "down" : "up"}:${place.id}:${list.length === 1 ? keyOf(m.after).slice(0, 100) : "many"}:${today}`,
        title: cut(list.length === 1 ? `${m.after.name}: ${priceText(m.before)} is now ${priceText(m.after)}, ${percent(parts[0]!)} ${down ? "less" : "more"}` : `${list.length} prices went ${down ? "down" : "up"}, by ${percent(usual)} on average`, 200),
        before: lines(list.map((x) => (list.length === 1 ? x.before.line : `${x.before.name}: ${showWhole(x.before)}`))), after: lines(list.map((x) => (list.length === 1 ? x.after.line : `${x.after.name}: ${showWhole(x.after)}`))),
        weight: down && Math.round(usual * 1000) >= 100 ? 3 : 2,
        why: down ? `People who compare see a lower price there now.${beside}` : `They cost more now, so people who compare may look at you.${beside}`,
        move: down ? "Check what is included in both prices, and show what yours includes." : "If your price has stayed the same, tell people.",
      });
    };
    say(moved.filter((m) => m.after.amount < m.before.amount), true);
    say(moved.filter((m) => m.after.amount > m.before.amount), false);
  }

  /** The pages of a website that the app has not seen before. null: it looks for the first time, so all of them are old. */
  unseen(place: Place, addresses: string[]): string[] | null {
    if (place.seen === null) return null;
    const known = new Set(JSON.parse(place.seen) as string[]);
    return addresses.filter((a) => !known.has(markOf(a)));
  }
  /** Reads the titles of new pages. The rest is named by its address. */
  async titles(visitor: Visitor, fresh: string[]): Promise<NewPage[]> {
    const pages = fresh.map((url): NewPage => ({ url, title: nameFromAddress(url), kind: kindOf(url) })).filter((p) => p.kind !== "news");
    if (pages.length > FLOOD) return pages;
    for (const p of pages.slice(0, TITLES)) {
      const title = await visitor.page(p.url).then((x) => x.title.split(/\s+[|–—·•»]\s+|\s+-\s+/)[0]!.trim(), () => "");
      if (title.length > 2) p.title = title.slice(0, 120);
    }
    return pages;
  }
  site(place: Place, addresses: string[], pages: NewPage[], now: number): Happening[] {
    const known = new Set([...(place.seen === null ? [] : (JSON.parse(place.seen) as string[])), ...addresses.map(markOf)]);
    run(this.#ctx.db, "UPDATE competitor_places SET seen = ? WHERE id = ?", JSON.stringify([...known].slice(-MOST_ADDRESSES)), place.id);
    const today = this.#today(now);
    if (pages.length > FLOOD) return [{ kind: "page", stamp: `pages:${today}`, title: `${pages.length} new pages at once`, after: lines(pages.map((p) => p.title)), url: place.url, weight: 1, why: "So many at once usually means that the website was rebuilt or that its addresses changed.", move: "Have a look at the website once." }];
    return [...Map.groupBy(pages, (p) => p.kind)].flatMap(([kind, list]): Happening[] => {
      const { why, move, weight } = ABOUT[kind];
      const name = PAGE_KINDS[kind];
      if (list.length > 2) return [{ kind: "page", stamp: `pages:${kind}:${today}`, title: `${list.length} new ${name === "page" ? "" : `${name} `}pages`, after: lines(list.map((p) => `${p.title}: ${p.url}`), 12), url: list[0]!.url, weight, why, move }];
      return list.map((p) => ({ kind: "page", stamp: `page:${markOf(p.url)}`, title: `New ${name === "page" ? "" : `${name} `}page: ${p.title}`, after: p.url, url: p.url, weight, why, move }));
    });
  }

  // What the screen shows

  view(only?: number): Omit<MarketView, "pages" | "hasAi"> {
    const { db, now: clock } = this.#ctx;
    const now = clock(), today = this.#today(now);
    const places = new Map(all<{ id: number; competitor_id: number; kind: string; name: string; url: string; mixed: number; ai: string | null; read_at: number | null; note: string | null }>(db, "SELECT p.id, p.competitor_id, p.kind, c.name, p.url, p.mixed, p.ai, p.read_at, p.note FROM competitor_places p JOIN competitors c ON c.id = p.competitor_id WHERE p.kind IN ('page', 'found') AND (?1 IS NULL OR c.id = ?1) ORDER BY c.name COLLATE NOCASE, p.id", only ?? null).map((p) => [p.id, p]));
    const pairs = new Map(all<{ place_id: number; key: string; own: string }>(db, "SELECT * FROM competitor_pairs").map((p) => [`${p.place_id} ${p.key}`, p.own]));
    const history = Map.groupBy(all<PriceRow>(db, "SELECT * FROM competitor_prices ORDER BY id DESC"), (r) => `${r.place_id} ${r.key}`);
    const prices = [...history.values()].flatMap((list): PriceView[] => {
      const at = list.findIndex((r) => r.until === null), r = list[at], p = r && places.get(r.place_id);
      if (!r || !p) return [];
      const chosen = pairs.get(`${r.place_id} ${r.key}`);
      return [{
        placeId: r.place_id, key: r.key, competitorId: p.competitor_id, competitor: p.name, name: r.name, url: p.url, line: r.line, amount: r.amount, currency: r.currency, unit: r.unit, least: !!r.least, was: r.was, since: r.since, first: !!r.first,
        earlier: list.slice(at + 1).filter((x) => x.until !== null).slice(0, 12).map((x) => ({ amount: x.amount, currency: x.currency, since: x.since, first: !!x.first, until: x.until! })),
        own: this.#own(asPrice(r), chosen), chosen: chosen !== undefined, find: r.find_id,
      }];
    });
    const offers = all<OfferRow>(db, "SELECT * FROM competitor_offers WHERE until IS NULL OR until > ? ORDER BY until IS NOT NULL, since DESC, id", now - 28 * DAY).flatMap((o): OfferView[] => {
      const p = places.get(o.place_id);
      if (!p) return [];
      // Nobody sees when an offer on paper is taken down. So it is over after its last day, or after four weeks when it names none.
      const until = o.until ?? (p.kind !== "found" ? null : o.ends ? (o.ends < today ? Date.parse(o.ends) + DAY : null) : o.since < now - 28 * DAY ? o.since + 28 * DAY : null);
      return until !== null && until < now - 28 * DAY ? [] : [{ id: o.id, competitorId: p.competitor_id, competitor: p.name, url: p.url, find: o.find_id, text: o.text, starts: o.starts, ends: o.ends, since: o.since, first: !!o.first, until }];
    }).sort((a, b) => Number(a.until !== null) - Number(b.until !== null) || b.since - a.since || a.id - b.id);
    const order = new Map([...places.keys()].map((id, i) => [id, i]));
    const pages = [...places.values()].filter((p) => p.kind === "page");
    return {
      // Where an own product stands beside it, the eye goes first. The rest as it stands on their pages.
      prices: prices.sort((a, b) => Number(!!b.own) - Number(!!a.own) || order.get(a.placeId)! - order.get(b.placeId)! || a.name.localeCompare(b.name)), offers,
      mixed: pages.filter((p) => p.mixed || p.ai).map((p) => ({ placeId: p.id, competitorId: p.competitor_id, competitor: p.name, url: p.url, ai: p.ai !== null })),
      read: pages.map((p) => ({ placeId: p.id, competitorId: p.competitor_id, competitor: p.name, url: p.url, prices: prices.filter((x) => x.placeId === p.id).length, readAt: p.read_at, note: p.note })),
      own: this.#products().map((p) => ({ name: p.name, price: p.price.trim() })), today,
    };
  }

  /** null: the app looks for a similar name again. Empty: nothing of the own products is like it. */
  pair(place: number, key: string, own: string | null): void {
    const { db } = this.#ctx;
    if (!one(db, "SELECT 1 FROM competitor_prices WHERE place_id = ? AND key = ? AND until IS NULL", place, key)) throw new UserError("This price is no longer on the list.", 404);
    if (own && !this.#products().some((p) => p.name === own)) throw new UserError("This product is no longer in your business profile.", 404);
    if (own === null) run(db, "DELETE FROM competitor_pairs WHERE place_id = ? AND key = ?", place, key);
    else run(db, "INSERT INTO competitor_pairs VALUES (?, ?, ?) ON CONFLICT(place_id, key) DO UPDATE SET own = excluded.own", place, key, own);
  }
}

/** 2027-01-31 is 31 January. */
export const showDay = (day: string): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

const ABOUT: Record<PageKind, { why: string; move: string; weight: Weight }> = {
  service: { weight: 2, why: "They offer something new, or want to be found for it.", move: "If you offer it too, show a finished job or explain it in a post." },
  town: { weight: 2, why: "They want customers from this place.", move: "If you work there too, show something you did there." },
  product: { weight: 2, why: "They sell something new.", move: "If you have something like it, show yours this week." },
  job: { weight: 2, why: "They are looking for people. That can mean that they grow.", move: "Nothing to do now. It is good to know." },
  other: { weight: 1, why: "There is something on their website that was not there before.", move: "Have a look at the page once." },
  news: { weight: 0, why: "", move: "" },
};

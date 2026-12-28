/** Looks back: what happened between two days, for the monthly report and for questions in the chat. Nothing here costs money. */
import type { Context, Hono } from "hono";
import { PLACE_NAMES } from "../shared/competitors.ts";
import { EVENT_KINDS, type MarketView, type PriceView } from "../shared/events.ts";
import type { MonthOffer, MonthSide, MonthView } from "../shared/month.ts";
import { showWhole, wordsOf } from "../shared/prices.ts";
import type { Numbers } from "../shared/results.ts";
import { localToUtc, utcToLocal } from "../shared/time.ts";
import type { JudgedPost } from "../shared/trade.ts";
import type { Asked } from "./asked.ts";
import { getBrain } from "./brain.ts";
import { type Ctx, getSettings, UserError } from "./context.ts";
import { all, one } from "./db.ts";
import type { Events } from "./events.ts";
import type { Trade } from "./trade.ts";

const DAY = 86_400_000;
/** The app keeps the posts and news of one year. */
const KEPT = 365;
const COUNTED = "('instagram', 'bluesky', 'mastodon')";

export interface MonthHost { events: Events; trade: Trade; asked: Asked }

const shiftDay = (day: string, by: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + by * DAY).toISOString().slice(0, 10);
const daysIn = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY) + 1;

export class Months {
  #ctx: Ctx;
  #host: MonthHost;

  constructor(ctx: Ctx, host: MonthHost) {
    this.#ctx = ctx;
    this.#host = host;
  }

  #zone = (): string => getSettings(this.#ctx).timezone;
  #today = (): string => utcToLocal(this.#ctx.now(), this.#zone()).slice(0, 10);
  #start = (day: string): number => localToUtc(`${day}T00:00`, this.#zone());

  /** The own business first, then every competitor, also those that did nothing. Both days belong to it. */
  sides(from: string, to: string, only?: number): { sides: MonthSide[]; posts: JudgedPost[] } {
    const { db, now } = this.#ctx;
    const a = this.#start(from), b = this.#start(shiftDay(to, 1)), n = daysIn(from, to), earlier = this.#start(shiftDay(from, -n));
    const every = this.#host.trade.posts(Math.min(KEPT, Math.ceil((now() - earlier) / DAY) + 1));
    const posts = every.filter((p) => p.at >= a && p.at < b), old = every.filter((p) => p.at >= earlier && p.at < a);
    const offers = Map.groupBy(all<MonthOffer & { who: number }>(db, "SELECT o.text, o.starts, o.ends, o.since, o.until, p.url, p.competitor_id AS who FROM competitor_offers o JOIN competitor_places p ON p.id = o.place_id WHERE o.since < ? AND (o.until IS NULL OR o.until >= ?) ORDER BY o.since DESC, o.id DESC", b, a), (o) => o.who);
    const news = Map.groupBy(this.#host.events.between(a, b), (e) => e.competitorId);
    const theirs = Map.groupBy(all<{ who: number; place: string; day: string; followers: number }>(db, `SELECT p.competitor_id AS who, p.id AS place, d.day, d.followers FROM competitor_days d JOIN competitor_places p ON p.id = d.place_id WHERE p.kind IN ${COUNTED} AND d.day <= ? ORDER BY d.day`, to), (d) => d.who);
    const mine = all<{ place: string; day: string; numbers: string }>(db, `SELECT n.account_id AS place, n.day, n.numbers FROM account_numbers n JOIN accounts x ON x.id = n.account_id WHERE x.network IN ${COUNTED} AND n.day <= ? ORDER BY n.day`, to)
      .flatMap((d) => { const f = (JSON.parse(d.numbers) as { now?: Numbers }).now?.followers; return f === undefined ? [] : [{ place: d.place, day: d.day, followers: f }]; });
    const side = (id: number | null, name: string, since: number | null, counts: { place: string; day: string; followers: number }[]): MonthSide => {
      const own = posts.filter((p) => p.who === id), known = own.flatMap((p) => p.responses ?? []);
      const places = [...Map.groupBy(counts, (c) => c.place).values()].flatMap((list) => {
        const last = list.at(-1)!, first = list.findLast((c) => c.day < from) ?? list[0]!;
        return last.day >= from ? [{ last: last.followers, gained: first.day === last.day ? null : last.followers - first.followers }] : [];
      });
      const gains = places.flatMap((p) => p.gained ?? []);
      return {
        id, name, since, posts: own.length,
        // Of a competitor that was added later, only its newest posts are known.
        before: since !== null && since > a ? null : old.filter((p) => p.who === id).length,
        responses: known.length ? known.reduce((x, y) => x + y, 0) / known.length : null,
        followers: places.length ? places.reduce((x, p) => x + p.last, 0) : null, gained: gains.length ? gains.reduce((x, y) => x + y, 0) : null,
        best: own.filter((p) => (p.times ?? 0) >= 1.5).sort((x, y) => y.times! - x.times!).slice(0, 3).map((p) => ({ id: p.id, channel: PLACE_NAMES[p.kind], at: p.at, text: p.text.slice(0, 400), url: p.url, times: p.times! })),
        news: id === null ? [] : (news.get(id) ?? []).filter((e) => e.weight > 0 && e.kind !== "found").sort((x, y) => y.weight - x.weight || y.at - x.at).slice(0, 40)
          .map((e) => ({ id: e.id, at: e.at, kind: e.kind, weight: e.weight, title: e.title, before: e.before, after: e.after, why: e.why, url: e.url })),
        offers: id === null ? [] : (offers.get(id) ?? []).slice(0, 20).map(({ who: _, ...o }) => o),
      };
    };
    const rivals = all<{ id: number; name: string; created_at: number }>(db, "SELECT id, name, created_at FROM competitors WHERE ?1 IS NULL OR id = ?1 ORDER BY name COLLATE NOCASE, id", only ?? null);
    return { posts, sides: [side(null, getBrain(this.#ctx).name.trim() || "You", null, mine), ...rivals.map((c) => side(c.id, c.name, c.created_at, theirs.get(c.id) ?? []))] };
  }

  view(wanted: string | null): MonthView {
    const today = this.#today(), { db } = this.#ctx;
    const first = one<{ at: number | null }>(db, "SELECT MIN(created_at) AS at FROM competitors")!.at;
    const oldest = first === null ? today : utcToLocal(Math.max(first, this.#ctx.now() - (KEPT - 31) * DAY), this.#zone()).slice(0, 10);
    const months: string[] = [];
    for (let m = today.slice(0, 7); m >= oldest.slice(0, 7); m = shiftDay(`${m}-01`, -1).slice(0, 7)) months.push(m);
    // On the first days of a month there is nothing to tell yet, so the last one is shown.
    const month = wanted ?? (Number(today.slice(8)) <= 3 && months[1] ? months[1] : months[0]!);
    if (!months.includes(month)) throw new UserError("The app knows nothing about this month.", 404);
    const from = `${month}-01`, end = shiftDay(`${shiftDay(`${month}-28`, 5).slice(0, 7)}-01`, -1), to = end < today ? end : today;
    const { sides: every, posts } = this.sides(from, to), { quiet } = this.#host.events.view();
    const sides = every.map((s) => ({ ...s, news: s.news.filter((e) => !quiet.includes(e.kind)) }));
    const weeks: MonthView["weeks"] = [];
    for (let d = from; d <= to; d = shiftDay(d, 7)) {
      const last = shiftDay(d, 6) < to ? shiftDay(d, 6) : to, own = posts.filter((p) => p.local.slice(0, 10) >= d && p.local.slice(0, 10) <= last);
      weeks.push({ from: d, to: last, posts: sides.map((s) => own.filter((p) => p.who === s.id).length) });
    }
    const names = new Map(all<{ id: number; name: string }>(db, "SELECT id, name FROM trade_topics").map((t) => [t.id, t.name]));
    const topics = [...Map.groupBy(posts.filter((p) => p.topic !== null && names.has(p.topic)), (p) => p.topic!)].map(([id, list]) => {
      const known = list.filter((p) => p.who !== null).flatMap((p) => p.times ?? []).sort((x, y) => x - y);
      return { name: names.get(id)!, theirs: list.filter((p) => p.who !== null).length, mine: list.filter((p) => p.who === null).length, times: known.length < 3 ? null : known.length % 2 ? known[known.length >> 1]! : (known[known.length / 2 - 1]! + known[known.length / 2]!) / 2 };
    }).sort((x, y) => y.theirs + y.mine - x.theirs - x.mine).slice(0, 8);
    const start = this.#start(from), stop = this.#start(shiftDay(to, 1));
    const run = this.#host.asked.view().history.findLast((h) => h.at >= start && h.at < stop);
    const shown = run && this.#host.asked.view(run.id).run;
    return {
      month, months, from, to, over: end < today, sides, weeks, topics,
      // This looks at today, so it belongs only to the newest report.
      next: month === months[0] || (month === months[1] && Number(today.slice(8)) <= 3) ? this.#host.trade.findings().map((f) => f.text) : [],
      asked: shown ? { at: shown.at, of: shown.answers, named: shown.who.slice(0, 8).map((w) => ({ name: w.name, own: w.own, times: w.named })) } : null,
    };
  }

  /** For the chat: what somebody did between two days, with everything that changed on their pages. */
  history(from: string, to: string, name: string | null): object {
    const today = this.#today(), oldest = shiftDay(today, -KEPT);
    if (from > to) throw new UserError("The first day comes after the last day.");
    if (from > today) throw new UserError("These days are still to come.");
    const a = from < oldest ? oldest : from, b = to > today ? today : to;
    if (b < oldest) throw new UserError("The app keeps one year, and this was before.");
    const list = all<{ id: number; name: string }>(this.#ctx.db, "SELECT id, name FROM competitors ORDER BY name COLLATE NOCASE, id");
    const one_ = name === null ? null : list.find((c) => c.name.toLowerCase() === name.trim().toLowerCase()) ?? list.find((c) => wordsOf(name).some((w) => w.length > 2 && wordsOf(c.name).includes(w)));
    if (name !== null && !one_) throw new UserError(`There is no competitor with this name. The owner follows: ${list.map((c) => c.name).join(", ") || "nobody yet"}.`);
    const { sides } = this.sides(a, b, one_?.id);
    const day = (at: number) => utcToLocal(at, this.#zone()).slice(0, 10), most = Math.max(4, Math.floor(60 / Math.max(1, sides.length)));
    const lines = Map.groupBy(all<{ who: number; at: number; url: string; gone: string; added: string }>(this.#ctx.db, "SELECT p.competitor_id AS who, x.at, p.url, x.gone, x.added FROM competitor_changes x JOIN competitor_places p ON p.id = x.place_id WHERE x.at >= ? AND x.at < ? ORDER BY x.at DESC, x.id DESC", this.#start(a), this.#start(shiftDay(b, 1))), (x) => x.who);
    const cut = (text: string) => (JSON.parse(text) as string[]).slice(0, 12).map((l) => l.slice(0, 160));
    return {
      from: a, to: b,
      sides: sides.map((s) => ({
        name: s.name, ...(s.id === null && { this_is: "the business of the owner" }), ...(s.since !== null && s.since > this.#start(a) && { note: `The app has looked at it only since ${day(s.since)}. Nothing is known about the time before.` }),
        posts: s.posts, ...(s.before !== null && { posts_in_the_same_time_before: s.before }), ...(s.responses !== null && { responses_for_each_post: Math.round(s.responses * 10) / 10 }),
        ...(s.followers !== null && { followers: s.followers }), ...(s.gained !== null && { followers_gained: s.gained }),
        posts_that_did_better_than_its_usual: s.best.map((p) => ({ day: day(p.at), channel: p.channel, compared_with_its_usual: `${p.times.toFixed(1)} times`, text: p.text })),
        ...(s.id !== null && {
          what_changed: s.news.slice(0, most).map((e) => ({ day: day(e.at), kind: EVENT_KINDS[e.kind], what: e.title, ...(e.before && { before: e.before.slice(0, 300) }), ...(e.after && { now: e.after.slice(0, 300) }) })),
          offers: s.offers.slice(0, 10).map((o) => ({ offer: o.text, seen_since: day(o.since), ...(o.starts && { starts: o.starts }), ...(o.ends && { ends: o.ends }), ...(o.until !== null && { gone_since: day(o.until) }) })),
          changed_lines_on_its_website: (lines.get(s.id) ?? []).slice(0, one_ ? 12 : 3).map((x) => ({ day: day(x.at), page: x.url, new_lines: cut(x.added), lines_that_are_gone: cut(x.gone) })),
        }),
      })),
    };
  }
}

/** Do two words mean the same thing? "repairs" and "repair" do, "screen" and "scream" do not. */
const same = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** "Who is cheapest for screen repair?" The prices whose name fits best, the lowest first. */
export function searchPrices(market: Pick<MarketView, "prices" | "own" | "offers">, words: string, day: (at: number) => string): object {
  const wanted = [...new Set(wordsOf(words))].filter((w) => w.length > 1);
  const hits = (name: string) => { const there = wordsOf(name); return wanted.filter((w) => there.some((t) => same(w, t))).length; };
  const best = <T extends { name: string }>(list: T[], most: number): T[] => {
    if (!wanted.length) return list.slice(0, most);
    const found = list.map((x) => ({ x, n: hits(x.name) })).filter((f) => f.n > 0), top = Math.max(0, ...found.map((f) => f.n));
    return found.filter((f) => f.n === top).map((f) => f.x).slice(0, most);
  };
  const line = (p: PriceView) => ({
    competitor: p.competitor, product: p.name, price: showWhole(p), ...(p.was !== null && { instead_of: showWhole({ ...p, amount: p.was }) }), since: day(p.since),
    ...(p.earlier[0] && { before: showWhole({ ...p, amount: p.earlier[0].amount, currency: p.earlier[0].currency }) }),
    ...(p.find === null ? { page: p.url } : { note: "The owner saw this price elsewhere, so it can be out of date" }),
  });
  const found = best(market.prices, 200).sort((a, b) => a.currency.localeCompare(b.currency) || a.unit.localeCompare(b.unit) || a.amount - b.amount || a.name.localeCompare(b.name));
  return {
    looked_for: words, found: found.length, prices_of_competitors_the_lowest_first: found.slice(0, 50).map(line),
    own_prices: best(market.own, 15),
    offers_now: market.offers.filter((o) => o.until === null && (!wanted.length || hits(o.text) > 0)).slice(0, 10).map((o) => ({ competitor: o.competitor, offer: o.text, ...(o.ends && { until: o.ends }) })),
    note: `Compare only prices for the same thing, in the same currency and for the same unit. “from” means that this is the lowest price of several.${found.length ? "" : ` Nothing fits. The app knows ${market.prices.length} prices of competitors in all.`}`,
  };
}

export function monthRoutes(app: Hono<any>, months: Months): void {
  app.get("/api/competitors/month", (c: Context) => {
    const wanted = c.req.query("month") ?? null;
    if (wanted !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(wanted)) throw new UserError("Choose a month.");
    return c.json(months.view(wanted));
  });
}

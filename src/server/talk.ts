/**
 * Counts how often people speak of the own business and of the competitors: on Bluesky, on Mastodon, and in news lists that the owner adds.
 * It asks only where programs are welcome, costs nothing, and gives no words of private people to an AI.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  asTag, isCommon, jumps, MOST_TALK_FEEDS, MOST_TALK_WORDS, speaksOf, TALK_SOURCES, TALK_WEEKS, TALK_WORDS_STAY, usually, type TalkFeed, type TalkMention, type TalkRow, type TalkSource, type TalkView,
} from "../shared/talk.ts";
import { utcToLocal } from "../shared/time.ts";
import { connectorCtx, freshCredentials, listAccounts } from "./accounts.ts";
import { getBrain } from "./brain.ts";
import { connector } from "./connectors/index.ts";
import { type Found, PublishError, type Said } from "./connectors/types.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import type { Events, ForPhone } from "./events.ts";
import { KEEP } from "./market.ts";
import { parsePage } from "./page.ts";
import { asleep } from "./place.ts";
import { NotRead, type Visitor } from "./sources.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
const EVERY = 6 * HOUR;
/** So far back the first look goes. */
const BACK = 28 * DAY;
/** Whoever has no Mastodon of their own looks at the hashtags of the largest server, which are open to everybody. */
const OPEN_MASTODON = "https://mastodon.social";
const SHOWN = 60;

interface Stored { on: boolean; since: number | null; next: number; readAt: number | null; notes: Partial<Record<TalkSource, { text: string; connect: boolean }>>; /** When people began to speak much more of the own business. */ jumpAt: number | null }
const START: Stored = { on: false, since: null, next: 0, readAt: null, notes: {}, jumpAt: null };
interface Name { who: number; name: string; words: string[]; since: number | null }
interface FeedRow { id: number; url: string; name: string; since: number | null; read_at: number | null; next_at: number; note: string | null }
interface MentionRow { id: number; who: number; source: TalkSource; at: number; author: string; text: string; url: string | null; feed_id: number | null }
export interface TalkHost { events: Events; visitor: Visitor }

const list = (words: string): string[] => [...new Set(words.split(/[\n,;]/).map((w) => w.trim()).filter(Boolean))];

export class Talk {
  #ctx: Ctx;
  #host: TalkHost;
  #running: Promise<void> | null = null;
  #closing = false;

  constructor(ctx: Ctx, host: TalkHost) {
    this.#ctx = ctx;
    this.#host = host;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#running);
  stop(): Promise<unknown> {
    this.#closing = true;
    return this.idle();
  }
  busy = (): string | null => (this.#running ? "Looking who is talked about" : null);

  #stored(): Stored {
    const row = one<{ value: string }>(this.#ctx.db, "SELECT value FROM settings WHERE key = 'competitor_talk'");
    return { ...START, ...(row ? (JSON.parse(row.value) as Partial<Stored>) : {}) };
  }
  #save(change: Partial<Stored>): void {
    run(this.#ctx.db, "INSERT INTO settings VALUES ('competitor_talk', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...this.#stored(), ...change }));
  }

  // What the owner chooses

  turn(on: boolean): void {
    const s = this.#stored();
    if (on === s.on) return;
    // Nobody looked in the meantime, so everything begins again.
    if (on) run(this.#ctx.db, "UPDATE talk_names SET since = NULL");
    this.#save({ on, ...(on && { since: this.#ctx.now(), next: 0 }) });
    audit(this.#ctx, "user", on ? "competitors.talk_on" : "competitors.talk_off");
    if (on) void this.read(true);
  }
  /** The own business first. */
  #names(): Name[] {
    const { db } = this.#ctx;
    const chosen = new Map(all<{ who: number; words: string | null; since: number | null }>(db, "SELECT who, words, since FROM talk_names").map((r) => [r.who, r]));
    const own = getBrain(this.#ctx).name.trim();
    return [...(own ? [{ id: 0, name: own }] : []), ...all<{ id: number; name: string }>(db, "SELECT id, name FROM competitors ORDER BY name COLLATE NOCASE, id")]
      .map((c) => { const r = chosen.get(c.id); return { who: c.id, name: c.name, words: r?.words ? (JSON.parse(r.words) as string[]) : [c.name], since: r?.since ?? null }; });
  }
  /** Other words are another question, so what was found with the old ones is looked at again. */
  setWords(who: number, input: string): void {
    const { db } = this.#ctx;
    if (!this.#names().some((n) => n.who === who)) throw new UserError("This name is no longer on the list.", 404);
    const words = list(input);
    if (!words.length) throw new UserError("Type at least one name.");
    if (words.length > MOST_TALK_WORDS) throw new UserError(`${MOST_TALK_WORDS} names are the most.`);
    if (words.some((w) => asTag(w).length < 2 || w.length > 80)) throw new UserError("A name needs at least two letters, and at most 80.");
    transaction(db, () => {
      run(db, "INSERT INTO talk_names VALUES (?1, ?2, NULL) ON CONFLICT(who) DO UPDATE SET words = ?2, since = NULL", who, JSON.stringify(words));
      for (const m of all<{ id: number; text: string }>(db, "SELECT id, text FROM talk_mentions WHERE who = ? AND text <> ''", who)) if (!speaksOf(m.text, words)) run(db, "DELETE FROM talk_mentions WHERE id = ?", m.id);
    });
    void this.read(true);
  }
  /** A competitor is gone, and with it everything about its name. */
  forget(who: number): void {
    run(this.#ctx.db, "DELETE FROM talk_names WHERE who = ?", who);
    run(this.#ctx.db, "DELETE FROM talk_mentions WHERE who = ?", who);
  }
  async addFeed(address: string): Promise<void> {
    const { db } = this.#ctx;
    const full = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
    if (!URL.canParse(full) || !new URL(full).hostname.includes(".")) throw new UserError("Type the address of a news list, for example their-paper.com/feed.");
    if (one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM talk_feeds")!.n >= MOST_TALK_FEEDS) throw new UserError(`${MOST_TALK_FEEDS} news lists are the most. Remove one first.`, 409);
    const url = new URL(full).href;
    if (one(db, "SELECT 1 FROM talk_feeds WHERE url = ?", url)) throw new UserError("This news list is here already.", 409);
    const news = await this.#host.visitor.feed(url).catch((e: unknown) => { throw e instanceof NotRead ? new UserError(e.message) : e; });
    if (!news?.length) throw new UserError("There is no news list at this address. It is often called RSS or feed, and many papers have one at the end of their page.");
    run(db, "INSERT INTO talk_feeds (url, name) VALUES (?, ?) ON CONFLICT(url) DO NOTHING", url, new URL(url).hostname.replace(/^www\./, ""));
    void this.read(false);
  }
  removeFeed(id: number): void {
    run(this.#ctx.db, "DELETE FROM talk_feeds WHERE id = ?", id);
  }
  /** It is about somebody else with the same name. It stays hidden, so that the next look does not bring it back. */
  hide(id: number): void {
    if (!run(this.#ctx.db, "UPDATE talk_mentions SET hidden = 1, text = '', author = '', url = NULL WHERE id = ?", id).changes) throw new UserError("This is no longer on the list.", 404);
  }

  // Reading

  tick = (): Promise<void> => this.read(false);
  read(everything: boolean): Promise<void> {
    if (this.#running) return everything ? this.#running.then(() => this.read(true)) : this.#running;
    this.#running = this.#look(everything).catch((e: unknown) => console.error("Who is talked about:", e)).finally(() => (this.#running = null));
    return this.#running;
  }
  async #look(everything: boolean): Promise<void> {
    const { db, now } = this.#ctx;
    const s = this.#stored();
    if (!s.on || this.#closing) return;
    const names = this.#names();
    if (!names.length) return;
    // The first look for a name goes back four weeks.
    const fresh = names.filter((n) => n.since === null);
    if (everything || fresh.length || s.next <= now()) {
      const from = now() - (fresh.length ? BACK : WEEK), notes: Stored["notes"] = {};
      for (const source of ["bluesky", "mastodon"] as const) {
        if (this.#closing || asleep(this.#ctx)) return;
        try {
          const note = await this.#ask(source, names, from);
          if (note) notes[source] = note;
        } catch (e) {
          if (!(e instanceof PublishError) && !(e instanceof NotRead)) throw e;
          notes[source] = { text: e.message, connect: e instanceof PublishError && e.login };
        }
      }
      for (const n of fresh) run(db, "INSERT INTO talk_names VALUES (?1, NULL, ?2) ON CONFLICT(who) DO UPDATE SET since = ?2", n.who, now());
      this.#save({ readAt: now(), next: now() + EVERY, notes });
    }
    const done = new Set<number>();
    for (;;) {
      if (this.#closing || asleep(this.#ctx)) return;
      const f = all<FeedRow>(db, "SELECT * FROM talk_feeds WHERE ?1 OR next_at <= ?2 ORDER BY id", Number(everything || fresh.length > 0), now()).find((x) => !done.has(x.id));
      if (!f) break;
      done.add(f.id);
      await this.#feed(f, names);
    }
    if (!done.size && !everything && s.next > now()) return;
    // What people wrote does not stay for ever. Only the number does.
    run(db, "UPDATE talk_mentions SET text = '', author = '', url = NULL WHERE at < ? AND text <> ''", now() - TALK_WORDS_STAY * DAY);
    run(db, "DELETE FROM talk_mentions WHERE at < ?", now() - KEEP);
    this.#tell();
  }

  /** One sign-in for all names. What comes back is a note for the owner. */
  async #ask(source: "bluesky" | "mastodon", names: Name[], from: number): Promise<{ text: string; connect: boolean } | null> {
    const ctx = this.#ctx;
    const phrases = [...new Set(names.flatMap((n) => n.words))];
    const own = listAccounts(ctx).filter((a) => a.network === source), working = own.find((a) => a.status === "ok");
    let found: Found[], note: { text: string; connect: boolean } | null = null;
    if (working) {
      const c = connector(ctx, source)!, creds = await freshCredentials(ctx, working.id);
      found = await c.search!(connectorCtx(ctx, c, creds), phrases, from);
      const said = found.find((f) => f.note)?.note;
      if (said) note = { text: said, connect: true };
    } else if (source === "bluesky") {
      return { text: "Bluesky's address for everybody turns searches away. Connect your own Bluesky, and the app looks there too.", connect: true };
    } else {
      found = [];
      for (const p of phrases) {
        interface Toot { id?: string; created_at?: string; content?: string; url?: string | null; uri?: string; account?: { acct?: string } }
        const toots = await this.#host.visitor.data<Toot[]>(`${OPEN_MASTODON}/api/v1/timelines/tag/${encodeURIComponent(asTag(p))}?limit=40`);
        const posts = (Array.isArray(toots) ? toots : []).map((t): Said => ({ id: t.uri ?? t.id ?? "", at: Date.parse(t.created_at ?? ""), author: t.account?.acct ?? "", text: t.content ?? "", url: t.url ?? null, html: true }));
        found.push({ posts, whole: posts.length < 40 });
      }
      note = { text: `On Mastodon, the app looks only for hashtags such as #${asTag(phrases[0]!)}. Connect your own Mastodon too, and it finds more.`, connect: true };
    }
    const by = new Map(phrases.map((p, i) => [p, found[i] ?? { posts: [], whole: false }]));
    const server = source === "mastodon" ? new URL(working ? String((await freshCredentials(ctx, working.id)).server) : OPEN_MASTODON).hostname : "";
    transaction(ctx.db, () => {
      for (const n of names) {
        const self = this.#own(n.who, source, own.map((a) => a.label)), parts = n.words.map((w) => by.get(w)!);
        const posts = new Map<string, Said>();
        for (const p of parts.flatMap((x) => x.posts)) {
          const text = p.html ? parsePage(p.text.slice(0, 50_000), OPEN_MASTODON).text : p.text;
          const author = p.author.toLowerCase().replace(/^@/, "");
          if (!p.id || !Number.isFinite(p.at) || p.at < from || p.at > ctx.now() + HOUR || !speaksOf(text, n.words)) continue;
          // What somebody says about themself is no talk about them.
          if (self.has(author) || (server && self.has(`${author}@${server}`))) continue;
          posts.set(p.id, { ...p, text });
        }
        // What people have deleted is deleted here too.
        if (parts.every((x) => x.whole)) for (const m of all<{ id: number; remote_id: string }>(ctx.db, "SELECT id, remote_id FROM talk_mentions WHERE who = ? AND source = ? AND at >= ? AND hidden = 0", n.who, source, from)) if (!posts.has(m.remote_id)) run(ctx.db, "DELETE FROM talk_mentions WHERE id = ?", m.id);
        for (const p of posts.values()) this.#put(n.who, source, null, p);
      }
    });
    return note;
  }
  #put(who: number, source: TalkSource, feed: number | null, p: Said): void {
    run(
      this.#ctx.db, "INSERT INTO talk_mentions (who, source, feed_id, remote_id, at, author, text, url) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(who, source, remote_id) DO NOTHING",
      who, source, feed, p.id.slice(0, 500), Math.round(p.at), p.author.slice(0, 200), p.text.trim().slice(0, 600), p.url && /^https?:\/\//.test(p.url) ? p.url : null,
    );
  }
  /** The names under which they post themselves. */
  #own(who: number, source: TalkSource, labels: string[]): Set<string> {
    const names = who === 0 ? labels : all<{ handle: string }>(this.#ctx.db, "SELECT handle FROM competitor_places WHERE competitor_id = ? AND kind = ?", who, source).map((p) => p.handle);
    return new Set(names.map((n) => n.trim().toLowerCase().replace(/^@/, "")));
  }
  async #feed(f: FeedRow, names: Name[]): Promise<void> {
    const { db, now } = this.#ctx;
    try {
      const news = await this.#host.visitor.feed(f.url);
      if (!news) throw new NotRead("There is no news list at this address any more.", 3 * DAY);
      transaction(db, () => {
        if (!one(db, "SELECT 1 FROM talk_feeds WHERE id = ?", f.id)) return;
        for (const x of news) for (const n of names) if (Number.isFinite(x.at) && x.at <= now() + HOUR && x.at > now() - KEEP && speaksOf(`${x.title}\n${x.text}`, n.words)) this.#put(n.who, "news", f.id, { id: `${f.id}:${x.id}`, at: x.at, author: "", text: [x.title, x.text].filter(Boolean).join("\n"), url: x.url });
        run(db, "UPDATE talk_feeds SET since = COALESCE(since, ?1), read_at = ?1, next_at = ?2, note = NULL WHERE id = ?3", now(), now() + EVERY, f.id);
      });
    } catch (e) {
      if (!(e instanceof NotRead)) console.error("Reading a news list failed unexpectedly:", e);
      run(db, "UPDATE talk_feeds SET note = ?, next_at = ? WHERE id = ?", e instanceof NotRead ? e.message : "The app could not read this. It tries again later by itself.", now() + (e instanceof NotRead ? e.wait : EVERY), f.id);
    }
  }

  // Counting

  /** For each name, how often in the week that began so many weeks ago. `old`: only from where the app looks long enough for a fair comparison. */
  #counts(weeks: number, old = false): Map<number, number[]> {
    const { db, now } = this.#ctx;
    const out = new Map<number, number[]>(), at = now();
    const rows = all<{ who: number; ago: number; n: number }>(
      db, `SELECT who, CAST((?1 - at) / ${WEEK} AS INTEGER) AS ago, COUNT(*) AS n FROM talk_mentions WHERE hidden = 0 AND at > ?2 AND at <= ?1
        AND (?3 = 0 OR source <> 'news' OR (feed_id IN (SELECT id FROM talk_feeds WHERE since <= ?1 - ${4 * WEEK}) AND who IN (SELECT who FROM talk_names WHERE since <= ?1 - ${4 * WEEK}))) GROUP BY who, ago`, at, at - weeks * WEEK, Number(old),
    );
    for (const r of rows) {
      const l = out.get(r.who) ?? Array.from({ length: weeks }, () => 0);
      if (r.ago >= 0 && r.ago < weeks) l[weeks - 1 - r.ago] = r.n;
      out.set(r.who, l);
    }
    return out;
  }
  #judge({ since }: Name, counts: number[] | undefined): { week: number; usual: number | null; jump: boolean } {
    // Whole weeks before this one that the app knows. The first look goes back four weeks.
    const c = counts ?? [0, 0, 0, 0, 0], n = since === null ? 0 : Math.max(0, Math.min(4, Math.floor((this.#ctx.now() - since + BACK) / WEEK) - 1));
    const usual = n ? c.slice(-1 - n, -1).reduce((a, b) => a + b, 0) / n : null, week = c.at(-1)!;
    return { week, usual, jump: jumps(week, usual) };
  }

  #tell(): void {
    const { db, now } = this.#ctx;
    const counts = this.#counts(5, true), at = now();
    for (const n of this.#names()) {
      const { week, usual, jump } = this.#judge(n, counts.get(n.who));
      if (!jump) continue;
      const often = `${week} times in seven days, in a usual week ${usually(usual!)}`;
      if (n.who === 0) {
        const { jumpAt } = this.#stored();
        if (jumpAt === null || jumpAt < at - WEEK) this.#save({ jumpAt: at });
        continue;
      }
      if (this.#host.events.of(n.who).some((e) => e.kind === "talk" && e.at > at - WEEK)) continue;
      const where = all<{ source: TalkSource; n: number }>(db, "SELECT source, COUNT(*) AS n FROM talk_mentions WHERE who = ? AND hidden = 0 AND at > ? GROUP BY source ORDER BY n DESC", n.who, at - WEEK).map((r) => `${TALK_SOURCES[r.source]}: ${r.n}`);
      // Headlines come from papers. What private people wrote is only in the app, and not in an event that an AI may judge.
      const news = all<{ text: string }>(db, "SELECT text FROM talk_mentions WHERE who = ? AND hidden = 0 AND source = 'news' AND at > ? ORDER BY at DESC LIMIT 3", n.who, at - WEEK).map((r) => r.text.split("\n")[0]!.slice(0, 200));
      this.#host.events.add(n.who, null, [{
        kind: "talk", stamp: `talk:${utcToLocal(at, getSettings(this.#ctx).timezone).slice(0, 10)}`, title: `People talk about them: ${often}`, after: [...where, ...news].join("\n"), url: null, weight: 2,
        why: "Something made people talk: an offer, an event, or trouble.", move: "Read what people say. You find it on the page Competitors, under Mentions.",
      }], at);
    }
  }

  // What the owner sees

  view(weeks: number): TalkView {
    const { db, now } = this.#ctx;
    const s = this.#stored(), names = this.#names(), counts = this.#counts(weeks), judged = this.#counts(5, true), recent = this.#counts(5);
    const month = (who: number) => (recent.get(who) ?? []).slice(-4).reduce((a, b) => a + b, 0);
    const total = names.reduce((a, n) => a + month(n.who), 0), of = new Map(names.map((n) => [n.who, n.name]));
    const feeds = all<FeedRow>(db, "SELECT * FROM talk_feeds ORDER BY name, id"), paper = new Map(feeds.map((f) => [f.id, f.name]));
    return {
      on: s.on, working: this.#running !== null, readAt: s.readAt, since: s.since,
      weeks: Array.from({ length: weeks }, (_, i) => now() - (weeks - i) * WEEK),
      rows: names.map((n): TalkRow => {
        const known = this.#judge(n, recent.get(n.who));
        return { who: n.who, name: n.name, words: n.words, week: known.week, usual: known.usual, month: month(n.who), share: total ? (month(n.who) / total) * 100 : null, jump: this.#judge(n, judged.get(n.who)).jump, weeks: Array.from({ length: weeks }, (_, i) => counts.get(n.who)?.[i] || (n.since !== null && now() - (weeks - i) * WEEK >= n.since - BACK ? 0 : null)), common: isCommon(n.words) };
      }),
      mentions: all<MentionRow>(db, "SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY who ORDER BY at DESC, id DESC) AS n FROM talk_mentions WHERE hidden = 0 AND text <> '') WHERE n <= ? ORDER BY at DESC, id DESC", SHOWN)
        .flatMap((m): TalkMention[] => (of.has(m.who) ? [{ id: m.id, who: m.who, name: of.get(m.who)!, source: m.source, where: m.feed_id === null ? TALK_SOURCES[m.source] : (paper.get(m.feed_id) ?? TALK_SOURCES.news), at: m.at, author: m.author, text: m.text, url: m.url }] : [])),
      feeds: feeds.map((f): TalkFeed => ({ id: f.id, url: f.url, name: f.name, readAt: f.read_at, note: f.note })),
      notes: Object.entries(s.notes).map(([source, n]) => ({ source: source as TalkSource, ...n! })),
    };
  }
  /** When people speak much more than usual of the own business. */
  ownJump(): { week: number; usual: number } | null {
    const own = this.#stored().on ? this.#names().find((n) => n.who === 0) : undefined;
    if (!own) return null;
    const { week, usual, jump } = this.#judge(own, this.#counts(5, true).get(0));
    return jump ? { week, usual: usual! } : null;
  }
  forPhone(connected: number): ForPhone[] {
    const { jumpAt } = this.#stored(), jump = this.ownJump(), now = this.#ctx.now();
    if (!jump || jumpAt === null || jumpAt < Math.max(connected, now - 2 * DAY)) return [];
    return [{ about: `talk:own:${jumpAt}`, text: `People talk about you\n${jump.week} times in seven days, in a usual week ${usually(jump.usual)}.\n\nRead what they say in the app, on the page Competitors, under Mentions.` }];
  }
  /** Only numbers. */
  forAi(who: number): object | undefined {
    const name = this.#stored().on ? this.#names().find((n) => n.who === who) : undefined;
    if (!name) return undefined;
    const { week, usual } = this.#judge(name, this.#counts(5).get(who));
    return { in_the_last_seven_days: week, ...(usual !== null && { in_a_usual_week: Math.round(usual * 10) / 10 }) };
  }
}

export function talkRoutes(app: Hono<any>, talk: Talk, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const view = (c: Context) => { const w = Number(c.req.query("weeks")); return c.json(talk.view(TALK_WEEKS.find((x) => x === w) ?? TALK_WEEKS[1])); };
  app.get("/api/competitors/talk", view);
  app.put("/api/competitors/talk", async (c) => {
    talk.turn((await read(c, z.object({ on: z.boolean() }))).on);
    return view(c);
  });
  app.put("/api/competitors/talk/names/:id", async (c) => {
    talk.setWords(z.coerce.number().int().min(0).parse(c.req.param("id")), (await read(c, z.object({ words: z.string().max(500) }))).words);
    return view(c);
  });
  app.post("/api/competitors/talk/feeds", async (c) => {
    await talk.addFeed((await read(c, z.object({ address: z.string().trim().min(3, "Type an address.").max(500) }))).address);
    return view(c);
  });
  app.delete("/api/competitors/talk/feeds/:id", (c) => {
    talk.removeFeed(param(c));
    return view(c);
  });
  app.delete("/api/competitors/talk/mentions/:id", (c) => {
    talk.hide(param(c));
    return view(c);
  });
}

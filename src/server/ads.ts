/**
 * Reads the ads of competitors in Meta's public ad library, once a day. It only reads, and it costs nothing.
 * Meta wants to know who asks, so the owner confirms their identity there and makes a key. The key stays here, encrypted.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { adAddress, type AdLibrary, type AdPage, adsOfPage, type AdsOfOne, type AdsView, type AdView, LONG_RUN, pageIn } from "../shared/ads.ts";
import { utcToLocal } from "../shared/time.ts";
import { createHttp } from "./connectors/http.ts";
import { GRAPH, graph, MetaProblem } from "./connectors/meta.ts";
import { PublishError } from "./connectors/types.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import type { Events } from "./events.ts";
import { type Happening, KEEP } from "./market.ts";
import { lastingKey } from "./meta.ts";
import { asleep } from "./place.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Meta gives 100 at once. A business with more than 500 ads at the same time is no small one. */
const AT_ONCE = 100, GOES = 5;
const FIELDS = "id,page_id,page_name,ad_creative_bodies,ad_creative_link_titles,ad_creative_link_descriptions,ad_delivery_start_time,publisher_platforms";
/** The owner hears of it before the key ends. */
const SOON = 7 * DAY;
const WHERE: Record<string, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", MESSENGER: "Messenger", WHATSAPP: "WhatsApp", THREADS: "Threads", AUDIENCE_NETWORK: "Other apps" };

const NOT_YET = "Meta has not opened its ad library for you yet. Confirm your identity at facebook.com/ID, and wait until Meta says that it is done. That can take a few days. The Facebook account must be the one that made the key.";
const OVER = "Meta no longer accepts the key for the ad library. It works for about 60 days. Connect it again.";

interface Raw { id?: string; page_id?: string; page_name?: string; ad_creative_bodies?: string[]; ad_creative_link_titles?: string[]; ad_creative_link_descriptions?: string[]; ad_delivery_start_time?: string; publisher_platforms?: string[] }
interface Reply { data?: Raw[]; paging?: { cursors?: { after?: string }; next?: string } }
interface LibraryRow { key: string | null; since: number | null; ends_at: number | null; problem: string | null; next_at: number }
interface PageRow { competitor_id: number; page: string; name: string; read_at: number | null; next_at: number; note: string | null }
interface AdRow { id: number; competitor_id: number; remote_id: string; started_at: number; ended_at: number | null; title: string; text: string; places: string; name: string }

/** Ads that fill in a product by themselves carry marks such as {{product.name}}. */
const clean = (list: string[] | undefined, most: number): string => (list ?? []).map((t) => t.replace(/\{\{[^}]*\}\}/g, "…").trim()).find((t) => t && t !== "…")?.slice(0, most) ?? "";
const same = (a: { title: string; text: string }): string => `${a.title}\n${a.text}`.toLowerCase().replace(/\s+/g, " ");
const started = (r: Raw): number => Date.parse(r.ad_delivery_start_time ?? "");

export class Ads {
  #ctx: Ctx;
  #events: Events;
  #running: Promise<void> | null = null;
  #closing = false;

  constructor(ctx: Ctx, events: Events) {
    this.#ctx = ctx;
    this.#events = events;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#running);
  stop(): Promise<unknown> {
    this.#closing = true;
    return this.idle();
  }
  busy = (): string | null => (this.#running ? "Looking at the ads of your competitors" : null);

  // The connection

  #row = (): LibraryRow | undefined => one<LibraryRow>(this.#ctx.db, "SELECT key, since, ends_at, problem, next_at FROM ad_library WHERE id = 1");
  library(): AdLibrary {
    const r = this.#row();
    if (!r?.key) return { connected: false, since: null, endsAt: null, problem: null };
    const left = r.ends_at === null ? null : r.ends_at - this.#ctx.now();
    return { connected: true, since: r.since, endsAt: r.ends_at, problem: r.problem ?? (left !== null && left <= 0 ? OVER : left !== null && left < SOON ? "The key for the ad library ends within a week. Connect it again, so that nothing is missed." : null) };
  }
  #http = (secrets: Record<string, string>) => createHttp({ fetch: this.#ctx.fetch, hosts: [new URL(GRAPH).host], creds: secrets, secretKeys: Object.keys(secrets) });
  #ask = (key: string, query: Record<string, string>): Promise<Reply> =>
    graph<Reply>(this.#http({ key }), key, `ads_archive?${new URLSearchParams({ ad_type: "ALL", ad_reached_countries: '["ALL"]', fields: FIELDS, ...query })}`);
  #key(): string {
    const key = this.#row()?.key;
    if (!key) throw new UserError("The ad library is not connected yet. That is done on the page Competitors, under Settings.", 409);
    return this.#ctx.vault.decrypt(key);
  }

  /** The three things go to Meta once and are forgotten. A key that may not read the library is not kept. */
  async connect(input: { appId: string; appSecret: string; token: string }): Promise<void> {
    const { db, vault, now } = this.#ctx;
    try {
      const long = await lastingKey(this.#http(input), input);
      await this.#ask(long.access_token, { search_terms: "offer", ad_active_status: "ACTIVE", fields: "id", limit: "1" });
      run(db, `INSERT INTO ad_library (id, key, since, ends_at, problem, next_at) VALUES (1, ?1, ?2, ?3, NULL, 0)
        ON CONFLICT(id) DO UPDATE SET key = ?1, since = ?2, ends_at = ?3, problem = NULL, next_at = 0`, vault.encrypt(long.access_token), now(), long.expires_in ? now() + Math.round(long.expires_in) * 1_000 : null);
    } catch (e) {
      throw said(e);
    }
    audit(this.#ctx, "user", "competitors.ads_on");
    void this.read(true);
  }
  /** What the app has seen so far stays. */
  disconnect(): void {
    run(this.#ctx.db, "UPDATE ad_library SET key = NULL, ends_at = NULL, problem = NULL WHERE id = 1");
    audit(this.#ctx, "user", "competitors.ads_off");
  }

  // Whose page is it

  #rival(id: number): { id: number; name: string } {
    const c = one<{ id: number; name: string }>(this.#ctx.db, "SELECT id, name FROM competitors WHERE id = ?", id);
    if (!c) throw new UserError("This competitor is no longer on the list.", 404);
    return c;
  }
  /** Pages that run ads now and fit the words. The app does not decide, because many businesses have the same name. */
  async find(id: number, words: string): Promise<AdPage[]> {
    const { name } = this.#rival(id);
    const asked = (words.trim() || name).slice(0, 100);
    const found = await this.#ask(this.#key(), { search_terms: asked, ad_active_status: "ALL", limit: String(AT_ONCE) }).catch((e: unknown) => { throw said(e); });
    const parts = asked.toLowerCase().split(/\s+/);
    const fits = (n: string) => parts.filter((p) => n.toLowerCase().includes(p)).length;
    return [...Map.groupBy((found.data ?? []).filter((a) => a.page_id && a.page_name), (a) => a.page_id!)]
      .map(([page, ads]): AdPage => ({ id: page, name: ads[0]!.page_name!, ads: ads.length, sample: clean(ads[0]!.ad_creative_bodies, 160) || clean(ads[0]!.ad_creative_link_titles, 160) }))
      .sort((a, b) => fits(b.name) - fits(a.name) || b.ads - a.ads).slice(0, 8);
  }
  /** `address`: from the search, or what the owner copied out of the ad library. */
  link(id: number, address: string, name: string): void {
    const { db } = this.#ctx;
    this.#rival(id);
    const page = pageIn(address);
    if (!page) throw new UserError("The app finds no page in this address. Open the ads of this business in Meta's ad library, click on its name there, and copy the address from the top of the browser. It contains “view_all_page_id”.");
    const other = one<{ name: string }>(db, "SELECT c.name FROM competitor_ad_pages p JOIN competitors c ON c.id = p.competitor_id WHERE p.page = ? AND p.competitor_id <> ?", page, id);
    if (other) throw new UserError(`This page belongs to ${other.name} already.`, 409);
    transaction(db, () => {
      if (one<{ page: string }>(db, "SELECT page FROM competitor_ad_pages WHERE competitor_id = ?", id)?.page !== page) run(db, "DELETE FROM competitor_ads WHERE competitor_id = ?", id);
      run(db, "INSERT INTO competitor_ad_pages (competitor_id, page, name, next_at) VALUES (?1, ?2, ?3, 0) ON CONFLICT(competitor_id) DO UPDATE SET page = ?2, name = ?3, read_at = NULL, next_at = 0, note = NULL", id, page, name.trim().slice(0, 100));
    });
    void this.read(false);
  }
  unlink(id: number): void {
    run(this.#ctx.db, "DELETE FROM competitor_ads WHERE competitor_id = ?", id);
    run(this.#ctx.db, "DELETE FROM competitor_ad_pages WHERE competitor_id = ?", id);
  }

  // Reading

  tick = (): Promise<void> => this.read(false);
  read(everything: boolean): Promise<void> {
    if (this.#running) return everything ? this.#running.then(() => this.read(true)) : this.#running;
    this.#running = this.#all(everything).catch((e: unknown) => console.error("Ads of competitors:", e)).finally(() => (this.#running = null));
    return this.#running;
  }

  async #all(everything: boolean): Promise<void> {
    const { db, now, vault } = this.#ctx;
    const lib = this.#row();
    if (!lib?.key || (!everything && lib.next_at > now())) return;
    const key = vault.decrypt(lib.key), done = new Set<number>();
    for (;;) {
      if (this.#closing || asleep(this.#ctx)) return;
      const p = all<PageRow>(db, "SELECT * FROM competitor_ad_pages WHERE ?1 OR next_at <= ?2 ORDER BY next_at, competitor_id", Number(everything), now()).find((x) => !done.has(x.competitor_id));
      if (!p) return;
      done.add(p.competitor_id);
      try {
        const { ads, whole } = await this.#look(key, p.page);
        transaction(db, () => this.#keep(p, ads, whole));
        run(db, "UPDATE ad_library SET problem = NULL WHERE id = 1 AND problem IS NOT NULL");
      } catch (e) {
        if (!(e instanceof PublishError)) console.error("Reading the ads of a competitor failed unexpectedly:", e);
        // Without a key that works, asking for the next one makes no sense.
        if (e instanceof MetaProblem && (e.login || noAccess(e))) return void run(db, "UPDATE ad_library SET problem = ?, next_at = ? WHERE id = 1", said(e).message, now() + 6 * HOUR);
        const wait = e instanceof PublishError && e.kind === "retry" ? Math.max(e.retryAfter ?? 0, HOUR) : 6 * HOUR;
        run(db, "UPDATE competitor_ad_pages SET note = ?, next_at = ? WHERE competitor_id = ?", e instanceof PublishError ? `${e.message} The app tries again by itself.` : "The app could not read the ads. It tries again by itself.", now() + wait, p.competitor_id);
        if (e instanceof PublishError && e.kind === "retry") return void run(db, "UPDATE ad_library SET next_at = ? WHERE id = 1", now() + wait);
      }
    }
  }

  async #look(key: string, page: string): Promise<{ ads: Raw[]; whole: boolean }> {
    const ads: Raw[] = [];
    for (let n = 0, after: string | undefined; n < GOES; n++) {
      // Written by hand, because the number of a page can have more digits than a number in JavaScript.
      const r = await this.#ask(key, { search_page_ids: `[${page}]`, ad_active_status: "ACTIVE", limit: String(AT_ONCE), ...(after && { after }) });
      ads.push(...(r.data ?? []).filter((a) => a.id && /^\d+$/.test(a.id) && Number.isFinite(started(a)) && (!a.page_id || String(a.page_id) === page)));
      // The address of the next part contains the key, so only the mark in it is used.
      after = r.paging?.next ? r.paging.cursors?.after : undefined;
      if (!after) return { ads, whole: true };
    }
    return { ads, whole: false };
  }

  #keep(p: PageRow, ads: Raw[], whole: boolean): void {
    const { db, now: clock } = this.#ctx;
    const now = clock(), day = utcToLocal(now, getSettings(this.#ctx).timezone).slice(0, 10);
    // The owner may have chosen another page while the app was reading.
    if (!one(db, "SELECT 1 FROM competitor_ad_pages WHERE competitor_id = ? AND page = ?", p.competitor_id, p.page)) return;
    const old = all<{ remote_id: string; ended_at: number | null; title: string; text: string }>(db, "SELECT remote_id, ended_at, title, text FROM competitor_ads WHERE competitor_id = ?", p.competitor_id);
    const knownWords = new Set(old.map(same));
    for (const a of ads) {
      run(
        db,
        `INSERT INTO competitor_ads (competitor_id, remote_id, started_at, title, text, places) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(competitor_id, remote_id) DO UPDATE SET started_at = excluded.started_at, ended_at = NULL, title = excluded.title, text = excluded.text, places = excluded.places`,
        p.competitor_id, a.id!, started(a), clean(a.ad_creative_link_titles, 200) || clean(a.ad_creative_link_descriptions, 200), clean(a.ad_creative_bodies, 2_000), JSON.stringify([...new Set((a.publisher_platforms ?? []).flatMap((w) => WHERE[String(w).toUpperCase()] ?? []))]),
      );
    }
    const still = new Set(ads.map((a) => a.id!));
    if (whole) for (const o of old) if (o.ended_at === null && !still.has(o.remote_id)) run(db, "UPDATE competitor_ads SET ended_at = ? WHERE competitor_id = ? AND remote_id = ?", now, p.competitor_id, o.remote_id);
    run(db, "DELETE FROM competitor_ads WHERE ended_at < ?", now - KEEP);

    // The first look is only the beginning, and nothing in it is news.
    if (p.read_at !== null) {
      const running = this.#of(p.competitor_id).filter((a) => a.endedAt === null), url = adsOfPage(p.page), news: Happening[] = [];
      const fresh = running.filter((a) => !knownWords.has(same(a)));
      if (fresh.length) {
        news.push({
          kind: "ad", stamp: `ad:new:${day}`, title: `${fresh.length === 1 ? "A new ad" : `${fresh.length} new ads`} on Facebook and Instagram`, after: fresh.slice(0, 5).map((a) => [a.title, a.text.slice(0, 220)].filter(Boolean).join(": ")).join("\n"), url, weight: 2,
          why: "They pay to show this, so it matters to them right now.", move: "Look what they promise, and whether your own offer answers it.",
        });
      }
      for (const a of running) {
        const passed = a.startedAt + LONG_RUN * DAY;
        if (passed > p.read_at && passed <= now) news.push({ kind: "ad", stamp: `ad:long:${a.id}`, title: `An ad runs for ${LONG_RUN} days already`, after: [a.title, a.text.slice(0, 400)].filter(Boolean).join("\n"), url: a.url, weight: 2, why: "Nobody pays that long for an ad that brings nothing, so it probably works.", move: "Look what it promises and how it begins. An own version of the idea may work for you too." });
      }
      if (whole && !still.size && old.some((o) => o.ended_at === null)) news.push({ kind: "ad", stamp: `ad:none:${day}`, title: "No ads on Facebook and Instagram any more", url, weight: 1, why: "They stopped paying for ads there.", move: "Your own ads may be seen a little more easily now." });
      this.#events.add(p.competitor_id, null, news, now);
    }
    run(db, "UPDATE competitor_ad_pages SET read_at = ?, next_at = ?, note = NULL, name = COALESCE(NULLIF(?, ''), name) WHERE competitor_id = ?", now, now + DAY + (p.competitor_id % 60) * 60_000, ads[0]?.page_name?.slice(0, 100) ?? "", p.competitor_id);
  }

  // What the owner sees

  /** Several versions with the same words count as one. The longest running first, then those that ended last. */
  #of(only?: number): AdView[] {
    const now = this.#ctx.now();
    const rows = all<AdRow>(this.#ctx.db, "SELECT a.*, c.name FROM competitor_ads a JOIN competitors c ON c.id = a.competitor_id WHERE ?1 IS NULL OR c.id = ?1 ORDER BY a.started_at, a.id", only ?? null);
    return [...Map.groupBy(rows, (r) => `${r.competitor_id} ${r.ended_at === null} ${same(r)}`).values()].map((list): AdView => {
      const a = list[0]!, end = a.ended_at === null ? null : Math.max(...list.map((x) => x.ended_at!));
      return {
        id: a.id, competitorId: a.competitor_id, competitor: a.name, title: a.title, text: a.text, where: [...new Set(list.flatMap((x) => JSON.parse(x.places) as string[]))], startedAt: a.started_at, endedAt: end,
        days: Math.max(1, Math.round(((end ?? now) - a.started_at) / DAY)), versions: list.length, url: adAddress(a.remote_id),
      };
    }).sort((a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null) || (a.endedAt === null ? a.startedAt - b.startedAt : b.endedAt! - a.endedAt));
  }
  view(): AdsView {
    const { db } = this.#ctx;
    const running = this.#of().filter((a) => a.endedAt === null);
    const pages = all<PageRow & { rival: string }>(db, "SELECT p.*, c.name AS rival FROM competitor_ad_pages p JOIN competitors c ON c.id = p.competitor_id ORDER BY c.name COLLATE NOCASE, c.id");
    return {
      library: this.library(), longest: running.filter((a) => a.days >= LONG_RUN / 2).slice(0, 8),
      rivals: pages.map((p) => ({ id: p.competitor_id, name: p.rival, running: running.filter((a) => a.competitorId === p.competitor_id).length, page: p.name, note: p.note, readAt: p.read_at })),
      open: all<{ id: number; name: string }>(db, "SELECT id, name FROM competitors WHERE id NOT IN (SELECT competitor_id FROM competitor_ad_pages) ORDER BY name COLLATE NOCASE, id"),
    };
  }
  viewOne(id: number): AdsOfOne {
    this.#rival(id);
    const p = one<PageRow>(this.#ctx.db, "SELECT * FROM competitor_ad_pages WHERE competitor_id = ?", id), ads = this.#of(id);
    return { library: this.library(), page: p ? { id: p.page, name: p.name } : null, readAt: p?.read_at ?? null, note: p?.note ?? null, running: ads.filter((a) => a.endedAt === null), ended: ads.filter((a) => a.endedAt !== null).slice(0, 12) };
  }
  one(id: number): AdRow {
    const a = one<AdRow>(this.#ctx.db, "SELECT a.*, c.name FROM competitor_ads a JOIN competitors c ON c.id = a.competitor_id WHERE a.id = ?", id);
    if (!a) throw new UserError("This ad is no longer on the list.", 404);
    return a;
  }
  /** In short, for the AI. */
  forAi = (id: number, most: number): object[] | undefined => {
    const list = this.#of(id).filter((a) => a.endedAt === null).slice(0, most);
    return list.length ? list.map((a) => ({ ...(a.title && { title: a.title }), text: a.text.slice(0, 240), runs_for_days: a.days, where: a.where.join(", ") })) : undefined;
  };
}

const noAccess = (e: MetaProblem): boolean => e.code === 3 || e.code === 10 || (e.code >= 200 && e.code <= 299);
/** The usual words of Meta's connection speak about channels, and this is something else. */
function said(e: unknown): Error {
  if (e instanceof UserError) return e;
  if (e instanceof MetaProblem && e.login) return new UserError(OVER);
  if (e instanceof MetaProblem && noAccess(e)) return new UserError(`${NOT_YET}${e.said ? ` Meta said: ${e.said.replace(/[^.!?]$/, "$&.")}` : ""}`);
  if (e instanceof PublishError) return new UserError(e.message);
  return e instanceof Error ? e : new Error(String(e));
}

export function adRoutes(app: Hono<any>, ads: Ads, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const text = (label: string) => z.string().trim().min(1, `Fill in: ${label}.`).max(2_000);
  app.get("/api/competitors/ads", (c) => c.json(ads.view()));
  app.post("/api/competitors/ads/library", async (c) => {
    await ads.connect(await read(c, z.object({ appId: text("App ID"), appSecret: text("App secret"), token: text("Access token") })));
    return c.json(ads.view());
  });
  app.delete("/api/competitors/ads/library", (c) => {
    ads.disconnect();
    return c.json(ads.view());
  });
  app.get("/api/competitors/ads/:id", (c) => c.json(ads.viewOne(param(c))));
  app.post("/api/competitors/ads/:id/find", async (c) => c.json(await ads.find(param(c), (await read(c, z.object({ words: z.string().max(100) }))).words)));
  app.put("/api/competitors/ads/:id", async (c) => {
    const { address, name } = await read(c, z.object({ address: z.string().trim().min(1, "Paste the address.").max(1_000), name: z.string().max(200).default("") }));
    ads.link(param(c), address, name);
    return c.json(ads.viewOne(param(c)));
  });
  app.delete("/api/competitors/ads/:id", (c) => {
    ads.unlink(param(c));
    return c.json(ads.viewOne(param(c)));
  });
}

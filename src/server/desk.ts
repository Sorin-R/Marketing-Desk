import fs from "node:fs";
import path from "node:path";
import type { Hono } from "hono";
import { type Content, isEmpty } from "../shared/move.ts";
import type { BusinessView } from "../shared/types.ts";
import { Agent } from "./agent.ts";
import type { Auth, User } from "./auth.ts";
import { type BusinessRow, createBusiness, DB_FILE, folderOf, nameOf, openBusiness, rows, shownName, strike, sweep } from "./businesses.ts";
import { Checker } from "./check.ts";
import { Competitors } from "./competitors.ts";
import { audit, type Ctx, type Hub, UserError } from "./context.ts";
import { one, transaction } from "./db.ts";
import { downloaderOf } from "./downloader.ts";
import { Digests } from "./digest.ts";
import { Editor } from "./editor.ts";
import { FollowUps } from "./followups.ts";
import { Inbox } from "./inbox.ts";
import { Keys } from "./keys.ts";
import { Learn } from "./learn.ts";
import { Llm } from "./llm/service.ts";
import type { Businesses } from "./move.ts";
import { Online } from "./online.ts";
import { OwnNews } from "./own-news.ts";
import { contents } from "./parcel.ts";
import { Phone } from "./phone.ts";
import { Planner } from "./plan.ts";
import { Publisher } from "./publisher.ts";
import { Results } from "./results.ts";
import { Regulars } from "./regulars.ts";
import { SignIns } from "./signin.ts";
import { SignUps } from "./signup.ts";
import { Trends } from "./trends.ts";
import { Films } from "./films.ts";
import { Spoken } from "./spoken.ts";
import { Shots } from "./shots.ts";
import { Studio } from "./studio.ts";
import { Tools } from "./tools/service.ts";
import { Videos } from "./videos.ts";

/** How long a job in the background may take to end before its business is closed all the same. */
const PATIENCE = 10_000;
const atMost = (ms: number, work: Promise<unknown>): Promise<void> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work.then(() => undefined, () => undefined), new Promise<void>((r) => (timer = setTimeout(r, ms)))]).finally(() => clearTimeout(timer));
};

/** Everything that works for one business. Each has its own set, so all of them work at the same time and none knows of another. */
export class Running {
  readonly ctx: Ctx;
  /** When it was added. */
  readonly since: number;
  readonly llm: Llm;
  readonly tools: Tools;
  readonly studio: Studio;
  readonly shots: Shots;
  readonly videos: Videos;
  readonly editor: Editor;
  readonly agent: Agent;
  readonly publisher: Publisher;
  readonly results: Results;
  readonly online: Online;
  readonly planner: Planner;
  readonly inbox: Inbox;
  readonly followups: FollowUps;
  readonly regulars: Regulars;
  readonly signUps: SignUps;
  readonly checker: Checker;
  readonly phone: Phone;
  readonly signIns: SignIns;
  readonly competitors: Competitors;
  readonly learn: Learn;
  readonly ownNews: OwnNews;
  readonly trends: Trends;
  readonly spoken: Spoken;
  readonly films: Films;
  readonly digests: Digests;
  /** The jobs in the background. Each one can say when it has nothing in its hands. */
  readonly workers: { idle(): Promise<unknown>; stop(): Promise<unknown> }[];
  /** Its part of the web interface. */
  app?: Hono<any>;
  #keys: Keys;
  #held = new Set<Promise<unknown>>();

  constructor(ctx: Ctx, since: number, taken: (token: string) => string | null) {
    this.ctx = ctx;
    this.since = since;
    this.llm = new Llm(ctx);
    this.tools = new Tools(ctx, this.llm);
    this.studio = new Studio(ctx, this.llm);
    this.videos = new Videos(ctx, this.llm);
    this.shots = new Shots(ctx, this.llm);
    this.editor = new Editor(ctx);
    this.agent = new Agent(ctx, this.llm);
    this.publisher = new Publisher(ctx);
    this.results = new Results(ctx);
    this.online = new Online(ctx);
    this.#keys = new Keys(ctx);
    this.planner = new Planner(ctx, this.llm, this.results);
    this.inbox = new Inbox(ctx, this.llm);
    this.followups = new FollowUps(ctx, this.llm);
    this.regulars = new Regulars(ctx, this.llm, this.inbox);
    this.signUps = new SignUps(ctx, this.llm);
    this.checker = new Checker(ctx, this.llm);
    this.phone = new Phone(ctx, this.publisher, this.llm, this.checker, taken);
    this.signIns = new SignIns(ctx);
    this.competitors = new Competitors(ctx, this.llm);
    ctx.competitors = this.competitors;
    this.learn = new Learn(ctx, this.llm);
    this.ownNews = new OwnNews(ctx, this.llm);
    this.trends = new Trends(ctx, this.llm);
    this.spoken = new Spoken(ctx, this.llm);
    this.films = new Films(ctx, this.llm);
    this.digests = new Digests(ctx);
    ctx.digests = this.digests;
    this.workers = [this.publisher, this.shots, this.tools, this.results, this.online, this.#keys, this.planner, this.inbox, this.followups, this.signUps, this.phone, this.checker, this.competitors, this.learn, this.ownNews, this.trends, this.spoken, this.digests];
  }

  start(): void {
    for (const w of [this.publisher, this.shots, this.tools, this.results, this.#keys, this.planner, this.inbox, this.followups, this.signUps, this.phone, this.competitors, this.learn, this.ownNews, this.trends, this.digests]) w.start();
  }

  stop = (): Promise<unknown> => Promise.all(this.workers.map((w) => w.stop()));

  /** Remembers a request in progress, so that the database is not closed under it. */
  hold<T>(work: Promise<T>): Promise<T> {
    const mine: Promise<unknown> = work.catch(() => undefined).finally(() => this.#held.delete(mine));
    this.#held.add(mine);
    return work;
  }

  /** From the first line on nothing new begins. */
  async close(): Promise<void> {
    this.ctx.closed = true;
    this.agent.stopAll();
    await atMost(PATIENCE, Promise.all([this.stop(), ...this.#held]));
    this.ctx.db.close();
  }
}

/** All businesses, each with its own work. */
export class Desk implements Businesses {
  readonly hub: Hub;
  #open = new Map<string, Running>();
  #started = false;
  #again?: NodeJS.Timeout;
  /** How long until it tries again to delete a folder. */
  patience = 60_000;

  constructor(hub: Hub) {
    this.hub = hub;
    // There is always one, so that the app never stands there without anything to show.
    if (!rows(hub).length) createBusiness(hub);
    for (const row of rows(hub)) this.#begin(row);
  }

  #begin(row: BusinessRow): Running {
    const file = path.join(folderOf(this.hub, row.folder), DB_FILE);
    if (!fs.existsSync(file)) console.error(`The data of ${shownName(row.name)} is missing: ${file}. It starts empty. If you have a copy of the folder, stop the app and put it back.`);
    const r: Running = new Running(openBusiness(this.hub, row), row.created_at, (token) => {
      const other = this.each().find((x) => x !== r && x.phone.has(token));
      return other ? shownName(nameOf(other.ctx)) : null;
    });
    this.#open.set(row.id, r);
    if (this.#started) r.start();
    return r;
  }

  each = (): Running[] => [...this.#open.values()];
  all = (): Ctx[] => this.each().map((r) => r.ctx);
  workers = () => this.each().flatMap((r) => r.workers);
  get = (id: string): Running | undefined => this.#open.get(id);
  first = (): Running => this.each()[0]!;

  /** For the menu. The numbers say where the owner is needed, because nobody looks at all businesses all the time. */
  list = (): BusinessView[] => this.each().map(({ ctx }) => {
    const n = (sql: string) => one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM ${sql}`)!.n;
    return {
      id: ctx.business, name: shownName(nameOf(ctx)), waiting: n("posts WHERE status = 'review'"),
      problems: n("accounts WHERE status <> 'ok'") + n("post_targets WHERE status IN ('failed', 'unknown', 'missed')"),
    };
  });

  add(input: { name: string; timezone?: string }): Running {
    const row = createBusiness(this.hub, input);
    audit(this.hub, "user", "business.added", { name: row.name });
    return this.#begin(row);
  }

  /** A tool comes from the owner's computer. Its business has the same name in the addresses of both sides. */
  async forTools(b: { id: string; name: string; timezone: string }): Promise<Running> {
    const known = this.get(b.id);
    if (known) return known;
    // The one that a new server starts with is only a placeholder.
    const only = this.each().length === 1 ? this.first() : null;
    const unused = only && isEmpty({ ...contents(this.hub, [only.ctx]), models: 0 }) && !one(only.ctx.db, "SELECT 1 FROM optouts") ? only : null;
    const row = createBusiness(this.hub, b);
    audit(this.hub, "computer", "business.added", { name: row.name });
    const r = this.#begin(row);
    if (unused) await this.#end(unused);
    return r;
  }

  async #end(r: Running): Promise<void> {
    const id = r.ctx.business;
    r.ctx.closed = true;
    this.#open.delete(id);
    transaction(this.hub.db, () => strike(this.hub, rows(this.hub).filter((x) => x.id === id)));
    if (!this.#open.size) this.#begin(createBusiness(this.hub));
    await r.close();
    this.tidy();
  }

  /**
   * Deletes the folders that no business needs any more. While somebody still looks at a picture or a video in one,
   * Windows does not let go of it, so the app tries again until it is gone.
   */
  tidy(): void {
    clearTimeout(this.#again);
    sweep(this.hub);
    if (one(this.hub.db, "SELECT 1 FROM leftovers")) this.#again = setTimeout(() => this.tidy(), this.patience).unref();
  }

  /** What would be gone with it. */
  about(id: string): { holds: Content; waiting: number } {
    const r = this.get(id);
    if (!r) throw new UserError("This business no longer exists.", 404);
    return { holds: { ...contents(this.hub, [r.ctx]), models: 0 }, waiting: one<{ n: number }>(r.ctx.db, "SELECT COUNT(*) AS n FROM posts WHERE status = 'approved' AND id IN (SELECT post_id FROM post_targets WHERE status = 'queued')")!.n };
  }

  /** Deletes one business and everything in it. The others do not notice. */
  async remove(id: string, auth: Auth, user: User, password: string): Promise<void> {
    await auth.confirm(user, password);
    const r = this.get(id);
    if (!r) throw new UserError("This business no longer exists.", 404);
    if (one(r.ctx.db, "SELECT 1 FROM tools WHERE status = 'moved'")) throw new UserError("Some tools of this business work on your server. Bring them back or delete them first.", 409);
    audit(this.hub, "user", "business.deleted", { name: nameOf(r.ctx) });
    await this.#end(r);
  }

  /** After a move, other folders belong to the businesses. What was open is closed, and the new ones begin. */
  async reopen(): Promise<void> {
    const old = this.each();
    for (const r of old) r.ctx.closed = true;
    this.#open.clear();
    for (const row of rows(this.hub)) this.#begin(row);
    await Promise.all(old.map((r) => r.close()));
    this.tidy();
  }

  start(): void {
    this.#started = true;
    for (const r of this.each()) r.start();
  }

  stop(): Promise<unknown> {
    clearTimeout(this.#again);
    return Promise.all([downloaderOf(this.hub).stop(), ...this.each().map((r) => r.stop())]);
  }

  close(): void {
    clearTimeout(this.#again);
    for (const r of this.each()) r.ctx.db.close();
    this.hub.db.close();
  }
}

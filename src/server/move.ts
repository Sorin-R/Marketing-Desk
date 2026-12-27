import { hkdfSync, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { APP_VERSION } from "../shared/app.ts";
import { describeContent, isEmpty, type MoveJob, type MoveStep, type MoveView, type ServerLook } from "../shared/move.ts";
import { recheckAccount } from "./accounts.ts";
import type { Auth, User } from "./auth.ts";
import { nameOf, shownName } from "./businesses.ts";
import { audit, type Ctx, type Hub, saveSettings, UserError } from "./context.ts";
import { all, MIGRATIONS, one, run, SHARED, transaction } from "./db.ts";
import { bearer, bringBack, call, type Device, type Devices, need, NoAnswer, part, serverLink, Unreached } from "./link.ts";
import { isNearby } from "./llm/service.ts";
import { findNetwork } from "./networks.ts";
import { contents, DATA, dropFolder, empty, everyStop, FILE, type FileInfo, findFile, hashOf, mediaFiles, pack, sizeOf, type Stop, unpack } from "./parcel.ts";
import { asleep, readPlace, savePlace } from "./place.ts";
import { Vault } from "./vault.ts";

/** Small enough for a slow line and for the limits of the programs in front of a server. */
export const PART = 8_000_000;
const LARGEST = 4_000_000_000;
/** The server goes on working by itself when the computer stays silent for this long in the middle of a return. */
const LOAN = 10 * 60_000;
const EVERY = 60_000;
const HOUR = 3_600_000;

const file = z.object({ name: z.string().regex(FILE), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) });
const data = file.extend({ name: z.string().regex(DATA), size: z.number().int().positive().max(LARGEST) });
const parcel = z.object({
  id: z.uuid(), schema: z.number().int(), shared: z.number().int(), files: z.array(file).max(200_000), data: z.array(data).max(10_000).optional(),
  /** The tools of each business, by its id. Some of them may still be on the server, where they were on loan. */
  tools: z.record(z.string().max(20), z.array(z.string().max(100)).max(10_000)),
});
type Parcel = z.infer<typeof parcel>;
interface Loan { id: string; files: FileInfo[]; data: FileInfo[] }
/** All businesses that are open here. After a move, others take their place. */
export interface Businesses { all(): Ctx[]; workers(): { idle(): Promise<unknown> }[]; reopen(): Promise<void> }

/** Only the two sides of this one move can read the keys and passwords in the file, even if somebody finds it on a disk. */
const lockFor = (token: string, id: string) => new Vault(Buffer.from(hkdfSync("sha256", token, id, "marketing-desk/move", 32)));

/**
 * Moves everything between the computer and the server, and back.
 *
 * The rule behind the order of the steps: at no moment may both sides work. So the side that gives stops first. When the
 * connection breaks at the last step, the computer rests until the server has said whether it took over.
 */
export class Moves {
  #ctx: Hub;
  #auth: Auth;
  #desk: Businesses;
  #held = new Set<Promise<unknown>>();
  #job: MoveJob | null = null;
  #work: Promise<void> | null = null;
  #problem: string | null = null;
  #timer: NodeJS.Timeout | null = null;
  #asked = 0;
  /** The server's side: what is arriving, and what was lent to the computer. */
  #arriving: Parcel | null = null;
  #loan: { id: string; timer: NodeJS.Timeout } | null = null;
  #checking: Promise<void> | null = null;
  /** How long to wait for work in progress, and before trying a broken line again. Tests are less patient. */
  patience = 90_000;
  waits = [1_000, 4_000, 15_000];

  constructor(hub: Hub, auth: Auth, desk: Businesses) {
    this.#ctx = hub;
    this.#auth = auth;
    this.#desk = desk;
  }

  #dir = (...parts: string[]) => path.join(this.#ctx.env.dataDir, ...parts);
  #drop = (folder: string) => dropFolder(this.#dir(folder));

  start(): void {
    // What was half done when the app closed. A file that the computer already fetched is still needed.
    this.#drop("incoming");
    this.#drop("outgoing");
    if (readPlace(this.#ctx).at !== "taking") this.#drop("arriving");
    this.#timer = setInterval(() => void this.tick(), EVERY);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    if (this.#loan) clearTimeout(this.#loan.timer);
    await Promise.all([this.#work, this.#checking]);
  }

  /** Keeps a move from starting while this is being done. */
  hold<T>(work: Promise<T>): Promise<T> {
    const mine: Promise<unknown> = work.catch(() => undefined).finally(() => this.#held.delete(mine));
    this.#held.add(mine);
    return work;
  }

  /** From here on nothing new begins, and what has begun may finish. */
  async #freeze(): Promise<void> {
    this.#ctx.moving = true;
    const quiet = async () => {
      // One job can hand something to the next.
      for (let i = 0; i < 3; i++) await Promise.allSettled([...this.#held, ...this.#desk.workers().map((w) => w.idle())]);
      return true;
    };
    const late = new AbortController();
    const done = await Promise.race([quiet(), pause(this.patience, false, { signal: late.signal, ref: false }).catch(() => false)]);
    late.abort();
    if (done) return;
    this.#ctx.moving = false;
    throw new UserError("The app is still working on something, for example sending a post or waiting for the AI. Nothing was moved. Try again in a few minutes.", 409);
  }

  /** Asks again whatever is still open with the other side. */
  tick(): Promise<void> {
    if (this.#work) return this.#work;
    const p = readPlace(this.#ctx);
    const ask = p.at === "unsure" ? () => this.#settle() : p.at === "taking" ? () => this.#take() : p.at !== "here" ? null : p.owes ? () => this.#finish()
      : p.back && this.#ctx.now() - this.#asked >= HOUR && serverLink(this.#ctx) ? () => this.#stops() : null;
    if (!ask) return Promise.resolve();
    return this.#keep(ask().catch((e: unknown) => void (e instanceof UserError || console.error("Move:", e))));
  }

  #keep(work: Promise<void>): Promise<void> {
    this.#work = work.finally(() => (this.#work = null));
    return this.#work;
  }

  /* Both sides */

  async view(ask: boolean): Promise<MoveView> {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    const link = serverLink(ctx);
    const v: MoveView = {
      place: p.at, name: p.name ?? link?.name ?? null, url: "url" in p ? p.url : (link?.url ?? null), since: p.since ?? null, job: this.#job && { ...this.#job }, problem: this.#problem, holds: contents(ctx, this.#desk.all()),
    };
    if (ask && link) {
      try {
        v.server = await call<ServerLook>(ctx, link.url, "/api/device/move", "GET", undefined, need(ctx).token);
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        v.server = null;
        v.problem ??= e.message;
      }
    }
    return v;
  }

  /** The other copy is gone for good, so this one works again. It cannot know what the other one did, so nothing goes out by itself. */
  async wake(user: User, password: string): Promise<void> {
    await this.#auth.confirm(user, password);
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (this.#work || this.#job) throw new UserError("Something is being moved right now. Please wait a moment.", 409);
    if (p.at === "here") throw new UserError("This copy works already.", 409);
    const other = p.at === "home" ? "Your computer" : "Your server";
    for (const b of this.#desk.all()) transaction(b.db, () => {
      run(b.db, "UPDATE post_targets SET status = 'missed', error = ? WHERE status = 'queued' AND post_id IN (SELECT id FROM posts WHERE scheduled_at <= ?)", `${other} may have sent this post already. Please check before you send it.`, ctx.now());
      for (const t of ["letters", "tool_mail"]) run(b.db, `UPDATE ${t} SET status = 'unknown', text = '', error = ? WHERE status IN ('waiting', 'sending')`, `${other} may have sent this.`);
      run(b.db, "UPDATE followups SET auto = 0");
      saveSettings(b, { paused: true });
    });
    // Only now, so that no business begins before all of them are stopped.
    savePlace(ctx, { at: "here" });
    for (const b of this.#desk.all()) b.tools?.replan();
    this.#drop("arriving");
    this.#problem = null;
    audit(ctx, "user", "move.woken");
  }

  /* The computer's side */

  async begin(kind: "out" | "back", user: User, password: string): Promise<void> {
    await this.#auth.confirm(user, password);
    const ctx = this.#ctx;
    need(ctx);
    if (this.#job || this.#work) throw new UserError("Something is being moved already. Please wait a moment.", 409);
    const { at } = readPlace(ctx);
    if (kind === "out" && at !== "here") throw new UserError("Your server does the work already.", 409);
    const mine = contents(ctx, this.#desk.all());
    if (kind === "out" && isEmpty(mine)) throw new UserError("There is nothing here to move yet.", 409);
    if (kind === "back" && at !== "there" && !(at === "here" && isEmpty(mine))) throw new UserError(`This computer has its own content: ${describeContent(mine)}. Bringing everything back would replace it.`, 409);
    this.#problem = null;
    this.#job = { kind, step: "check", done: 0, total: 0 };
    void this.#keep((kind === "out" ? this.#out() : this.#back()).catch((e: unknown) => {
      if (!(e instanceof UserError)) console.error("Move:", e);
      this.#problem = e instanceof UserError ? e.message : "Something went wrong inside the app. The details are in its log. Nothing was moved.";
    }).finally(() => {
      this.#job = null;
    }));
  }

  /** For tests: resolves when the job has ended. */
  done = (): Promise<void> => this.#work ?? Promise.resolve();

  #step(step: MoveStep, total = 0): void {
    Object.assign(this.#job!, { step, done: 0, total });
  }

  async #out(): Promise<void> {
    const ctx = this.#ctx;
    const s = need(ctx);
    const ask = <T>(where: string, method: string, body?: unknown) => call<T>(ctx, s.url, `/api/device/move${where}`, method, body, s.token);
    if ((readPlace(ctx) as { owes?: string }).owes) await this.#finish();
    // Tools that already work there come back first, so that everything travels together and nothing is left over.
    for (const b of this.#desk.all()) for (const t of b.tools?.list() ?? []) if (t.status === "moved") await bringBack(b, t.id);
    const id = randomUUID();
    const tell = (data?: FileInfo[]) => ask<{ missing: { name: string; at: number }[] }>("", "POST", {
      id, schema: MIGRATIONS.length, shared: SHARED.length, files: mediaFiles(this.#desk.all()), data,
      tools: Object.fromEntries(this.#desk.all().map((b) => [b.business, (b.tools?.list() ?? []).map((t) => t.id)])),
    } satisfies Parcel);
    const send = async (missing: { name: string; at: number }[]) => {
      this.#job!.total = missing.reduce((n, f) => n + sizeOf(this.#mine(f.name)) - f.at, 0);
      for (const f of missing) await this.#send(`/api/device/move/${id}/${f.name}`, this.#mine(f.name), f.at);
    };
    const first = await tell();
    this.#step("pictures");
    await send(first.missing);

    this.#step("pause");
    // It may be renewing a key, which must not stay behind.
    await this.#checking;
    await this.#freeze();
    try {
      const data = pack(ctx, this.#desk.all(), this.#dir("outgoing"), lockFor(s.token, id));
      this.#step("data");
      await send((await tell(data)).missing);
      this.#step("switch");
      savePlace(ctx, { at: "unsure", id, name: s.name, url: s.url, since: ctx.now() });
      try {
        await ask(`/${id}/commit`, "POST", {});
      } catch (e) {
        // It never left this computer, so the server cannot have taken over.
        if (e instanceof Unreached) {
          savePlace(ctx, { at: "here" });
          throw e;
        }
        await this.#settle();
        if (readPlace(ctx).at === "here" && !(e instanceof NoAnswer)) throw e;
        return;
      }
      this.#arrived();
    } finally {
      ctx.moving = false;
      this.#drop("outgoing");
    }
  }

  #mine(name: string): string {
    const file = DATA.test(name) ? this.#dir("outgoing", name) : findFile(this.#desk.all(), name);
    if (!file) throw new UserError("A picture was deleted while everything was being copied. Nothing was moved. Please try again.", 409);
    return file;
  }

  #arrived(): void {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (p.at !== "unsure") return;
    savePlace(ctx, { ...p, at: "there" });
    audit(ctx, "user", "move.out", { name: p.name });
  }

  /** Did the server take over? Whatever it answers is final: a move that it did not finish by now, it never will. */
  async #settle(): Promise<void> {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (p.at !== "unsure") return;
    const s = need(ctx);
    const { done } = await call<{ done: boolean }>(ctx, s.url, `/api/device/move/${p.id}/settle`, "POST", {}, s.token);
    if (done) return this.#arrived();
    savePlace(ctx, { at: "here" });
    this.#problem = "The connection broke before your server took over. Everything goes on here as before. You can start the move again.";
  }

  async #back(): Promise<void> {
    const ctx = this.#ctx;
    const s = need(ctx);
    const ask = <T>(where: string, method: string, body?: unknown) => call<T>(ctx, s.url, `/api/device/back${where}`, method, body, s.token);
    const look = await ask<{ schema: number; shared: number; files: FileInfo[] }>("", "GET");
    // The server would be paused for nothing if this came up later.
    if (look.schema > MIGRATIONS.length || look.shared > SHARED.length) throw new UserError("Your server has a newer version of the app than this computer. Update the app here first, then try again.", 409);
    const to = (name: string) => this.#dir("arriving", name);
    const fetch = async (id: string, files: FileInfo[]) => {
      const missing = files.filter((f) => sizeOf(to(f.name)) !== f.size && !findFile(this.#desk.all(), f.name, f.size));
      this.#job!.total = missing.reduce((n, f) => n + f.size, 0);
      fs.mkdirSync(this.#dir("arriving"), { recursive: true });
      for (const f of missing) await this.#fetch(`/api/device/back/${id}/${f.name}`, f, to(f.name));
    };
    // The pictures of a try that broke off are still good. The data is not.
    const dropData = () => {
      for (const name of fs.existsSync(this.#dir("arriving")) ? fs.readdirSync(this.#dir("arriving")) : []) if (DATA.test(name)) fs.rmSync(to(name), { force: true });
    };
    this.#step("pictures");
    await fetch("files", look.files);

    this.#step("pause");
    const loan = await ask<Loan>("", "POST", {});
    const was = readPlace(ctx);
    try {
      dropData();
      await fetch("files", loan.files);
      this.#step("data");
      await fetch(loan.id, loan.data);
    } catch (e) {
      // The server goes on. Without this word it would wait for ten minutes first.
      dropData();
      await ask(`/${loan.id}`, "DELETE").catch(() => undefined);
      throw e;
    }
    this.#step("switch");
    savePlace(ctx, { at: "taking", id: loan.id, name: s.name, url: s.url, since: ctx.now(), was });
    try {
      await this.#take();
    } catch (e) {
      if (e instanceof NoAnswer) throw new UserError("The connection broke at the last step. The app asks your server again every minute and goes on by itself.", 502);
      throw e;
    }
  }

  /** The server stops for good first. Only then does this copy begin. */
  async #take(): Promise<void> {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (p.at !== "taking") return;
    const s = need(ctx);
    try {
      await call(ctx, s.url, `/api/device/back/${p.id}/commit`, "POST", {}, s.token);
    } catch (e) {
      // A clear no: the server went on by itself, and with it, what was fetched is out of date.
      if (!(e instanceof UserError) || e.status !== 409) throw e;
      savePlace(ctx, p.was);
      this.#drop("arriving");
      this.#problem = `${e.message} Everything goes on there as before.`;
      return;
    }
    const here = this.#desk.all();
    unpack(ctx, here, this.#dir("arriving"), lockFor(s.token, p.id), { at: "here", owes: p.id, back: true, name: p.name, since: ctx.now() }, (name) => {
      const arrived = this.#dir("arriving", name);
      return fs.existsSync(arrived) ? arrived : findFile(here, name);
    });
    this.#drop("arriving");
    await this.#desk.reopen();
    audit(ctx, "user", "move.back", { name: p.name });
    this.#tryChannels();
    if (this.#job) this.#step("tidy");
    // Not urgent: the server rests, and the app asks again.
    await this.#finish().catch((e: unknown) => void (e instanceof UserError || console.error("Move:", e)));
  }

  /** Everything arrived here, so the server can delete its copy. */
  async #finish(): Promise<void> {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (p.at !== "here" || !p.owes) return;
    const s = need(ctx);
    await call(ctx, s.url, `/api/device/back/${p.owes}/finish`, "POST", {}, s.token);
    const { owes: _, ...rest } = p;
    savePlace(ctx, rest);
  }

  /** Letters that the server sent have a link to stop them, which leads there. */
  async #stops(): Promise<void> {
    const ctx = this.#ctx;
    this.#asked = ctx.now();
    const s = need(ctx);
    const list = await call<Stop[]>(ctx, s.url, "/api/device/stops", "GET", undefined, s.token);
    for (const b of this.#desk.all()) transaction(b.db, () => {
      for (const o of list) if (o.business === b.business) run(b.db, "INSERT OR IGNORE INTO optouts VALUES (?, ?, ?)", o.address, o.at, o.source);
    });
  }

  /** A part is only repeated, never doubled: the other side says how much it has. */
  async #again<T>(work: () => Promise<T>): Promise<T> {
    for (const wait of this.waits) {
      try {
        return await work();
      } catch (e) {
        if (!(e instanceof NoAnswer || e instanceof Unreached)) throw e;
        await pause(wait);
      }
    }
    return work();
  }

  async #send(url: string, from: string, at: number): Promise<void> {
    const s = need(this.#ctx);
    const size = sizeOf(from);
    const handle = await fs.promises.open(from, "r");
    try {
      while (at < size) {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(PART, size - at)), 0, null, at);
        const next = await this.#again(async () => ((await (await part(this.#ctx, s, `${url}?at=${at}`, "PUT", buffer.subarray(0, bytesRead))).json()) as { size: number }).size);
        this.#job!.done += Math.max(0, next - at);
        at = next;
      }
    } finally {
      await handle.close();
    }
  }

  async #fetch(url: string, f: { size: number; sha256: string }, to: string): Promise<void> {
    const s = need(this.#ctx);
    const half = `${to}.part`;
    fs.rmSync(half, { force: true });
    for (let at = 0; at < f.size; ) {
      const bytes = await this.#again(async () => Buffer.from(await (await part(this.#ctx, s, `${url}?at=${at}`, "GET")).arrayBuffer()));
      if (!bytes.length) break;
      await fs.promises.appendFile(half, bytes);
      at += bytes.length;
      this.#job!.done += bytes.length;
    }
    if (sizeOf(half) !== f.size || hashOf(half) !== f.sha256) {
      fs.rmSync(half, { force: true });
      throw new UserError("A file was damaged on the way. Nothing was moved. Please try again.", 502);
    }
    fs.renameSync(half, to);
  }

  /* The server's side */

  look(): ServerLook {
    const here = this.#desk.all();
    const w = here.map(({ db }) => one<{ n: number; next: number | null }>(db, "SELECT COUNT(DISTINCT p.id) AS n, MIN(p.scheduled_at) AS next FROM posts p JOIN post_targets t ON t.post_id = p.id WHERE p.status = 'approved' AND t.status = 'queued'")!);
    const next = w.flatMap((x) => (x.next === null ? [] : [x.next]));
    const whose = (b: Ctx) => (here.length > 1 ? `${shownName(nameOf(b))}: ` : "");
    return {
      version: APP_VERSION, schema: MIGRATIONS.length, shared: SHARED.length, place: readPlace(this.#ctx).at, holds: contents(this.#ctx, here), checking: this.#checking !== null,
      waiting: w.reduce((n, x) => n + x.n, 0), next: next.length ? Math.min(...next) : null,
      attention: [
        ...here.flatMap((b) => all<{ network: string; label: string; last_error: string | null }>(b.db, "SELECT network, label, last_error FROM accounts WHERE status <> 'ok' ORDER BY id").map((a) => `${whose(b)}${findNetwork(b, a.network)?.name ?? a.network}, ${a.label}: ${a.last_error ?? "it does not work."}`)),
        ...all<{ label: string; base_url: string }>(this.#ctx.db, "SELECT label, base_url FROM llm_connections ORDER BY id").filter((m) => isNearby(new URL(m.base_url).hostname)).map((m) => `The AI model ${m.label} runs on your computer or in your home network, so the server cannot reach it. Add another one there.`),
      ],
    };
  }

  #incoming = (...parts: string[]) => this.#dir("incoming", ...parts);

  prepare(p: Parcel): { missing: { name: string; at: number }[] } {
    const ctx = this.#ctx;
    const at = readPlace(ctx).at;
    if (at !== "here" || ctx.moving) throw new UserError("Your server is still busy with the last move. Try again in a few minutes.", 409);
    if (p.schema > MIGRATIONS.length || p.shared > SHARED.length) throw new UserError("Your server has an older version of the app than this computer. Update it first, then try again.", 409);
    this.#mustBeEmpty(p.tools);
    if (this.#arriving?.id !== p.id) fs.rmSync(this.#incoming(), { recursive: true, force: true });
    this.#arriving = p;
    fs.mkdirSync(this.#incoming(p.id), { recursive: true });
    const missing = [...p.files, ...(p.data ?? [])].map((f) => ({ name: f.name, size: f.size, at: Math.max(0, sizeOf(this.#incoming(p.id, f.name))) })).filter((f) => f.at < f.size);
    // The data is there twice for a moment, and the server itself needs some room too.
    const needed = missing.reduce((n, f) => n + f.size - f.at, 0) + (p.data ?? []).reduce((n, f) => n + f.size, 0) * 2 + 200_000_000;
    const { bavail, bsize } = fs.statfsSync(ctx.env.dataDir);
    if (bavail * bsize < needed) throw new UserError(`Your server has too little free space. It needs about ${Math.ceil(needed / 1e9)} GB.`, 409);
    return { missing: missing.map(({ name, at }) => ({ name, at })) };
  }

  #mustBeEmpty(tools: Parcel["tools"]): void {
    const c = contents(this.#ctx, this.#desk.all(), tools);
    if (!isEmpty(c)) throw new UserError(`There is already something on your server: ${describeContent(c)}. A move would replace it, so it did not start. If you do not need it, open Settings on the server, then Your computer, and press Empty this server.`, 409);
  }

  /** One part of a file. A part that came twice, because its answer got lost, is not added twice. */
  receive(id: string, name: string, at: number, bytes: Uint8Array): { size: number } {
    const p = this.#expected(id);
    const f = [...(p.data ?? []), ...p.files].find((x) => x.name === name);
    if (!f) throw new UserError("This file was not announced.", 409);
    const to = this.#incoming(id, name);
    const have = Math.max(0, sizeOf(to));
    if (at !== have || have + bytes.length > f.size) return { size: have };
    fs.appendFileSync(to, bytes);
    const size = have + bytes.length;
    if (size === f.size && hashOf(to) !== f.sha256) {
      fs.rmSync(to);
      throw new UserError("A file was damaged on the way. Nothing was moved. Please try again.", 409);
    }
    return { size };
  }

  #expected(id: string): Parcel {
    if (this.#arriving?.id !== id) throw new UserError("Your server does not know this move any more. Please start it again.", 409);
    return this.#arriving;
  }

  /** The last step of the way there. After it the server works, and answers yes for ever when it is asked about this move. */
  async arrive(id: string, token: string, from: Device): Promise<void> {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (p.at === "here" && p.received === id) return;
    const { files, data, tools } = this.#expected(id);
    if (p.at !== "here" || ctx.moving) throw new UserError("Your server is still busy with the last move. Try again in a few minutes.", 409);
    this.#mustBeEmpty(tools);
    if (!data || [...data, ...files].some((f) => sizeOf(this.#incoming(id, f.name)) !== f.size)) throw new UserError("Something is still missing on your server. Nothing was moved. Please try again.", 409);
    unpack(ctx, this.#desk.all(), this.#incoming(id), lockFor(token, id), { at: "here", received: id, name: from.name, since: ctx.now() }, (name) => (fs.existsSync(this.#incoming(id, name)) ? this.#incoming(id, name) : null));
    this.#forget();
    await this.#desk.reopen();
    audit(ctx, "computer", "move.arrived", { name: from.name });
    this.#tryChannels();
  }

  #forget(): void {
    this.#arriving = null;
    this.#drop("incoming");
  }

  settle(id: string): { done: boolean } {
    const p = readPlace(this.#ctx);
    if (p.at === "here" && p.received === id) return { done: true };
    if (this.#arriving?.id === id) this.#forget();
    return { done: false };
  }

  /** Some networks and mail servers treat a server differently from a computer at home. Better to know now than at the time of the next post. */
  #tryChannels(): void {
    this.#checking = this.#check().finally(() => (this.#checking = null));
  }

  async #check(): Promise<void> {
    for (const b of this.#desk.all()) for (const a of asleep(b) ? [] : all<{ id: number }>(b.db, "SELECT id FROM accounts ORDER BY id")) {
      if (asleep(b)) return;
      await recheckAccount(b, a.id).catch((e: unknown) => void (e instanceof UserError || console.error("Move:", e)));
    }
  }

  offer(): { schema: number; shared: number; files: FileInfo[] } {
    const p = readPlace(this.#ctx);
    if (p.at === "home") throw new UserError("Your server has given everything back already.", 409);
    if (isEmpty(contents(this.#ctx, this.#desk.all()))) throw new UserError("There is nothing on your server to bring back.", 409);
    return { schema: MIGRATIONS.length, shared: SHARED.length, files: mediaFiles(this.#desk.all()) };
  }

  /** Pauses the server and packs everything. If the computer then falls silent, the server goes on by itself. */
  async lend(token: string): Promise<Loan> {
    this.offer();
    this.#release();
    await this.#checking;
    await this.#freeze();
    try {
      const id = randomUUID();
      const data = pack(this.#ctx, this.#desk.all(), this.#dir("outgoing"), lockFor(token, id));
      this.#loan = { id, timer: this.#clock() };
      return { id, data, files: mediaFiles(this.#desk.all()) };
    } catch (e) {
      this.#ctx.moving = false;
      throw e;
    }
  }

  #clock = (): NodeJS.Timeout => setTimeout(() => this.#release(), LOAN).unref();

  #release(): void {
    if (!this.#loan) return;
    clearTimeout(this.#loan.timer);
    this.#loan = null;
    this.#ctx.moving = false;
    this.#drop("outgoing");
  }

  async read(id: string, name: string, at: number): Promise<Buffer<ArrayBuffer>> {
    let from: string | null;
    if (DATA.test(name)) {
      if (this.#loan?.id !== id) throw new UserError("Your server went on working, because it heard nothing from this computer. Please start again.", 409);
      clearTimeout(this.#loan.timer);
      this.#loan.timer = this.#clock();
      from = this.#dir("outgoing", name);
    } else {
      from = FILE.test(name) ? findFile(this.#desk.all(), name) : null;
    }
    if (!from || !fs.existsSync(from)) throw new UserError("This file is not on your server.", 404);
    const handle = await fs.promises.open(from, "r");
    try {
      const { size } = await handle.stat();
      const bytes = Buffer.alloc(Math.max(0, Math.min(PART, size - at)));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, at);
      return bytes.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  giveUp(id: string): void {
    if (this.#loan?.id === id) this.#release();
  }

  /** The last step of the way back. After it the server rests, whatever happens to the answer. */
  handOver(id: string, to: Device): void {
    const ctx = this.#ctx;
    const p = readPlace(ctx);
    if (p.at === "home" && p.id === id) return;
    if (this.#loan?.id !== id) throw new UserError("Your server went on working, because it heard nothing from this computer for a while.", 409);
    savePlace(ctx, { at: "home", id, name: to.name, since: ctx.now() });
    this.#release();
  }

  async finished(id: string): Promise<void> {
    const p = readPlace(this.#ctx);
    if (p.at !== "home" || p.id !== id) return;
    empty(this.#ctx, this.#desk.all(), { at: "here" });
    audit(this.#ctx, "computer", "move.emptied", { name: p.name });
    await this.#desk.reopen();
  }

  async clear(user: User, password: string): Promise<void> {
    await this.#auth.confirm(user, password);
    if (readPlace(this.#ctx).at !== "here" || this.#ctx.moving) throw new UserError("Something is being moved right now. Please wait a moment.", 409);
    await this.#checking;
    await this.#freeze();
    try {
      empty(this.#ctx, this.#desk.all(), { at: "here" });
      audit(this.#ctx, "user", "move.emptied");
      await this.#desk.reopen();
    } finally {
      this.#ctx.moving = false;
    }
  }
}

type Read = <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>;
const offset = (c: Context): number => {
  const at = Number(c.req.query("at"));
  if (!Number.isSafeInteger(at) || at < 0) throw new UserError("The request was not valid.");
  return at;
};

/** On the server, for the computer. Every request carries the key of a connected computer. */
export function deviceRoutes(app: Hono<any>, moves: Moves, devices: Devices, hub: Hub, desk: Businesses, read: Read): void {
  const token = (c: Context) => bearer(c.req.header("authorization"))!;
  const device = (c: Context) => devices.check(c.req.header("authorization"));
  const p = (c: Context, name: string) => c.req.param(name)!;
  const ok = { ok: true };
  app.get("/api/device/move", (c) => c.json(moves.look()));
  app.post("/api/device/move", async (c) => c.json(moves.prepare(await read(c, parcel))));
  app.post("/api/device/move/:id/commit", async (c) => (await moves.arrive(p(c, "id"), token(c), device(c)), c.json(ok)));
  app.post("/api/device/move/:id/settle", (c) => c.json(moves.settle(p(c, "id"))));
  app.put("/api/device/move/:id/:name", async (c) => c.json(moves.receive(p(c, "id"), p(c, "name"), offset(c), new Uint8Array(await c.req.arrayBuffer()))));
  app.get("/api/device/back", (c) => c.json(moves.offer()));
  app.post("/api/device/back", async (c) => c.json(await moves.lend(token(c))));
  app.delete("/api/device/back/:id", (c) => (moves.giveUp(p(c, "id")), c.json(ok)));
  app.post("/api/device/back/:id/commit", (c) => (moves.handOver(p(c, "id"), device(c)), c.json(ok)));
  app.post("/api/device/back/:id/finish", async (c) => (await moves.finished(p(c, "id")), c.json(ok)));
  app.get("/api/device/back/:id/:name", async (c) => c.body(await moves.read(p(c, "id"), p(c, "name"), offset(c)), 200, { "content-type": "application/octet-stream" }));
  app.get("/api/device/stops", (c) => c.json(everyStop(hub, desk.all())));
}

/** For the owner, on both sides. */
export function moveRoutes(app: Hono<any>, moves: Moves, hub: Hub, read: Read): void {
  const secret = z.object({ password: z.string().max(200) });
  const only = (mode: Hub["env"]["mode"]) => {
    if (hub.env.mode !== mode) throw new UserError(`This is done on your ${mode}.`, 409);
  };
  app.get("/api/move", async (c) => c.json(await moves.view(c.req.query("ask") === "1")));
  for (const kind of ["out", "back"] as const) {
    app.post(`/api/move/${kind}`, async (c) => {
      only("computer");
      await moves.begin(kind, c.get("user"), (await read(c, secret)).password);
      return c.json(await moves.view(false));
    });
  }
  app.post("/api/move/again", async (c) => {
    await moves.tick();
    return c.json(await moves.view(false));
  });
  app.post("/api/move/wake", async (c) => {
    await moves.wake(c.get("user"), (await read(c, secret)).password);
    return c.json(await moves.view(false));
  });
  app.post("/api/move/empty", async (c) => {
    only("server");
    await moves.clear(c.get("user"), (await read(c, secret)).password);
    return c.json(await moves.view(false));
  });
}

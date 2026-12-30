import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { APP_VERSION, SOURCE_URL } from "../shared/app.ts";
import { isNewer, type UpdateView, type UpdateWay, VERSION } from "../shared/update.ts";
import { audit, type Ctx, getSettings, type Hub, UserError } from "./context.ts";
import { one, run } from "./db.ts";
import { ABOUT, type About, NEXT, OLD, PENDING, writeLast } from "./swap.ts";

const DAY = 86_400_000;
const LARGEST = 300_000_000;
/** An update never starts this shortly before a planned post. */
const CLEAR = 10 * 60_000;
/** So long the helper on the server may need to answer. */
const PATIENCE = 2 * 60_000;
const LONGEST = 60 * 60_000;

const release = z.object({ tag_name: z.string(), body: z.string().nullish(), html_url: z.string(), published_at: z.string(), assets: z.array(z.object({ name: z.string(), size: z.number(), digest: z.string().nullish(), browser_download_url: z.string() })) });
const last = z.object({ ok: z.boolean(), from: z.string(), to: z.string(), at: z.number(), said: z.string() });
const told = z.object({ stage: z.string().optional(), at: z.number(), ok: z.boolean().optional(), from: z.string().optional(), to: z.string().optional(), said: z.string().optional() });

interface Asset { url: string; size: number; sum: string }
interface Saved { lookedAt: number | null; daily: boolean; next: (NonNullable<UpdateView["next"]> & { windows: Asset | null }) | null; askedAt: number | null }
const START: Saved = { lookedAt: null, daily: true, next: null, askedAt: null };

export interface Machine {
  /** The folder of the program. */
  root: string;
  way: UpdateWay;
  /** On a server: here the app leaves its question, and there it reads the answer. It cannot write there. */
  ask?: string; said?: string;
  /** Ends the program, so that start.cmd can replace it. */
  again: () => void;
}

/** What this copy of the app can do. */
export function machineOf(root: string, again: () => void, e: Record<string, string | undefined> = process.env, platform: string = process.platform): Machine {
  if (e.UPDATE_ASK && e.UPDATE_SAID) return { root, way: "server", ask: e.UPDATE_ASK, said: e.UPDATE_SAID, again };
  // Only start.cmd can start it again, and only the ready-made package brings everything it needs.
  if (platform === "win32" && e.STARTS_AGAIN === "1" && fs.existsSync(path.join(root, "node", "node.exe"))) return { root, way: "windows", again };
  return { root, way: "hand", again };
}

/** Looks for a new version on the page of the project, and brings it when the owner says so. */
export class Updates {
  #hub: Hub;
  #machine: Machine;
  #businesses: () => Ctx[];
  #timer: NodeJS.Timeout | undefined;
  #first: NodeJS.Timeout | undefined;
  #work: { stage: string; done: Promise<void> } | null = null;
  #problem: string | null = null;
  /** Tests only. */
  unpack = async (zip: string, to: string): Promise<void> => {
    await promisify(execFile)(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-x", "-f", zip, "-C", to, "--strip-components=1"], { windowsHide: true, timeout: 10 * 60_000 });
  };

  constructor(hub: Hub, machine: Machine, businesses: () => Ctx[]) {
    this.#hub = hub;
    this.#machine = machine;
    this.#businesses = businesses;
  }

  #saved(): Saved {
    const row = one<{ value: string }>(this.#hub.db, "SELECT value FROM settings WHERE key = 'update'");
    return { ...START, ...(row ? (JSON.parse(row.value) as Partial<Saved>) : {}) };
  }
  #save(change: Partial<Saved>): void {
    run(this.#hub.db, "INSERT INTO settings VALUES ('update', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...this.#saved(), ...change }));
  }

  /** To be called when the app is running and answers. */
  start(): void {
    const old = path.join(this.#machine.root, OLD);
    if (this.#machine.way === "windows") {
      try {
        const file = path.join(old, PENDING);
        if (fs.existsSync(file)) {
          const about = JSON.parse(fs.readFileSync(file, "utf8")) as About;
          // From here on the new version counts as good.
          fs.rmSync(file);
          writeLast(this.#hub.env.dataDir, { ok: true, from: about.from, to: about.to, said: "" });
        }
        for (const f of [old, path.join(this.#machine.root, NEXT), path.join(this.#machine.root, `${NEXT}.zip`)]) void fs.promises.rm(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => undefined);
      } catch (e) {
        console.error("After the update:", e);
      }
    }
    const look = () => {
      const s = this.#saved();
      if (s.daily && this.#hub.now() - (s.lookedAt ?? 0) >= DAY) void this.look().catch(() => undefined);
    };
    this.#timer = setInterval(look, 3_600_000).unref();
    this.#first = setTimeout(look, 60_000).unref();
  }
  stop(): void {
    clearInterval(this.#timer);
    // The app can be closed before its first look.
    clearTimeout(this.#first);
  }
  idle = (): Promise<unknown> => Promise.resolve(this.#work?.done);

  /** Only the public page of the project is read. Nothing about the owner goes there. */
  async look(): Promise<void> {
    const at = SOURCE_URL.replace("https://github.com/", "https://api.github.com/repos/");
    const now = this.#hub.now();
    let r: Response;
    try {
      r = await this.#hub.fetch(`${at}/releases/latest`, { headers: { "user-agent": "MarketingDesk", accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
    } catch {
      this.#save({ lookedAt: now });
      throw new UserError("GitHub cannot be reached right now. Are you online? Try again later.", 502);
    }
    this.#save({ lookedAt: now });
    if (r.status === 404) return this.#save({ next: null });
    if (!r.ok) throw new UserError(`GitHub did not answer (${r.status}). Try again in an hour.`, 502);
    const found = release.safeParse(await r.json().catch(() => null));
    const version = found.data?.tag_name.replace(/^v/, "") ?? "";
    if (!found.success || !VERSION.test(version)) throw new UserError("GitHub gave an answer that the app does not understand.", 502);
    const { data } = found, file = data.assets.find((a) => a.name === `marketing-desk-${version}-windows-x64.zip`);
    // Without its fingerprint nobody can say whether the right file has arrived.
    const sum = /^sha256:([0-9a-f]{64})$/.exec(file?.digest ?? "")?.[1];
    const windows = file && sum && file.size <= LARGEST && file.browser_download_url.startsWith(`${SOURCE_URL}/releases/download/v${version}/`) ? { url: file.browser_download_url, size: file.size, sum } : null;
    this.#save({ next: isNewer(version, APP_VERSION) ? { version, notes: (data.body ?? "").slice(0, 20_000), url: `${SOURCE_URL}/releases/tag/v${version}`, at: Date.parse(data.published_at) || now, windows } : null });
  }

  setDaily = (daily: boolean): void => this.#save({ daily });

  #read<T>(file: string, shape: z.ZodType<T>): T | null {
    try {
      return shape.parse(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {
      return null;
    }
  }

  view(): UpdateView {
    const s = this.#saved(), m = this.#machine, now = this.#hub.now();
    let stage = this.#work?.stage ?? null, problem = this.#work ? null : this.#problem;
    let ended = this.#read(path.join(this.#hub.env.dataDir, "last-update.json"), last);
    let ready = m.way === "windows";
    if (m.way === "server") {
      ready = fs.existsSync(path.join(m.said!, "ready"));
      const said = this.#read(path.join(m.said!, "status.json"), told);
      const at = (said?.at ?? 0) * 1000;
      ended = said?.ok !== undefined ? { ok: said.ok, from: said.from ?? "", to: said.to ?? "", at, said: said.said ?? "" } : null;
      // A question from long ago, or from before a move to this server, needs no answer any more.
      if (s.askedAt !== null && now - s.askedAt < DAY) {
        const answered = said !== null && at >= s.askedAt - 2_000;
        if (!answered) {
          if (now - s.askedAt < PATIENCE) stage = "Asking the server to begin";
          else problem = "The helper on your server does not answer. Update it by hand once, as shown below.";
        } else if (said.ok === undefined) {
          if (now - at < LONGEST) stage = said.stage ?? "Working";
          else problem = "The update takes far too long. Look at your server, or update it by hand once, as shown below.";
        }
      }
    }
    const next = s.next && isNewer(s.next.version, APP_VERSION) ? { version: s.next.version, notes: s.next.notes, url: s.next.url, at: s.next.at } : null;
    return { version: APP_VERSION, way: m.way, ready, next, lookedAt: s.lookedAt, daily: s.daily, stage, problem, last: ended };
  }

  /** Nothing may be on its way out, and nothing may be due in a moment. */
  #clear(): void {
    if (this.#hub.moving) throw new UserError("Everything is being moved right now. Update afterwards.", 409);
    const now = this.#hub.now();
    for (const ctx of this.#businesses()) {
      if (ctx.closed) continue;
      if (one(ctx.db, "SELECT 1 FROM post_targets WHERE status = 'sending' LIMIT 1")) throw new UserError("A post is going out right now. Try again in a minute.", 409);
      if (!getSettings(ctx).paused && one(ctx.db, "SELECT 1 FROM posts WHERE status = 'approved' AND scheduled_at BETWEEN ? AND ? LIMIT 1", now - 60_000, now + CLEAR)) throw new UserError("A post is planned for the next 10 minutes. Update after it has gone out.", 409);
    }
  }

  /** The owner has pressed the button. */
  async begin(): Promise<void> {
    const v = this.view(), m = this.#machine;
    if (v.stage) throw new UserError("The update is running already.", 409);
    if (!v.ready) throw new UserError("This copy of the app cannot update itself. Update it by hand, as shown below.", 409);
    this.#clear();
    await this.look();
    const { next } = this.#saved();
    if (!next) throw new UserError("You have the newest version already.", 409);
    this.#problem = null;
    if (m.way === "server") {
      // The question says nothing but "please". Which version, and from where, the helper finds out by itself.
      try {
        fs.writeFileSync(path.join(m.ask!, "request"), "");
      } catch {
        throw new UserError("The app cannot reach the helper on your server. Update it by hand once, as shown below.", 502);
      }
      this.#save({ askedAt: this.#hub.now() });
      audit(this.#hub, "user", "app.update", { to: next.version });
      return;
    }
    if (!next.windows) throw new UserError("The package of this version is not complete yet. Try again in an hour.", 409);
    const work = { stage: "Getting the new version", done: Promise.resolve() };
    this.#work = work;
    audit(this.#hub, "user", "app.update", { to: next.version });
    work.done = this.#bring(work, next.version, next.windows)
      .then(() => {
        // A post may have become due while the file was coming.
        this.#clear();
        work.stage = "Starting the new version";
        // The screen still has to hear it.
        setTimeout(m.again, 1_500);
      })
      .catch((e: unknown) => {
        if (!(e instanceof UserError)) console.error("Updating:", e);
        this.#problem = e instanceof UserError ? e.message : "The new version could not be prepared. Is there enough space on the disk, and may the app write into its own folder? Nothing was changed.";
        this.#work = null;
      });
  }

  async #bring(work: { stage: string }, version: string, file: Asset): Promise<void> {
    const { root } = this.#machine, next = path.join(root, NEXT), zip = `${next}.zip`;
    try {
      await fs.promises.rm(next, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      const r = await this.#hub.fetch(file.url, { headers: { "user-agent": "MarketingDesk" }, signal: AbortSignal.timeout(30 * 60_000) }).catch(() => null);
      if (!r?.ok || !r.body) throw new UserError("GitHub did not hand out the new version. Try again in an hour.");
      const hash = createHash("sha256"), out = await fs.promises.open(zip, "w");
      let size = 0;
      try {
        for await (const chunk of r.body) {
          size += chunk.length;
          if (size > file.size) break;
          hash.update(chunk);
          await out.write(chunk);
          work.stage = `Downloading ${Math.round(size / 1e6)} of ${Math.round(file.size / 1e6)} MB`;
        }
      } finally {
        await out.close();
      }
      if (size !== file.size || hash.digest("hex") !== file.sum) throw new UserError("The new version did not arrive in one piece, so it was not taken. Try again.");
      work.stage = "Unpacking";
      fs.mkdirSync(next);
      await this.unpack(zip, next);
      const has = (f: string) => fs.existsSync(path.join(next, f));
      if (!["node/node.exe", "start.cmd", "src/server/main.ts", "src/server/swap.ts", "dist/index.html", "node_modules"].every(has) || !fs.readFileSync(path.join(next, "src/shared/app.ts"), "utf8").includes(`APP_VERSION = "${version}"`)) throw new UserError("The new version looks different from what the app expects, so it was not taken.");
      fs.writeFileSync(path.join(next, ABOUT), JSON.stringify({ from: APP_VERSION, to: version, dataDir: this.#hub.env.dataDir } satisfies About));
    } catch (e) {
      await fs.promises.rm(next, { recursive: true, force: true }).catch(() => undefined);
      throw e;
    } finally {
      await fs.promises.rm(zip, { force: true }).catch(() => undefined);
    }
  }
}

export function updateRoutes(app: Hono<any>, updates: Updates, read: <T extends z.ZodType>(c: Context, shape: T) => Promise<z.infer<T>>): void {
  app.get("/api/update", (c) => c.json(updates.view()));
  app.post("/api/update/look", async (c) => {
    await updates.look();
    return c.json(updates.view());
  });
  app.put("/api/update", async (c) => {
    updates.setDaily((await read(c, z.object({ daily: z.boolean() }))).daily);
    return c.json(updates.view());
  });
  app.post("/api/update", async (c) => {
    await updates.begin();
    return c.json(updates.view());
  });
}

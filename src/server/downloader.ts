import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { HELPER, type HelperView } from "../shared/fetched.ts";
import { type Hub, UserError } from "./context.ts";

const LATEST = "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest";
const PLACE = "https://github.com/yt-dlp/yt-dlp/releases/download/";
/** It has about 40 MB. */
const LARGEST = 120_000_000;
/** The networks change often, and a new version follows. After a failure the app looks for one, but not every time. */
const LOOK_AGAIN = 12 * 3_600_000;
const AT_ONCE = 2;
const MOST_OUT = 20_000_000;
const MOST_ERR = 100_000;

const release = z.object({ tag_name: z.string().regex(/^[\w.-]{1,40}$/), assets: z.array(z.object({ name: z.string(), size: z.number(), digest: z.string().nullish(), browser_download_url: z.string() })) });

/** The file for this computer. null: there is none. */
export function assetFor(platform: string, arch: string, musl: boolean): string | null {
  if (platform === "win32") return ({ x64: "yt-dlp.exe", arm64: "yt-dlp_arm64.exe", ia32: "yt-dlp_x86.exe" } as Record<string, string>)[arch] ?? null;
  if (platform === "darwin") return "yt-dlp_macos";
  if (platform === "linux") return ({ x64: musl ? "yt-dlp_musllinux" : "yt-dlp_linux", arm64: musl ? "yt-dlp_musllinux_aarch64" : "yt-dlp_linux_aarch64" } as Record<string, string>)[arch] ?? null;
  return null;
}
const isMusl = (): boolean => process.platform === "linux" && !(process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header?.glibcVersionRuntime;

/** These keep it from reading settings, extensions or the logins of the browsers on this computer, and from opening pages outside the networks that it knows. */
const ALWAYS = ["--ignore-config", "--no-plugin-dirs", "--no-cookies", "--no-cookies-from-browser", "--no-cache-dir", "--no-remote-components", "--no-js-runtimes", "--js-runtimes", `node:${process.execPath}`, "--ies", "default,-generic", "--no-warnings", "--no-progress", "--socket-timeout", "20", "--retries", "3"];
/** Nothing secret of the app goes along. */
const PASSED = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "LANG", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"];

interface Kept { version: string; file: string; lookedAt: number }
export interface Ran { code: number; out: string; err: string }

/** The program yt-dlp: gets it, keeps it new and runs it. All businesses share it, because it holds nothing of them. */
export class Downloader {
  #hub: Hub;
  #getting: { stop: AbortController; done: Promise<void>; stage: string } | null = null;
  #problem: string | null = null;
  #running = 0;
  #waiting: (() => void)[] = [];

  constructor(hub: Hub) {
    this.#hub = hub;
  }

  #dir = (...parts: string[]): string => path.join(this.#hub.env.dataDir, "downloader", ...parts);
  #kept(): Kept | null {
    try {
      const kept = JSON.parse(fs.readFileSync(this.#dir("about.json"), "utf8")) as Kept;
      return /^yt-dlp[\w.-]*$/.test(kept.file) && fs.existsSync(this.#dir(kept.file)) ? kept : null;
    } catch {
      return null;
    }
  }
  #command = (): string[] | null => {
    const kept = this.#kept();
    return this.#hub.helper ?? (kept && [this.#dir(kept.file)]);
  };

  view(): HelperView {
    return { here: this.#command() !== null, version: this.#kept()?.version ?? null, working: this.#getting?.stage ?? null, problem: this.#getting ? null : this.#problem, possible: assetFor(process.platform, process.arch, isMusl()) !== null };
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#getting?.done);
  async stop(): Promise<void> {
    this.#getting?.stop.abort();
    await this.idle();
  }

  /** The owner has said yes. The screen does not wait for it. */
  install(): void {
    if (this.#getting) return;
    this.#problem = null;
    void this.#get().catch((e: unknown) => {
      if (!(e instanceof UserError)) console.error("Getting the downloader:", e);
      this.#problem = e instanceof UserError ? e.message : `The app could not get it from ${HELPER.from}. Is this computer online? Try again in a few minutes.`;
    });
  }

  /** true: there is a newer one now. Two at the same time wait for the same one. */
  #get(): Promise<boolean> {
    const before = this.#kept()?.version;
    if (!this.#getting) {
      const work = { stop: new AbortController(), stage: "Looking for the newest version", done: Promise.resolve() };
      this.#getting = work;
      const got = this.#fetch(work).finally(() => (this.#getting = null));
      work.done = got.catch(() => undefined);
      return got.then(() => this.#kept()?.version !== before);
    }
    return this.#getting.done.then(() => this.#kept()?.version !== before);
  }

  async #fetch(work: { stop: AbortController; stage: string }): Promise<void> {
    const name = assetFor(process.platform, process.arch, isMusl());
    if (!name) throw new UserError(`There is no ${HELPER.name} for this kind of computer.`);
    const { signal } = work.stop, headers = { "user-agent": "MarketingDesk" };
    const said = await this.#hub.fetch(LATEST, { headers: { ...headers, accept: "application/vnd.github+json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    if (!said.ok) throw new UserError(`GitHub did not answer (${said.status}). Try again in an hour.`);
    const latest = release.parse(await said.json());
    const kept = this.#kept(), save = (k: Kept) => fs.writeFileSync(this.#dir("about.json"), JSON.stringify(k));
    if (kept?.version === latest.tag_name) return save({ ...kept, lookedAt: this.#hub.now() });
    const asset = latest.assets.find((a) => a.name === name), sum = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? "")?.[1];
    // Without its fingerprint nobody can say whether the right file has arrived.
    if (!asset || !sum || !asset.browser_download_url.startsWith(PLACE) || asset.size > LARGEST) throw new UserError(`The newest version of ${HELPER.name} looks different from what the app expects, so it was not taken.`);

    fs.mkdirSync(this.#dir(), { recursive: true });
    const half = this.#dir(`${randomUUID()}.part`), file = `yt-dlp-${latest.tag_name}${process.platform === "win32" ? ".exe" : ""}`;
    try {
      const r = await this.#hub.fetch(asset.browser_download_url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(600_000)]) });
      if (!r.ok || !r.body) throw new UserError(`GitHub did not hand out the file (${r.status}). Try again in an hour.`);
      const hash = createHash("sha256"), out = await fs.promises.open(half, "w");
      let size = 0;
      try {
        for await (const chunk of r.body) {
          size += chunk.length;
          if (size > LARGEST) throw new UserError("The file is larger than it should be, so it was not taken.");
          hash.update(chunk);
          await out.write(chunk);
          work.stage = `Downloading ${Math.round(size / 1e6)} of ${Math.round(asset.size / 1e6)} MB`;
        }
      } finally {
        await out.close();
      }
      if (hash.digest("hex") !== sum) throw new UserError("The file did not arrive in one piece, so it was not taken. Try again.");
      fs.chmodSync(half, 0o755);
      fs.renameSync(half, this.#dir(file));
      save({ version: latest.tag_name, file, lookedAt: this.#hub.now() });
    } finally {
      fs.rmSync(half, { force: true });
    }
    // An older one may still be at work. Then it goes the next time.
    for (const old of fs.readdirSync(this.#dir())) if (/^yt-dlp-/.test(old) && old !== file) try { fs.rmSync(this.#dir(old), { force: true }); } catch { /* It is in use. */ }
  }

  /** Whether a newer version came. Asked after a failure. */
  async renew(): Promise<boolean> {
    const kept = this.#kept();
    if (this.#hub.helper || !kept || this.#hub.now() - kept.lookedAt < LOOK_AGAIN) return false;
    return this.#get().catch(() => false);
  }

  /** Runs it with these words. The address comes last, behind "--", so that it can never be taken for an option. */
  async run(options: string[], target: string, o: { signal: AbortSignal; timeout: number }): Promise<Ran> {
    const command = this.#command();
    if (!command) throw new UserError(`The app needs the free program ${HELPER.name} for this. Press “Get ${HELPER.name}” first.`, 409);
    while (this.#running >= AT_ONCE) await new Promise<void>((go) => this.#waiting.push(go));
    this.#running++;
    try {
      o.signal.throwIfAborted();
      return await this.#spawn([...command, ...ALWAYS, ...options, "--", target], o);
    } finally {
      this.#running--;
      this.#waiting.shift()?.();
    }
  }

  #spawn([file, ...args]: string[], { signal, timeout }: { signal: AbortSignal; timeout: number }): Promise<Ran> {
    // It unpacks itself there. When it is stopped, it leaves that behind, so it gets a place that is emptied.
    const scratch = this.#dir(`run-${randomUUID()}`);
    fs.mkdirSync(scratch, { recursive: true });
    const env = Object.fromEntries(PASSED.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));
    return new Promise<Ran>((resolve, reject) => {
      const windows = process.platform === "win32";
      const child = spawn(file!, args, { cwd: scratch, env: { ...env, TEMP: scratch, TMP: scratch, TMPDIR: scratch, PYTHONUTF8: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !windows });
      const out: Buffer[] = [];
      let size = 0, err = "", late = false;
      // It works in a second process, which would go on alone.
      const end = () => {
        if (child.pid === undefined || child.exitCode !== null) return;
        if (windows) spawn(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
        else try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      };
      const timer = setTimeout(() => { late = true; end(); }, timeout);
      signal.addEventListener("abort", end, { once: true });
      child.stdout.on("data", (c: Buffer) => { size += c.length; if (size <= MOST_OUT) out.push(c); else end(); });
      child.stderr.on("data", (c: Buffer) => { err = (err + c.toString("utf8")).slice(-MOST_ERR); });
      const done = () => { clearTimeout(timer); signal.removeEventListener("abort", end); };
      child.on("error", (e) => { done(); reject(new UserError(`The app could not start ${HELPER.name}. A virus scanner may hold it back.`, 502)); console.error("Starting the downloader:", e.message); });
      child.on("close", (code) => {
        done();
        if (signal.aborted) return reject(signal.reason as Error);
        if (late) return reject(new UserError("This took too long, so the app stopped it. Try again later.", 502));
        resolve({ code: code ?? 1, out: Buffer.concat(out).toString("utf8"), err });
      });
    }).finally(() => fs.promises.rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => undefined));
  }
}

const all = new WeakMap<Hub, Downloader>();
/** The one of this app. */
export function downloaderOf(hub: Hub): Downloader {
  const d = all.get(hub) ?? new Downloader(hub);
  all.set(hub, d);
  return d;
}

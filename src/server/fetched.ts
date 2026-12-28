import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { spotFrom } from "../shared/competitors.ts";
import { MAX_CLIP } from "../shared/film.ts";
import { LONGEST_FIND } from "../shared/finds.ts";
import { type FoundChannel, type FoundVideo, HELPER, isProfile, keywordsIn, type KeywordView, linksIn, type LinkInfo, type LinkView, MOST_KEYWORD, MOST_KEYWORDS, networkOf } from "../shared/fetched.ts";
import { getBrain } from "./brain.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { one, run } from "./db.ts";
import type { Downloader, Ran } from "./downloader.ts";
import { sendFile } from "./send-file.ts";

/** The browser takes a video at once. What nobody takes goes away again. */
const KEEP = 20 * 60_000;
const MOST_LINKS = 12;
const PER_WORD = 25;
const MOST_VIDEOS = 80;
const MOST_CHANNELS = 30;
const KEEP_AWAY = 500;
const CLOSED = "The app was closed before the search was ready.";

/** One file with picture and sound if it is sharp enough to read, else the two apart. Nothing has to be joined, so no other program is needed. */
const FORMAT = "b[protocol^=http][height>=?480]/(bv[protocol^=http],ba[protocol^=http])/b[protocol^=http]/b";
const FIELDS = ["filepath", "ext", "vcodec", "acodec", "title", "description", "uploader", "uploader_id", "uploader_url", "channel", "channel_url", "timestamp", "upload_date", "duration", "webpage_url", "view_count", "like_count", "comment_count"];

const some = <T extends z.ZodType>(t: T) => t.nullish().catch(null);
const text = some(z.string()), number = some(z.number());
const got = z.object({
  filepath: z.string(), ext: text, vcodec: text, acodec: text, title: text, description: text, uploader: text, uploader_id: text, uploader_url: text, channel: text, channel_url: text,
  timestamp: number, upload_date: text, duration: number, webpage_url: text, view_count: number, like_count: number, comment_count: number,
});
const listed = z.object({ entries: z.array(z.object({ url: text, id: text, title: text, channel: text, uploader: text, channel_url: text, uploader_url: text, duration: number, view_count: number, timestamp: number, live_status: text }).nullable().catch(null)).catch([]) });

const web = (address: string | null | undefined): string | null => (address && URL.canParse(address) && /^https?:$/.test(new URL(address).protocol) ? address : null);
const count = (n: number | null | undefined): number | null => (typeof n === "number" && n >= 0 ? Math.round(n) : null);
const line = (s: string | null | undefined, most: number): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, most);

/** In plain words, why there is no video. again: a newer version of the downloader could do it. */
export function whyNot(err: string, network: string): { say: string; again: boolean } {
  const own = "Record your screen while it plays, and add the recording.";
  if (/unsupported url|is not a valid url|no suitable extractor/i.test(err)) return { say: "The app does not know this address. Copy the link of one single video, for example with Share, Copy link.", again: false };
  if (/drm/i.test(err)) return { say: `This video is locked, so the app does not get it. ${own}`, again: false };
  if (/geo.?restrict|your country|your location|not available in your/i.test(err)) return { say: "This video is not shown in your country.", again: false };
  if (/private video|is private|private account|account is private/i.test(err)) return { say: "This video is private, so only people whom its owner has let in can see it.", again: false };
  if (/\b429\b|too many requests|rate.?limit|confirm you.?re not a bot|captcha/i.test(err)) return { say: `${network} does not hand out videos to this computer right now. Try again in some hours. Or do it by hand: ${own.charAt(0).toLowerCase()}${own.slice(1)}`, again: true };
  if (/log.?in|sign.?in|cookies|authenticat|registered users|age.?restrict|confirm your age/i.test(err)) return { say: `${network} shows this video only to people who are signed in, so the app cannot get it. ${own}`, again: true };
  if (/video unavailable|has been removed|no longer available|does not exist|not found|\b404\b|\b410\b|deleted/i.test(err)) return { say: "This video is no longer there, or the link is not complete.", again: false };
  if (/no video (formats|could be found|in this)|there(.?s| is) no video|no media found/i.test(err)) return { say: "There is no video at this address.", again: true };
  if (/getaddrinfo|timed out|connection (refused|reset|aborted)|temporary failure in name|network is unreachable|certificate verify/i.test(err)) return { say: `The app could not reach ${network}. Is this computer online?`, again: false };
  return { say: `${network} did not hand out this video. That happens when it has changed its pages. Try again in a few days, or do it by hand: ${own.charAt(0).toLowerCase()}${own.slice(1)}`, again: true };
}

interface Job { view: LinkView; dir: string; files: { path: string; type: string }[]; stop: AbortController; done: Promise<void>; timer: NodeJS.Timeout | null }
interface Kept { words: string; where: string; at: number; videos: FoundVideo[]; /** Channels that the owner does not want to see. */ away: string[]; problem: string | null }

const TYPES: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", m4a: "audio/mp4", mp3: "audio/mpeg", opus: "audio/ogg", ogg: "audio/ogg" };

/** Gets public videos from their address, and looks for videos and channels by keywords. It never signs in anywhere. */
export class Links {
  #ctx: Ctx;
  #helper: Downloader;
  #jobs = new Map<string, Job>();
  #work: { stop: AbortController; stage: string; done: Promise<void> } | null = null;
  #closing = false;

  constructor(ctx: Ctx, helper: Downloader) {
    this.#ctx = ctx;
    this.#helper = helper;
  }

  #root = (): string => path.join(this.#ctx.env.dataDir, "fetched");
  start(): void {
    fs.rmSync(this.#root(), { recursive: true, force: true });
  }
  async stop(): Promise<void> {
    this.#closing = true;
    this.#work?.stop.abort();
    for (const id of [...this.#jobs.keys()]) this.remove(id);
    await this.#own();
  }
  #own = (): Promise<unknown> => Promise.all([this.#work?.done, ...[...this.#jobs.values()].map((j) => j.done)]);
  idle = (): Promise<unknown> => Promise.all([this.#own(), this.#helper.idle()]);

  // One video

  #job(id: string): Job {
    const job = this.#jobs.get(id);
    if (!job) throw new UserError("This video is no longer here. Get it again.", 404);
    return job;
  }
  one = (id: string): LinkView => this.#job(id).view;
  file(id: string, n: number): { path: string; type: string } {
    const file = this.#job(id).files[n];
    if (!file) throw new UserError("This file is no longer here.", 404);
    return file;
  }
  remove(id: string): void {
    const job = this.#jobs.get(id);
    if (!job) return;
    this.#jobs.delete(id);
    if (job.timer) clearTimeout(job.timer);
    job.stop.abort();
    const sweep = () => fs.promises.rm(job.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
    job.done = job.done.then(sweep);
  }

  /** The screen asks how far it is. */
  get(address: string): LinkView {
    const [url, more] = linksIn(address);
    if (!url || more) throw new UserError("Paste the link of one video, for example https://www.tiktok.com/@their-shop/video/123.");
    const asked = new URL(url);
    if (asked.username || asked.password || !asked.hostname.includes(".")) throw new UserError("Paste the link as the network shows it.");
    if (isProfile(url)) throw new UserError("This is the address of a profile or a list, not of one video. Open the video there, and copy its link.");
    if (!this.#helper.view().here) throw new UserError(`The app needs the free program ${HELPER.name} for this. Press “Get ${HELPER.name}” first.`, 409);
    if (this.#jobs.size >= MOST_LINKS) throw new UserError("The app is still busy with the last videos. Try again in a minute.", 409);
    const id = randomUUID(), job: Job = { view: { id, state: "working", problem: null, info: null, files: [], competitorId: null }, dir: path.join(this.#root(), id), files: [], stop: new AbortController(), done: Promise.resolve(), timer: null };
    this.#jobs.set(id, job);
    job.done = this.#fetch(job, url).catch((e: unknown) => {
      if (job.stop.signal.aborted) return;
      if (!(e instanceof UserError)) console.error("Getting a video:", e);
      job.view = { ...job.view, state: "failed", problem: e instanceof UserError ? e.message : "Something went wrong inside the app while it got this video." };
    }).finally(() => {
      if (!this.#jobs.has(id)) return;
      job.timer = setTimeout(() => this.remove(id), KEEP);
      job.timer.unref();
    });
    return job.view;
  }

  /** Runs the downloader. If it fails and there is a newer version, it gets a second try. */
  async #ask(options: string[], target: string, network: string, o: { signal: AbortSignal; timeout: number }, enough: (r: Ran) => boolean): Promise<Ran> {
    for (let second = false; ; second = true) {
      const r = await this.#helper.run(options, target, o);
      if (enough(r)) return r;
      const { say, again } = whyNot(r.err, network);
      if (second || !again || !(await this.#helper.renew())) throw new UserError(say, 502);
      o.signal.throwIfAborted();
    }
  }

  async #fetch(job: Job, url: string): Promise<void> {
    const { signal } = job.stop, network = networkOf(url);
    fs.mkdirSync(job.dir, { recursive: true });
    const r = await this.#ask([
      "--no-playlist", "--playlist-items", "1", "--match-filters", `!is_live & duration<=?${LONGEST_FIND}`, "--max-filesize", String(MAX_CLIP), "-S", "vcodec:h264,res:720,acodec:aac", "-f", FORMAT,
      "--fixup", "never", "--no-mtime", "--restrict-filenames", "-P", job.dir, "-o", "%(vcodec|x).4s-%(format_id|x).20s.%(ext)s", "--print", `after_move:%(.{${FIELDS.join(",")}})j`,
    ], url, network, { signal, timeout: 5 * 60_000 }, (x) => x.code === 0);
    signal.throwIfAborted();
    const parts = r.out.split("\n").filter((l) => l.startsWith("{")).flatMap((l) => { try { const p = got.safeParse(JSON.parse(l)); return p.success ? [p.data] : []; } catch { return []; } });
    // Only what lies in its own folder.
    const files = parts.flatMap((p) => {
      const file = path.join(job.dir, path.basename(p.filepath.replaceAll("\\", "/"))), size = fs.statSync(file, { throwIfNoEntry: false })?.size;
      const kind = p.vcodec && p.vcodec !== "none" ? "video" as const : !p.vcodec && !/^(m4a|mp3|opus|ogg|aac)$/.test(p.ext ?? "") ? "video" as const : "sound" as const;
      return size ? [{ path: file, size, kind, type: TYPES[p.ext ?? ""] ?? (kind === "video" ? "video/mp4" : "audio/mp4") }] : [];
    });
    const [first] = parts;
    if (!first || !files.length) throw new UserError("The app did not take this video. It is longer than ten minutes, larger than 300 MB, or still live.");
    if (!files.some((f) => f.kind === "video")) throw new UserError("There is only sound at this address, and no video.");
    if (files.some((f) => f.size > MAX_CLIP)) throw new UserError("This video is larger than 300 MB, so the app did not take it.");
    const info = infoOf(first, url);
    job.files = files;
    job.view = { ...job.view, state: "ready", info, files: files.map(({ kind, type, size }) => ({ kind, type, size })), competitorId: this.whose([info.byUrl, web(first.channel_url), web(first.uploader_url)]) };
  }

  /** The competitor whose channel stands at one of these addresses. */
  whose(addresses: (string | null)[]): number | null {
    for (const address of addresses) {
      const spot = address && spotFrom(address);
      const row = spot && one<{ competitor_id: number }>(this.#ctx.db, "SELECT competitor_id FROM competitor_places WHERE kind = ? AND handle = ? COLLATE NOCASE", spot.kind, spot.handle);
      if (row) return row.competitor_id;
    }
    return null;
  }

  // Keywords

  #kept(): Kept {
    const row = one<{ value: string }>(this.#ctx.db, "SELECT value FROM settings WHERE key = 'keywords'");
    return { words: "", where: "", at: 0, videos: [], away: [], problem: null, ...(row ? (JSON.parse(row.value) as Partial<Kept>) : {}) };
  }
  #save(change: Partial<Kept>): void {
    run(this.#ctx.db, "INSERT INTO settings VALUES ('keywords', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...this.#kept(), ...change }));
  }

  view(): KeywordView {
    const k = this.#kept(), away = new Set(k.away), own = getBrain(this.#ctx).name.trim().toLowerCase();
    const videos = k.videos.filter((v) => !(v.byUrl && away.has(v.byUrl)) && !(own && v.by.toLowerCase() === own));
    const groups = [...Map.groupBy(videos.filter((v) => v.byUrl), (v) => v.byUrl!)].map(([url, list]): FoundChannel => {
      const best = list.toSorted((a, b) => (b.views ?? 0) - (a.views ?? 0))[0]!;
      return { url, name: best.by, videos: list.length, views: list.some((v) => v.views !== null) ? list.reduce((n, v) => n + (v.views ?? 0), 0) : null, words: [...new Set(list.flatMap((v) => v.words))], best: { url: best.url, title: best.title }, competitorId: this.whose([url]) };
    });
    // Who turns up for more of the keywords, and more often, is the closest.
    const channels = groups.sort((a, b) => b.words.length - a.words.length || b.videos - a.videos || (b.views ?? 0) - (a.views ?? 0)).slice(0, MOST_CHANNELS);
    return { helper: this.#helper.view(), working: this.#work?.stage ?? null, problem: this.#work ? null : k.problem, last: k.at ? { words: k.words, where: k.where, at: k.at, channels, videos } : null };
  }

  search(asked: string, place: string): void {
    const words = keywordsIn(asked), where = line(place, MOST_KEYWORD);
    if (!words.length) throw new UserError("Type at least one keyword, such as barber shop.");
    if (words.length > MOST_KEYWORDS) throw new UserError(`${MOST_KEYWORDS} keywords are the most in one search.`);
    if (words.some((w) => w.length > MOST_KEYWORD)) throw new UserError("One of the keywords is very long. Put a comma between them.");
    if (this.#work) throw new UserError("The app is still busy with the last search.", 409);
    if (!this.#helper.view().here) throw new UserError(`The app needs the free program ${HELPER.name} for this. Press “Get ${HELPER.name}” first.`, 409);
    const work = { stop: new AbortController(), stage: "", done: Promise.resolve() };
    this.#work = work;
    this.#save({ problem: CLOSED });
    work.done = this.#look(work, words, where)
      .then(() => this.#save({ problem: null }))
      .catch((e: unknown) => {
        if (work.stop.signal.aborted) return this.#save({ problem: this.#closing ? CLOSED : null });
        if (!(e instanceof UserError)) console.error("Searching by keywords:", e);
        this.#save({ problem: e instanceof UserError ? e.message : "Something went wrong inside the app." });
      })
      .finally(() => (this.#work = null));
  }
  cancel = (): void => this.#work?.stop.abort();

  async #look(work: { stop: AbortController; stage: string }, words: string[], where: string): Promise<void> {
    const { signal } = work.stop, found = new Map<string, FoundVideo>();
    for (const [i, word] of words.entries()) {
      work.stage = `Looking on YouTube for “${word}”${words.length > 1 ? ` (${i + 1} of ${words.length})` : ""}`;
      const r = await this.#ask(["--flat-playlist", "--dump-single-json", "--extractor-args", "youtubetab:approximate_date"], `ytsearch${PER_WORD}:${[word, where].filter(Boolean).join(" ")}`, "YouTube", { signal, timeout: 90_000 }, (x) => x.code === 0 && x.out.trimStart().startsWith("{"));
      signal.throwIfAborted();
      for (const e of listed.parse(JSON.parse(r.out)).entries) {
        const url = web(e?.url), title = line(e?.title, 200);
        if (!e || !url || !title || e.live_status === "is_live" || e.live_status === "is_upcoming") continue;
        const before = found.get(url);
        if (before) before.words.push(word);
        else found.set(url, { url, title, by: line(e.channel ?? e.uploader, 100), byUrl: web(e.channel_url) ?? web(e.uploader_url), at: e.timestamp ? e.timestamp * 1000 : null, seconds: count(e.duration), views: count(e.view_count), words: [word] });
      }
    }
    const videos = [...found.values()].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(0, MOST_VIDEOS);
    this.#save({ words: words.join(", "), where, at: this.#ctx.now(), videos });
    audit(this.#ctx, "user", "competitors.keywords", { found: videos.length });
  }

  /** They do not come back in the next search. */
  dismiss(url: string): void {
    this.#save({ away: [...new Set([url, ...this.#kept().away])].slice(0, KEEP_AWAY) });
  }

  install = (): void => this.#helper.install();
}

function infoOf(p: z.infer<typeof got>, asked: string): LinkInfo {
  const url = web(p.webpage_url) ?? asked, network = networkOf(url);
  // Instagram gives the name of the profile without its address.
  const byUrl = web(p.uploader_url) ?? (network === "Instagram" && p.channel && /^[\w.]{1,30}$/.test(p.channel) ? `https://www.instagram.com/${p.channel}/` : null) ?? web(p.channel_url);
  const at = p.timestamp ? p.timestamp * 1000 : /^\d{8}$/.test(p.upload_date ?? "") ? Date.parse(p.upload_date!.replace(/(....)(..)(..)/, "$1-$2-$3")) : null;
  // For a post without words, the downloader makes up a title, such as "TikTok video #7047".
  const by = line(p.channel ?? p.uploader, 100), own = line(p.title, 300), title = /^(?:\w+ )?video #\d+$|^video by /i.test(own) ? "" : own, about = line(p.description, 1_500);
  return {
    url, network, name: line(title || about, 100) || (by ? `Video by ${by}` : `Video on ${network}`), title: !about || about.startsWith(title.replace(/…$|\.\.\.$/, "")) ? about || title : title ? `${title}\n${about}` : about, by, byUrl, at: at && !Number.isNaN(at) ? at : null,
    seconds: count(p.duration), views: count(p.view_count), likes: count(p.like_count), comments: count(p.comment_count),
  };
}

export function linkRoutes(app: Hono<any>, links: Links, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  const view = (c: Context) => c.json(links.view()), id = (c: Context) => c.req.param("id")!;
  app.get("/api/competitors/keywords", view);
  app.post("/api/competitors/keywords", async (c) => {
    const { words, where } = await read(c, z.object({ words: z.string().max(600), where: z.string().max(MOST_KEYWORD).default("") }));
    links.search(words, where);
    return view(c);
  });
  app.post("/api/competitors/keywords/stop", (c) => {
    links.cancel();
    return view(c);
  });
  app.post("/api/competitors/keywords/dismiss", async (c) => {
    links.dismiss((await read(c, z.object({ url: z.string().min(1).max(500) }))).url);
    return view(c);
  });
  app.post("/api/competitors/helper", (c) => {
    links.install();
    return view(c);
  });
  app.post("/api/competitors/links", async (c) => c.json(links.get((await read(c, z.object({ url: z.string().max(2_000) }))).url)));
  app.get("/api/competitors/links/:id", (c) => c.json(links.one(id(c))));
  app.get("/api/competitors/links/:id/:n", (c) => {
    const { path: file, type } = links.file(id(c), Number(c.req.param("n")));
    return sendFile(c, file, type);
  });
  app.delete("/api/competitors/links/:id", (c) => {
    links.remove(id(c));
    return c.json({ ok: true });
  });
}

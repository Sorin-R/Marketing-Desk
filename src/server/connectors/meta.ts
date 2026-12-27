import { createHash } from "node:crypto";
import type { Http, HttpOptions } from "./http.ts";
import { filePart } from "./http.ts";
import { type Changed, type ConnectorCtx, type MediaFile, PublishError } from "./types.ts";

/** What Facebook and Instagram have in common. Both are reached through Meta's Graph API with the key of a Page. */
const VERSION = "v27.0";
export const GRAPH = `https://graph.facebook.com/${VERSION}`;
/** Threads has a door of its own, with other keys, but it speaks the same language. */
export const THREADS_HOST = "graph.threads.com";
export const THREADS = `https://${THREADS_HOST}/v1.0`;
export const GRAPH_VIDEO = `https://graph-video.facebook.com/${VERSION}`;

export interface MetaError {
  message?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
  is_transient?: boolean;
}

/** An answer from Meta that says no. `code` and `said` let the connect screen give a more exact hint. */
export class MetaProblem extends PublishError {
  override code: number;
  override said: string;
  constructor(kind: PublishError["kind"], message: string, code: number, said: string, retryAfter: number | null = null) {
    super(kind, message, retryAfter);
    this.code = code;
    this.said = said;
  }
}

/** Instagram explains itself in the second number. */
const INSTAGRAM: Record<number, ["retry" | "fatal", string]> = {
  2207001: ["retry", "Instagram has a problem on its side."],
  2207003: ["retry", "Instagram needed too long to fetch the picture."],
  2207004: ["fatal", "The picture is too large for Instagram. The limit is 8 MB."],
  2207005: ["fatal", "Instagram accepts only JPG pictures."],
  2207009: ["fatal", "The picture is too tall or too wide for Instagram. It must be between 4:5 and 1.91:1."],
  2207010: ["fatal", "The text is too long for Instagram. The limit is 2,200 characters."],
  2207020: ["retry", "Instagram dropped the prepared post, so it has to be prepared again."],
  2207026: ["fatal", "Instagram does not accept this video. Use an MP4 with H.264 video and AAC sound, between 3 seconds and 15 minutes long."],
  2207027: ["retry", "Instagram is still preparing the post."],
  2207032: ["retry", "Instagram could not prepare the post."],
  2207042: ["fatal", "Instagram allows only a limited number of posts from apps in 24 hours, and this account has reached it. Send it again tomorrow."],
  2207050: ["fatal", "Instagram does not let this account post right now: it is restricted, inactive or waiting for you to confirm something. Sign in to the Instagram app with this account and do what it asks. Then press Try again."],
  2207051: ["fatal", "Instagram blocked this post to protect its users from spam. Wait a day before you send it again."],
  2207052: ["retry", "Instagram could not fetch the picture."],
  2207053: ["retry", "Instagram could not receive the video."],
  2207082: ["retry", "Instagram could not receive the video."],
  2207073: ["fatal", "Instagram does not let apps delete this kind of post. Delete it yourself in the Instagram app."],
};
/** The same for reels on Facebook. */
const REELS: Record<number, string> = {
  1363040: "Facebook takes only upright videos (9:16) as a reel. Make the upright version of your video, or send it as a normal post.",
  1363127: "The video is too small for a reel. Facebook needs at least 540 × 960 pixels.",
  1363128: "A reel on Facebook must be between 3 and 90 seconds long. Shorten the video, or send it as a normal post.",
  1363129: "Facebook takes only videos with 24 to 60 pictures per second as a reel.",
};
const SLOW_DOWN = new Set([4, 17, 32, 341, 613, 80001, 80002]);

/** The waiting time that Meta gives, in minutes, hidden in a header. */
function waitingTime(headers: Headers): number | null {
  try {
    const usage = JSON.parse(headers.get("x-business-use-case-usage") ?? "{}") as Record<string, { estimated_time_to_regain_access?: number }[]>;
    const minutes = Math.max(0, ...Object.values(usage).flat().map((u) => u.estimated_time_to_regain_access ?? 0));
    return minutes ? minutes * 60_000 : null;
  } catch {
    return null;
  }
}

export function explainMeta(e: MetaError, options: { commit?: boolean; headers?: Headers; secrets?: string[]; threads?: boolean } = {}): MetaProblem {
  const code = e.code ?? 0;
  const said = (options.secrets ?? []).reduce((t, s) => (s ? t.replaceAll(s, "[hidden]") : t), e.error_user_msg || e.message || "").replace(/EAA\w{20,}/g, "[hidden]").replace(/\s*Refer to https?:.*$/is, "").slice(0, 300);
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => new MetaProblem(kind, message, code, said, after);
  const known = options.threads ? undefined : INSTAGRAM[e.error_subcode ?? 0];
  if (known) return make(known[0], known[1]);
  const reel = options.threads ? undefined : (REELS[code] ?? REELS[e.error_subcode ?? 0]);
  if (reel) return make("fatal", reel);
  if (said.includes("appsecret_proof")) return make("fatal", "Your Meta app asks for an extra signature. In the Meta app, open App settings, then Advanced, and switch off “Require app secret”.");
  if (code === 190 || code === 102) return Object.assign(make("fatal", options.threads
    ? "Threads no longer accepts the saved key. This happens after a password change, when the Meta app was removed from the profile, or when this app was not running for two months. Open Channels and connect again."
    : "Meta no longer accepts the saved key. This happens after a password change, or when the Meta app was removed from the account. Open Channels and connect again."), { login: true });
  if (SLOW_DOWN.has(code)) return make("retry", "Meta asks to slow down.", waitingTime(options.headers ?? new Headers()));
  if (code === 368) return make("fatal", `Meta has blocked posting for a while, because it thinks that something broke its rules. Look at your ${options.threads ? "profile on Threads" : "Page on Facebook"} to see why.`);
  if (code === 506) return make("fatal", "Facebook refuses the same post twice in a row. Change the text a little.");
  if (code === 3 || code === 10 || (code >= 200 && code <= 299)) return make("fatal", `The saved key has no permission for this. Open Channels, connect again and switch on all permissions from the guide.${said && ` Meta said: ${said.replace(/[^.!?]$/, "$&.")}`}`);
  // Meta sometimes posts and then still reports one of these.
  if (code === 1 || code === 2 || e.is_transient) return make(options.commit ? "unknown" : "retry", "Meta has a problem on its side.");
  return make("fatal", said ? `Meta refused this. It said: ${said}` : "Meta refused this without giving a reason.");
}

/** One request to Meta. The key travels in a header, because addresses end up in log files. */
export async function graph<T = Record<string, unknown>>(http: Http, token: string, path: string, options: HttpOptions = {}): Promise<T> {
  const address = path.startsWith("https://") ? path : `${GRAPH}/${path}`;
  const reply = await http(address, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers }, accept: [400, 401, 403, 404] });
  const body = reply.json<T & { error?: MetaError }>();
  if (body.error || reply.status >= 400) throw explainMeta(body.error ?? {}, { commit: options.commit && !options.repeatable, headers: reply.headers, secrets: [token], threads: address.startsWith(`https://${THREADS_HOST}/`) });
  return body;
}

const noPermission = (e: unknown): boolean => e instanceof MetaProblem && (e.code === 3 || e.code === 10 || (e.code >= 200 && e.code <= 299));

/**
 * For a deleted post Meta says "does not exist, cannot be loaded due to missing permission", and for a
 * missing permission too. If the key can still list the other posts, then the post is really gone.
 */
async function vanished(ctx: ConnectorCtx, e: unknown, others: string): Promise<boolean> {
  if (!(e instanceof MetaProblem) || !/does not exist/i.test(e.said)) return false;
  try {
    await graph(ctx.http, ctx.creds.token!, `${others}?fields=id&limit=1`);
    return true;
  } catch (again) {
    if (noPermission(again)) return false;
    throw again;
  }
}

/**
 * Changes or deletes a post. `needs` is the permission for it. Meta's "does not exist" can also mean that
 * the permission is missing, so the app looks whether the post is still there before it calls it gone.
 */
export async function change(ctx: ConnectorCtx, id: string, others: string, needs: string, options: HttpOptions): Promise<Changed> {
  let problem: unknown;
  try {
    const { success } = await graph<{ success?: boolean }>(ctx.http, ctx.creds.token!, id, options);
    if (success !== false) return "done";
    problem = new PublishError("fatal", "Meta refused this without giving a reason.");
  } catch (e) {
    problem = e;
  }
  return refusal(ctx, problem, id, others, needs);
}

/** Finds out why Meta did not touch `id`. Comes back only if it is gone. Everything else is thrown, in words for the owner. */
export async function refusal(ctx: ConnectorCtx, problem: unknown, id: string, others: string, needs: string): Promise<"gone"> {
  const unclear = problem instanceof MetaProblem && /does not exist/i.test(problem.said);
  if (unclear) {
    const still = await graph(ctx.http, ctx.creds.token!, `${id}?fields=id`).then(() => null, (e: unknown) => e);
    if (still instanceof PublishError && still.kind === "retry") throw still;
    if (still !== null && (await vanished(ctx, still, others))) return "gone";
  }
  throw unclear || noPermission(problem) ? lacksPermission(problem as MetaProblem, needs) : problem;
}

/** Meta's own words are kept for the app's log, because this message is only what they usually mean. */
const lacksPermission = (e: MetaProblem, needs: string) => Object.assign(new MetaProblem("fatal", `The saved key was made without the permission ${needs}. A key never changes later. Press Connect again: the guide shows how to make a key that has it.`, e.code, e.said), { needs });

/**
 * Reads a long list part by part. `all`: the app came to its end. `endless`: this list does not say whether
 * more follows, so the app goes on until nothing new comes.
 */
export async function readList<T extends { id: string }>(ctx: ConnectorCtx, path: string, needs: string, endless = false): Promise<{ list: T[]; all: boolean }> {
  const found = new Map<string, T>();
  let after: string | undefined;
  for (let part = 0; part < 10; part++) {
    interface Part { data?: T[]; paging?: { next?: string; cursors?: { after?: string } } }
    const { data = [], paging } = await graph<Part>(ctx.http, ctx.creds.token!, `${path}${after ? `&after=${encodeURIComponent(after)}` : ""}`).catch((e: unknown) => { throw noPermission(e) ? lacksPermission(e as MetaProblem, needs) : e; });
    const before = found.size;
    for (const item of data) found.set(item.id, item);
    after = paging?.cursors?.after;
    if (!after || found.size === before || (!paging!.next && !endless)) return { list: [...found.values()], all: true };
  }
  return { list: [...found.values()], all: false };
}

/** The comments under a post, or "gone" when the post was deleted there. */
export async function readComments<T extends { id: string }>(ctx: ConnectorCtx, post: string, more: string, others: string, needs: string, endless = false): Promise<{ list: T[]; all: boolean } | "gone"> {
  try {
    return await readList<T>(ctx, `${post}/${more}`, needs, endless);
  } catch (e) {
    if (await vanished(ctx, e, others)) return "gone";
    throw e;
  }
}

/** Asks for the counts of a post. A count that the key may not see is left out, and named in `denied`. `others` is the list that the post was in. */
export async function counts<T>(ctx: ConnectorCtx, id: string, others: string, fields: string[], optional: string[] = []): Promise<{ found: Partial<T>; denied: boolean } | "gone"> {
  const ask = (list: string[]) => graph<Partial<T>>(ctx.http, ctx.creds.token!, `${id}?fields=${list.join(",")}`);
  try {
    return { found: await ask([...fields, ...optional]), denied: false };
  } catch (e) {
    if (await vanished(ctx, e, others)) return "gone";
    if (!optional.length || !noPermission(e)) throw e;
    return { found: await ask(fields), denied: true };
  }
}

/** Some of Meta's numbers come in parts, for example one for each kind of reaction. */
export class Stats {
  #found: Record<string, unknown> = {};
  add(name: string, value: unknown): void {
    this.#found[name] = value;
  }
  get(name: string): number | undefined {
    const value = this.#found[name];
    return typeof value === "number" ? value : undefined;
  }
  /** Meta counts watching in thousandths of a second. */
  seconds(name: string): number | undefined {
    const ms = this.get(name);
    return ms === undefined ? undefined : Math.round(ms / 100) / 10;
  }
  parts(name: string): [string, number][] {
    const value = this.#found[name];
    return value && typeof value === "object" ? Object.entries(value).filter((p): p is [string, number] => typeof p[1] === "number" && p[1] > 0) : [];
  }
}

const REACTIONS: Record<string, string> = { like: "👍", love: "❤️", haha: "😆", wow: "😮", sorry: "😢", anger: "😡", care: "🤗" };
/** Pages say "love", reels say "REACTION_LOVE". */
export const reactionParts = (list: [string, number][]) =>
  Object.fromEntries(list.map(([name, count]) => { const kind = name.toLowerCase().replace(/^reaction_/, ""); return [`emoji:${REACTIONS[kind] ?? kind}`, count]; }));

const DAY = 24 * 3_600_000;
/** What Meta refuses for one kind of post, and since when. After a day the app asks again. */
const refused = new Map<string, number>();

/**
 * Meta's statistics need a permission of their own. Without it, likes and comments still work.
 * Meta retires some of the numbers now and then, and one of them is enough for it to turn the whole question
 * away. The app then looks for the one it has to leave out. `metrics` starts with one that surely exists.
 * `days`: each value in the answer is for one day, so they are added up.
 */
export async function insights(ctx: ConnectorCtx, kind: string, path: string, metrics: string[], more = "", days = false): Promise<Stats | "denied"> {
  const stats = new Stats();
  const ask = async (list: string[]) => {
    type Values = { value?: unknown }[];
    interface Item { name: string; values?: Values; total_value?: { value?: unknown }; link_total_values?: Values }
    const sum = (list: Values = []) => (list.length ? list.reduce((n, v) => n + (typeof v.value === "number" ? v.value : 0), 0) : undefined);
    const { data = [] } = await graph<{ data?: Item[] }>(ctx.http, ctx.creds.token!, `${path}?metric=${list.join(",")}${more}`);
    // With several days in one answer, the last one is the newest.
    for (const { name, values, total_value, link_total_values: links } of data) stats.add(name, total_value ? total_value.value : links ? sum(links) : days ? sum(values) : values?.at(-1)?.value);
  };
  /** null when Meta answered. Anything that is not about the question itself goes on to the caller. */
  const attempt = (list: string[]) => ask(list).then(() => null, (e: unknown) => {
    if (e instanceof MetaProblem && e.kind === "fatal" && !e.login) return e;
    throw e;
  });
  // The clock of a computer can also be set back, so a time that has not come yet does not count.
  const recently = (since: number | undefined) => since !== undefined && since <= ctx.now() && ctx.now() - since < DAY;
  const [first, ...rest] = metrics.filter((m) => !recently(refused.get(`${kind}/${m}`)));
  if (!first || !(await attempt([first, ...rest]))) return stats;
  // If even the first one alone is refused, then it is about this post or the permission, and not about a number.
  const problem = await attempt([first]);
  if (problem) return noPermission(problem) ? "denied" : stats;
  const search = async (list: string[]): Promise<void> => {
    if (!list.length || !(await attempt(list))) return;
    if (list.length === 1) return void refused.set(`${kind}/${list[0]}`, ctx.now());
    await search(list.slice(0, list.length >> 1));
    await search(list.slice(list.length >> 1));
  };
  await search(rest);
  return stats;
}

/** Posts and comments on Facebook have names of two numbers, such as 111_1000. */
export function numbers(value: string): string {
  for (const part of value.split("_")) number(part);
  return value;
}

/** These numbers become part of an address, so nothing else may get in. */
export function number(value: string | undefined): string {
  if (!value || !/^\d{1,30}$/.test(value)) throw new PublishError("fatal", "The number of the Page or account is not valid. Open Channels and connect again.");
  return value;
}

/** Facebook deletes a picture that nobody used after about 24 hours. */
const KEPT = 20 * 3_600_000;

/** Whether the Page has an address. Only then can a post show it as its place. */
export async function placeOf(ctx: ConnectorCtx): Promise<string | null> {
  const page = number(ctx.creds.page);
  const { location } = await graph<{ location?: { city?: string; street?: string; latitude?: number } }>(ctx.http, ctx.creds.token!, `${page}?fields=location`).catch(() => ({ location: undefined }));
  return location && (location.latitude !== undefined || location.city || location.street) ? page : null;
}
export const NO_PLACE = "The place is missing, because your Facebook Page has no address. Add it there, and it works the next time.";

/** Sends a whole video in one go. Reels, stories and Instagram take it that way. */
export async function sendVideo(ctx: ConnectorCtx, address: string, file: MediaFile): Promise<void> {
  const bytes = await file.read();
  await graph(ctx.http, ctx.creds.token!, address, {
    method: "POST", headers: { authorization: `OAuth ${ctx.creds.token}`, offset: "0", file_size: String(bytes.length), "content-type": "application/octet-stream" }, body: new Uint8Array(bytes), timeout: 300_000,
  });
}

/**
 * Puts a picture on the Page without showing it to anybody. A post can then use it, and Instagram can fetch it.
 * `use`: Facebook lets a picture be in one thing only, so a story needs its own copy.
 */
export async function uploadPhoto(ctx: ConnectorCtx, file: MediaFile, use = ""): Promise<string> {
  const bytes = await file.read();
  const key = createHash("sha256").update(bytes).update(file.alt).update(ctx.creds.page ?? "").update(use).digest("hex");
  const photos = (ctx.state.photos ??= {}) as Record<string, { id: string; at: number }>;
  const old = photos[key];
  if (old && ctx.now() - old.at < KEPT) return old.id;
  const form = new FormData();
  form.set("published", "false");
  if (file.alt) form.set("alt_text_custom", file.alt);
  form.set("source", await filePart({ mime: file.mime, read: async () => bytes }), file.name);
  const { id } = await graph<{ id: string }>(ctx.http, ctx.creds.token!, `${number(ctx.creds.page)}/photos`, { body: form, timeout: 180_000 });
  photos[key] = { id, at: ctx.now() };
  ctx.saveState();
  return id;
}

/** The same for a video, which stays there until `forgetVideos` takes it away. */
export async function videoAddress(ctx: ConnectorCtx, file: MediaFile): Promise<string> {
  const page = number(ctx.creds.page);
  const bytes = await file.read();
  const key = createHash("sha256").update(bytes).update(page).digest("hex");
  const videos = (ctx.state.videos ??= {}) as Record<string, string>;
  if (!videos[key]) {
    const form = new FormData();
    form.set("published", "false");
    form.set("source", await filePart({ mime: file.mime, read: async () => bytes }), file.name);
    videos[key] = number((await graph<{ id: string }>(ctx.http, ctx.creds.token!, `${GRAPH_VIDEO}/${page}/videos`, { body: form, timeout: 300_000 })).id);
    ctx.saveState();
  }
  for (let turn = 0, waited = 0; ; turn++) {
    const { source, status } = await graph<{ source?: string; status?: { video_status?: string } }>(ctx.http, ctx.creds.token!, `${videos[key]}?fields=source,status`);
    if (status?.video_status === "error") throw new PublishError("fatal", "Facebook could not read the video on its way. Use an MP4 with H.264 video and AAC sound.");
    if (source && status?.video_status !== "processing" && status?.video_status !== "uploading") return source;
    const pause = Math.min(3_000 * 2 ** turn, 20_000);
    if (waited + pause > 5 * 60_000) throw new PublishError("retry", "Facebook is still working on the video, which goes over your Page.");
    await ctx.sleep(pause);
    waited += pause;
  }
}
/** Deletes the hidden copies again. Says how many it could not delete. */
export async function forgetVideos(ctx: ConnectorCtx): Promise<number> {
  const videos = (ctx.state.videos ?? {}) as Record<string, string>;
  for (const [key, id] of Object.entries(videos)) if (await graph(ctx.http, ctx.creds.token!, number(id), { method: "DELETE" }).then(() => true, () => false)) delete videos[key];
  ctx.saveState();
  return Object.keys(videos).length;
}

/**
 * Instagram and Threads take no picture files, only web addresses. A computer at home has none, so the picture
 * goes to the Page first, where nobody sees it, and they fetch it from there.
 */
export async function pictureAddress(ctx: ConnectorCtx, file: MediaFile): Promise<string> {
  const { images = [] } = await graph<{ images?: { source: string; width: number }[] }>(ctx.http, ctx.creds.token!, `${number(await uploadPhoto(ctx, file))}?fields=images`);
  const largest = images.reduce<{ source: string; width: number } | null>((a, b) => (a && a.width >= b.width ? a : b), null);
  if (!largest) throw new PublishError("retry", "Facebook did not hand over the picture.");
  return largest.source;
}

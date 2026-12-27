import { FITS } from "../../shared/pictures.ts";
import { X_EDIT_MINUTES, X_SCOPES } from "../../shared/signin.ts";
import { chosen, names, words } from "./beside.ts";
import { filePart, type HttpOptions, type HttpReply } from "./http.ts";
import { challenge, heard, keyPlace, quote, signInPage } from "./oauth.ts";
import { type Changed, type Connector, type ConnectorCtx, keyOf, type MediaFile, type Outgoing, type Published, PublishError, type Reading } from "./types.ts";

const API = "https://api.x.com/2";
const REFUSALS = [400, 401, 402, 403, 404, 409, 413, 422, 429, 500, 502, 503, 504];
const PART = 4_000_000;
/** X keeps an uploaded file for a day. */
const MEDIA_KEPT = 20 * 3_600_000;
const keys = keyPlace({ name: "X", address: `${API}/oauth2/token`, basic: true });

/** An answer from X that says no. */
class XProblem extends PublishError {
  status: number;
  constructor(kind: PublishError["kind"], message: string, status: number, code: string, said: string, retryAfter: number | null = null) {
    super(kind, message, retryAfter);
    this.status = status;
    this.code = code;
    this.said = said;
  }
}
const refused = (e: unknown, ...status: number[]): e is XProblem => e instanceof XProblem && status.includes(e.status);
const isTwin = (e: unknown) => refused(e, 403) && /duplicate/i.test(e.said ?? "");

function explain(ctx: ConnectorCtx, reply: HttpReply, commit = false): XProblem {
  let body: { title?: string; detail?: string; type?: string; errors?: { message?: string }[] } = {};
  try {
    body = JSON.parse(reply.text) as typeof body;
  } catch {
    // An error page. The status says enough.
  }
  const { status } = reply;
  const code = body.type?.split("/").pop() ?? String(status);
  const said = heard(ctx, body.detail ?? body.errors?.[0]?.message ?? body.title);
  const tail = quote("X", said);
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => new XProblem(kind, message, status, code, said, after);
  // X takes a key that it does not know for one of another kind (seen on 24 December 2026).
  if (status === 401 || code === "unsupported-authentication") return Object.assign(make("fatal", "X no longer accepts the saved sign-in. Open Channels, press Connect again and sign in once more."), { login: true });
  if (status === 402 || /credits/.test(code)) return make("fatal", "Your credits at X are used up. Buy new ones on console.x.com, then try again.");
  if (status === 429) {
    const wait = Number(reply.headers.get("retry-after")) * 1000 || Number(reply.headers.get("x-rate-limit-reset")) * 1000 - ctx.now();
    return make("retry", "X asks to slow down.", wait > 0 ? wait : null);
  }
  // X may still be working on the first try, or its answer got lost.
  if (/idempotency-(conflict|response-unavailable)/.test(code) || status >= 500) return make(commit ? "unknown" : "retry", "X has a problem on its side.");
  return make("fatal", tail ? `X refused this.${tail}` : `X refused this without giving a reason (${status}).`);
}

async function ask(ctx: ConnectorCtx, path: string, o: HttpOptions = {}): Promise<HttpReply> {
  const reply = await ctx.http(`${API}/${path}`, { ...o, accept: REFUSALS, headers: { authorization: `Bearer ${ctx.creds.token}`, ...o.headers } });
  if (reply.status >= 400) throw explain(ctx, reply, o.commit);
  return reply;
}

interface Me { id: string; username: string; name?: string; subscription_type?: string; public_metrics?: { followers_count?: number; following_count?: number; tweet_count?: number } }
const me = async (ctx: ConnectorCtx) => (await ask(ctx, "users/me?user.fields=public_metrics,subscription_type,username")).json<{ data: Me }>().data;

interface Uploaded { id: string; processing_info?: { state?: string; check_after_secs?: number; error?: { message?: string } } }
const uploaded = (r: HttpReply) => r.json<{ data: Uploaded }>().data;

async function putFile(ctx: ConnectorCtx, file: MediaFile): Promise<string> {
  const video = file.mime.startsWith("video/");
  if (!video && file.mime !== "image/gif") {
    const form = new FormData();
    form.append("media_category", "tweet_image");
    form.append("media_type", file.mime);
    form.append("media", await filePart(file), file.name);
    return uploaded(await ask(ctx, "media/upload", { body: form, timeout: 180_000 })).id;
  }
  const bytes = await file.read();
  const { id } = uploaded(await ask(ctx, "media/upload/initialize", { json: { media_type: file.mime, total_bytes: bytes.length, media_category: video ? "tweet_video" : "tweet_gif" } }));
  for (let i = 0; i * PART < bytes.length; i++) {
    const form = new FormData();
    form.append("segment_index", String(i));
    form.append("media", new Blob([new Uint8Array(bytes.subarray(i * PART, (i + 1) * PART))], { type: file.mime }), file.name);
    await ask(ctx, `media/upload/${id}/append`, { body: form, timeout: 180_000 });
  }
  let { processing_info: now } = uploaded(await ask(ctx, `media/upload/${id}/finalize`, { method: "POST" }));
  for (let spent = 0; now && now.state !== "succeeded" && spent < 600; ) {
    if (now.state === "failed") throw new PublishError("fatal", `X could not read ${file.name}. Use an MP4 with H.264 video.${now.error?.message ? ` X said: ${now.error.message}` : ""}`);
    const wait = Math.min(Math.max(now.check_after_secs ?? 5, 1), 30);
    spent += wait;
    await ctx.sleep(wait * 1000);
    now = uploaded(await ask(ctx, `media/upload?command=STATUS&media_id=${id}`)).processing_info;
  }
  if (now && now.state !== "succeeded") throw new PublishError("retry", "X is still working on the video.");
  return id;
}

interface State { key?: string; media?: { ids: string[]; at: number }; tries?: number; unsure?: boolean }

async function files(ctx: ConnectorCtx, media: MediaFile[]): Promise<string[]> {
  const state = ctx.state as State;
  // The same files again, so that X recognises a repeat.
  if (state.media && ctx.now() - state.media.at < MEDIA_KEPT) return state.media.ids;
  const ids: string[] = [];
  for (const m of media) {
    const id = await putFile(ctx, m);
    // Without the description the post is still good.
    if (m.alt && m.mime.startsWith("image/")) await ask(ctx, "media/metadata", { json: { id, metadata: { alt_text: { text: m.alt.slice(0, 1_000) } } } }).catch((e: unknown) => { if ((e as PublishError).login) throw e; });
    ids.push(id);
  }
  if (ids.length) state.media = { ids, at: ctx.now() };
  return ids;
}

const address = (id: string) => `https://x.com/i/web/status/${id}`;

async function publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published> {
  const alone = post.media.find((m) => m.mime.startsWith("video/") || m.mime === "image/gif");
  if (alone && post.media.length > 1) throw new PublishError("fatal", "X shows a video or a GIF only on its own. Remove the other files.");
  const state = ctx.state as State;
  const key = keyOf(post);
  if (state.key !== key) {
    // The owner changed the post after an earlier try. X must get the new files, and must not take it for a repeat.
    if (state.key) state.tries = (state.tries ?? 0) + 1;
    state.key = key;
    delete state.media;
  }
  const o = chosen(post);
  const replies = words(o, "replies"), answers = names(o, "poll");
  const media_ids = await files(ctx, post.media);
  const wasUnsure = !!state.unsure;
  // Set before, because afterwards may never come.
  state.unsure = true;
  ctx.saveState();
  try {
    const { id } = (await ask(ctx, "tweets", {
      commit: true, headers: { "idempotency-key": `${ctx.idempotencyKey}-${state.tries ?? 0}` },
      json: { text: post.text.trim(), ...(media_ids.length && { media: { media_ids } }), ...(post.media.some((m) => m.ai) && { made_with_ai: true }),
        ...(replies && replies !== "everyone" && { reply_settings: replies }), ...(o.paid && { paid_partnership: true }),
        ...(answers.length && !media_ids.length && { poll: { options: answers, duration_minutes: Number(words(o, "pollHours") || 24) * 60 } }),
      },
    })).json<{ data: { id: string } }>().data;
    return { id, url: address(id) };
  } catch (e) {
    if (e instanceof PublishError && e.kind !== "unknown") {
      if (isTwin(e) && wasUnsure) throw new PublishError("unknown", "X says that a post with this text is online already.");
      // X repeats its answer to the same key for a day, also a no.
      Object.assign(state, { unsure: false, tries: (state.tries ?? 0) + 1 });
      ctx.saveState();
      if (isTwin(e)) throw new PublishError("fatal", "X does not take the same text twice. Change a few words.");
    }
    throw e;
  }
}

/** Your own posts are the cheapest to read, so the app asks for the part of your profile that holds just this one. */
async function reading(ctx: ConnectorCtx, id: string): Promise<Reading> {
  const n = BigInt(id);
  const { data = [] } = (await ask(ctx, `users/${ctx.creds.user}/tweets?since_id=${n - 1n}&until_id=${n + 1n}&max_results=5&tweet.fields=public_metrics`)).json<{ data?: { id: string; public_metrics?: Record<string, number> }[] }>();
  const m = data.find((t) => t.id === id)?.public_metrics;
  if (m) return { numbers: { views: m.impression_count, likes: m.like_count, comments: m.reply_count, reposts: m.retweet_count, quotes: m.quote_count, saves: m.bookmark_count } as Reading["numbers"] };
  // A missing post is asked for by its name once more, because the list holds only the newest ones.
  const found = await ask(ctx, `tweets/${id}`).then((r) => !!r.json<{ data?: unknown }>().data, (e: unknown) => {
    if (refused(e, 404)) return false;
    throw e;
  });
  return found ? { numbers: {}, note: "X gave no numbers for this post." } : { numbers: {}, gone: true };
}

const NOT_READ = "You chose not to read numbers from X, because X charges for it. Press Connect again under Channels to change that.";
const LONG = 25_000;

export const x: Connector = {
  network: "x",
  name: "X",
  description: "Posts text, pictures, a GIF or a video to your X account. X charges you a little for each post.",
  wizard: "signin",
  identity: ["user"],
  fields: [{ key: "id", label: "Client ID", type: "text", required: true }, { key: "secret", label: "Client Secret", type: "secret", required: true }],
  guide: ["Follow the steps to get an app of your own at X, and buy some credits there.", "Sign in with your X account."],
  limits: { text: 280, count: "weighted", linkLength: 23, media: 20, mediaTypes: [...FITS.x!.types, "video/mp4"], mediaSize: FITS.x!.size, videoSize: 50_000_000, videoAlone: true, gifAlone: true },
  hosts: () => ["api.x.com"],
  signIn: {
    page: ({ id }, { back, state, verifier }) => signInPage("https://x.com/i/oauth2/authorize", { response_type: "code", client_id: id, redirect_uri: back, scope: X_SCOPES.join(" "), state, code_challenge: challenge(verifier), code_challenge_method: "S256" }),
    async keys(ctx, { code, back, verifier }) {
      const { creds } = await keys.first(ctx, code, back, verifier);
      return { ...creds, user: (await me({ ...ctx, creds })).id };
    },
    ask: async (ctx) => ({
      who: `@${(await me(ctx)).username}`,
      fields: [{
        key: "numbers", label: "Should the app read how your posts do?", type: "select", required: true,
        options: [{ value: "yes", label: "Yes. It costs about 1 cent a day, and about 3 cents for each post" }, { value: "no", label: "No, that saves the money" }],
        help: "X charges for reading too. The app reads each post less and less often, and stops after 90 days.",
      }],
    }),
  },
  renew: keys.renew,
  async verify(ctx) {
    const { username, subscription_type: plan = "None" } = await me(ctx);
    return { label: `@${username}`, limits: { text: plan === "None" ? 280 : LONG } };
  },
  publish,
  async numbers(ctx, ids) {
    if (ctx.creds.numbers !== "yes") return ids.map(() => ({ numbers: {}, note: NOT_READ }));
    const out: Reading[] = [];
    for (const id of ids) out.push(await reading(ctx, id));
    return out;
  },
  async account(ctx) {
    if (ctx.creds.numbers !== "yes") return { now: {}, note: NOT_READ };
    const { public_metrics: m = {} } = await me(ctx);
    return { now: { followers: m.followers_count, following: m.following_count, posts: m.tweet_count } as Reading["numbers"] };
  },
  measures: { post: ["views", "likes", "comments", "reposts", "quotes", "saves"], words: { comments: "Replies", saves: "Bookmarks" }, silent: "The app does not ask X for link clicks." },
  ways: (post, _, now) => ({
    edit: now - post.sentAt > X_EDIT_MINUTES * 60_000 ? { by: "no", note: `X allows a change only in the first ${X_EDIT_MINUTES} minutes after posting.` }
      : names(post.options ?? {}, "poll").length ? { by: "no", note: "X does not allow a change of a post with a poll." }
      : post.media ? { by: "hand", note: `The app changes only posts without pictures on X. You can do it yourself there in the first ${X_EDIT_MINUTES} minutes.` }
      : { by: "app", note: `X allows a change in the first ${X_EDIT_MINUTES} minutes, up to 5 times, and charges for it like for a new post. It may ask for X Premium.` },
    remove: { by: "app", note: "X charges about 1 cent for deleting a post." },
  }),
  async edit(ctx, post, { text }): Promise<Changed> {
    const { id } = (await ask(ctx, "tweets", { commit: true, json: { text: text.trim(), edit_options: { previous_post_id: post.id } } })).json<{ data: { id: string } }>().data;
    return { id, url: address(id) };
  },
  async remove(ctx, post): Promise<Changed> {
    try {
      await ask(ctx, `tweets/${post.id}`, { method: "DELETE" });
      return "done";
    } catch (e) {
      if (refused(e, 404)) return "gone";
      throw e;
    }
  },
};

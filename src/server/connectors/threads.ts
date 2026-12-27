import { createHash } from "node:crypto";
import { THREADS_DELETE, THREADS_POST, THREADS_READ, THREADS_REPLY, THREADS_RESULTS } from "../../shared/meta.ts";
import { FITS } from "../../shared/pictures.ts";
import { Beside, chosen, names, words } from "./beside.ts";
import { change, counts, explainMeta, graph, insights, type MetaError, MetaProblem, number, readComments, refusal, THREADS, THREADS_HOST } from "./meta.ts";
import { type CommentDoor, type Connector, type ConnectorCtx, type Credentials, keyOf, type MediaFile, type Outgoing, PublishError } from "./types.ts";

const DAY = 24 * 3_600_000;
/** A key lasts 60 days, and can be renewed once it is a day old. */
const LASTS = 60 * DAY;
const RENEW_BELOW = 50 * DAY;

const at = (path: string) => `${THREADS}/${path}`;
const call = <T>(ctx: ConnectorCtx, path: string, options = {}) => graph<T>(ctx.http, ctx.creds.token!, at(path), options);
const account = (ctx: ConnectorCtx) => number(ctx.creds.account);
const fields = (list: Record<string, string | false | undefined>) => ({ body: new URLSearchParams(Object.entries(list).filter((f): f is [string, string] => !!f[1])) });

/**
 * Asks Threads for a new key. Only here the old key must be in the address: Threads does not look for it in the header,
 * and then calls it "invalid".
 */
async function newKey(ctx: ConnectorCtx, old: string, path: string, more: Record<string, string>): Promise<{ token: string; until: string }> {
  const reply = await ctx.http(`https://${THREADS_HOST}/${path}?${new URLSearchParams({ ...more, access_token: old })}`, { accept: [400, 401, 403, 404] });
  const { access_token: token, expires_in: seconds, error } = reply.json<{ access_token?: string; expires_in?: number; error?: MetaError }>();
  if (!token) throw explainMeta(error ?? {}, { headers: reply.headers, secrets: [old, ...Object.values(more)], threads: true });
  return { token, until: String(ctx.now() + (seconds ? seconds * 1000 : LASTS)) };
}

/** What the key may do and when it ends. null when Threads does not say. */
async function inspect(ctx: ConnectorCtx): Promise<{ scopes?: string[]; until?: number; app?: string } | null> {
  const about = await call<{ data?: { scopes?: string[]; expires_at?: number; application?: string } }>(ctx, `debug_token?${new URLSearchParams({ input_token: ctx.creds.token! })}`).catch(() => null);
  return about?.data ? { scopes: about.data.scopes, until: about.data.expires_at ? about.data.expires_at * 1000 : undefined, app: about.data.application } : null;
}

const isVideo = (m: MediaFile) => m.mime.startsWith("video/");
type Status = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";
const look = (ctx: ConnectorCtx, id: string) => call<{ status: Status; error_message?: string }>(ctx, `${number(id)}?fields=status,error_message`);

/** Waits until Threads has fetched everything. A video can take minutes. */
async function ready(ctx: ConnectorCtx, id: string, video = false, onDead = () => {}): Promise<void> {
  for (let turn = 0, waited = 0; ; turn++) {
    const { status, error_message: why = "" } = await look(ctx, id);
    if (status === "FINISHED" || status === "PUBLISHED") return;
    if (status === "EXPIRED" || status === "ERROR") {
      onDead();
      if (/ASPEC/i.test(why)) throw new PublishError("fatal", "A picture is too tall or too wide for Threads. One side may be at most 10 times as long as the other.");
      if (video && /^(FAILED_(DOWNLOADING|PROCESSING)_VIDEO|INVALID_(DURATION|FRAME_RATE|BIT_RATE|VIDEO_PIXEL_FORMAT|AUDIO_\w+))$/.test(why)) throw new PublishError("fatal", "Threads does not accept this video. Use an MP4 with H.264 video and AAC sound, up to 5 minutes long.");
      throw new PublishError("retry", `Threads could not prepare the post.${/^[A-Z_]*$/.test(why) ? "" : ` It said: ${why.slice(0, 200)}`}`);
    }
    const pause = Math.min(2_000 * 2 ** turn, 15_000);
    if (waited + pause > (video ? 300_000 : 120_000)) throw new PublishError("retry", "Threads is still preparing the post.");
    await ctx.sleep(pause);
    waited += pause;
  }
}

/**
 * Threads calls a prepared post a container. It is not visible yet, and it can go public only once: publishing it
 * again returns the same post. So the app keeps it between attempts, and nothing is posted twice.
 * An answer to somebody is a post too, with `to`.
 */
async function container(ctx: ConnectorCtx, post: Outgoing, key: string, to?: string): Promise<string> {
  const saved = ctx.state.container as { id: string; key: string } | undefined;
  if (saved?.key === key) {
    const old = await look(ctx, saved.id).catch((e: unknown) => {
      // After some time Threads forgets it. Any other problem is about the connection or the key.
      if (e instanceof MetaProblem && e.kind === "fatal" && !e.login) return null;
      throw e;
    });
    if (old && old.status !== "EXPIRED" && old.status !== "ERROR") return saved.id;
  }
  const create = async (list: Parameters<typeof fields>[0]) => (await call<{ id: string }>(ctx, `${account(ctx)}/threads`, { ...fields(list), timeout: 120_000 })).id;
  const picture = async (file: MediaFile) => {
    const address = await ctx.webAddress(file);
    return { ...(isVideo(file) ? { media_type: "VIDEO", video_url: address } : { media_type: "IMAGE", image_url: address }), alt_text: file.alt.slice(0, 1000) };
  };
  const o = chosen(post);
  const answers = names(o, "poll");
  const who = words(o, "replies");
  // In a group, the label belongs to the whole post. On a single picture of the group it is an error.
  const shared = {
    text: post.text.trim(), is_made_with_ai: post.media.some((m) => m.ai) && "true", reply_to_id: to, topic_tag: words(o, "topic"), reply_control: who !== "everyone" && who, enable_reply_approvals: o.check === true && "true",
    is_spoiler_media: o.hidden === true && post.media.length > 0 && "true",
  } as const;
  let id: string;
  if (!post.media.length) id = await create({ media_type: "TEXT", ...shared, poll_attachment: answers.length > 1 && JSON.stringify(Object.fromEntries(answers.map((a, i) => [`option_${"abcd"[i]}`, a]))) });
  else if (post.media.length === 1) id = await create({ ...(await picture(post.media[0]!)), ...shared });
  else {
    const children: string[] = [];
    for (const m of post.media) children.push(await create({ ...(await picture(m)), is_carousel_item: "true" }));
    for (const [i, child] of children.entries()) await ready(ctx, child, isVideo(post.media[i]!));
    id = await create({ media_type: "CAROUSEL", children: children.join(","), ...shared });
  }
  ctx.state.container = { id, key };
  ctx.saveState();
  return id;
}

/** Makes the prepared post public, once Threads is ready with it. */
async function release(ctx: ConnectorCtx, id: string, video = false): Promise<string> {
  await ready(ctx, id, video, () => {
    delete ctx.state.container;
    ctx.saveState();
  });
  return (await call<{ id: string }>(ctx, `${account(ctx)}/threads_publish`, { ...fields({ creation_id: id }), commit: true, repeatable: true, timeout: 120_000 })).id;
}

const inbox: CommentDoor = {
  needs: { read: THREADS_READ, answer: THREADS_REPLY },
  limits: { text: 500, count: "emojiBytes", links: 5 },

  async posts(ctx) {
    interface Item { id: string; text?: string; permalink?: string; timestamp: string; media_type?: string }
    const { data = [] } = await call<{ data?: Item[] }>(ctx, `${account(ctx)}/threads?fields=id,text,permalink,timestamp,media_type&limit=50`);
    // What the profile only passed on belongs to somebody else.
    return data.filter((p) => p.media_type !== "REPOST_FACADE").map((p) => ({ id: p.id, text: p.text ?? "", url: p.permalink, at: Date.parse(p.timestamp) }));
  },

  async comments(ctx, post) {
    interface Item { id: string; text?: string; username?: string; permalink?: string; timestamp: string; media_type?: string; is_reply_owned_by_me?: boolean; replied_to?: { id?: string } }
    const found = await readComments<Item>(ctx, at(number(post)), "conversation?fields=id,text,username,permalink,timestamp,media_type,is_reply_owned_by_me,replied_to&reverse=false", at(`${account(ctx)}/threads`), THREADS_READ, true);
    return found === "gone" ? found : {
      all: found.all,
      list: found.list.map((c) => ({
        id: c.id, parent: c.replied_to?.id === post ? undefined : c.replied_to?.id, author: c.username ? `@${c.username}` : "", own: !!c.is_reply_owned_by_me, text: c.text ?? "", at: Date.parse(c.timestamp), url: c.permalink,
        media: !!c.media_type && c.media_type !== "TEXT_POST",
      })),
    };
  },

  async answer(ctx, { id: to }, text) {
    try {
      const key = createHash("sha256").update(JSON.stringify([to, text])).digest("hex");
      return { id: await release(ctx, await container(ctx, { title: "", text, media: [] }, key, number(to))) };
    } catch (e) {
      return refusal(ctx, e, at(number(to)), at(`${account(ctx)}/threads`), THREADS_REPLY);
    }
  },
};

const lacks = (permission: string, what: string) => `To ${what}, open Channels and connect Threads again with the permission ${permission}.`;

export const threads: Connector = {
  network: "threads",
  name: "Threads",
  description: "Posts to your Threads profile: text up to 500 characters, with up to 20 pictures and videos, or a poll. Pictures and videos need your Facebook Page connected too.",
  wizard: "threads",
  identity: ["account"],
  viaPage: true,
  fields: [
    { key: "token", label: "Access token", type: "secret", required: true },
    { key: "secret", label: "Threads app secret", type: "secret" },
  ],
  guide: ["Create a free Meta app for Threads.", "Invite your own Threads profile to it.", "Generate a key and copy it."],
  limits: { text: 500, count: "emojiBytes", links: 5, media: 20, mediaTypes: [...FITS.threads!.types, "video/mp4"], mediaSize: FITS.threads!.size, videoSize: 50_000_000, ratio: FITS.threads!.ratio },
  hosts: () => [THREADS_HOST],

  async login(ctx) {
    const { token = "", secret } = ctx.creds;
    const { id } = await call<{ id: string }>(ctx, "me?fields=id").catch((e: unknown) => {
      if (e instanceof MetaProblem && e.login) throw new PublishError("fatal", "Threads does not accept this access token. Copy it again, all of it. If it is more than an hour old, generate a new one.");
      throw e;
    });
    const { until } = (await inspect(ctx)) ?? {};
    const lasting = until !== undefined && until - ctx.now() > 2 * DAY;
    if (lasting || (!secret && until === undefined)) return { account: number(id), token, until: String(until ?? ctx.now() + LASTS) };
    if (!secret) throw new PublishError("fatal", "This access token works for only an hour. Fill in the Threads app secret too. The app then gets a lasting one for it.");
    const long = await newKey(ctx, token, "access_token", { grant_type: "th_exchange_token", client_secret: secret }).catch((e: unknown) => {
      if (!(e instanceof MetaProblem)) throw e;
      // Meta gives a wrong secret the number that otherwise means "our own problem".
      if (/secret/i.test(e.said)) throw new PublishError("fatal", `Threads did not accept the app secret. Copy the Threads app secret, not the App secret of the Meta app. Both are in the Meta app, under App settings, Basic, and they are different. Threads said: ${e.said}`);
      // Anything else must not be blamed on the secret.
      if (e.kind === "fatal") throw new PublishError("fatal", `The access token works, but Threads did not give a lasting one for it. Threads said: ${e.said || "nothing"} (number ${e.code})`);
      throw e;
    });
    return { account: number(id), ...long };
  },

  async renew(ctx): Promise<Credentials | null> {
    if (Number(ctx.creds.until) - ctx.now() > RENEW_BELOW) return null;
    return { ...ctx.creds, ...(await newKey(ctx, ctx.creds.token!, "refresh_access_token", { grant_type: "th_refresh_token" })) };
  },

  async verify(ctx) {
    const me = await call<{ username?: string }>(ctx, "me?fields=id,username");
    const { scopes, app } = (await inspect(ctx)) ?? {};
    const missing = (permission: string) => !!scopes && !scopes.includes(permission);
    if (missing(THREADS_POST)) throw new PublishError("fatal", `This key may not post. It needs the permission ${THREADS_POST}. Add it in your Meta app, then generate a new key.`);
    const less = new Intl.ListFormat("en").format([
      missing(THREADS_RESULTS) && `show results (${THREADS_RESULTS})`, missing(THREADS_DELETE) && `delete posts (${THREADS_DELETE})`,
      missing(THREADS_READ) && `read comments (${THREADS_READ})`, missing(THREADS_REPLY) && `answer them (${THREADS_REPLY})`,
    ].filter((l) => l !== false));
    return { label: me.username ? `@${me.username}` : `Profile ${ctx.creds.account}`, ...(less && { note: `Posting works, but the key lacks the permission to ${less}.${app ? ` It was made in your Meta app “${app}”.` : ""} Press Connect again to add it.` }), ...(scopes && { seen: { app, scopes } }) };
  },

  async publish(ctx, post) {
    const video = post.media.some(isVideo);
    const made = await release(ctx, await container(ctx, post, keyOf(post)), video);
    const about = await call<{ permalink?: string }>(ctx, `${number(made)}?fields=permalink`).catch(() => null);
    const beside = new Beside(ctx);
    // Threads has its own copy by now.
    if (video && (await ctx.clearAddresses().catch(() => 1))) beside.say("The post is online. A hidden copy of the video is still on your Facebook Page, where only you can see it. You can delete it there.");
    return { id: made, url: about?.permalink, note: beside.note };
  },

  ways: ({ options }) => ({ edit: names(options ?? {}, "poll").length ? { by: "no", note: "Nobody can change a post on Threads that has a poll." } : { by: "hand", note: "Threads does not let any app change a post. You can do it yourself in the Threads app, but only for a short time after posting." } }),

  async remove(ctx, post) {
    return change(ctx, at(number(post.id)), at(`${account(ctx)}/threads`), THREADS_DELETE, { method: "DELETE" });
  },

  inbox,

  async numbers(ctx, [id]) {
    if ((await counts(ctx, at(number(id)), at(`${account(ctx)}/threads`), ["id"])) === "gone") return [{ numbers: {}, gone: true }];
    const s = await insights(ctx, "threads post", at(`${number(id)}/insights`), ["likes", "views", "replies", "reposts", "quotes", "shares"]);
    if (s === "denied") return [{ numbers: {}, note: lacks(THREADS_RESULTS, "see how your posts do") }];
    const passedOn = [s.get("reposts"), s.get("quotes"), s.get("shares")].filter((n) => n !== undefined);
    return [{
      numbers: {
        views: s.get("views"), likes: s.get("likes"), comments: s.get("replies"), reposts: s.get("reposts"), quotes: s.get("quotes"),
        shares: passedOn.length ? passedOn.reduce((a, b) => a + b, 0) : undefined,
      },
    }];
  },
  measures: { post: ["views", "likes", "comments", "shares", "reposts", "quotes"], words: { comments: "Replies", clicks: "Link clicks" }, silent: "Threads does not tell how many different people saw a post, or who saved it." },

  async account(ctx) {
    const path = at(`${account(ctx)}/threads_insights`);
    const until = Math.floor(ctx.now() / 1000);
    const recent = await insights(ctx, "threads profile", path, ["likes", "views", "replies", "reposts", "quotes", "clicks"], `&since=${until - 28 * 86_400}&until=${until}`, true);
    if (recent === "denied") return { now: {}, note: lacks(THREADS_RESULTS, "see your followers and views") };
    // Threads takes no dates for this one, so it needs a question of its own.
    const now = await insights(ctx, "threads followers", path, ["followers_count"]);
    return {
      now: { followers: now === "denied" ? undefined : now.get("followers_count") },
      recent: { profileVisits: recent.get("views"), likes: recent.get("likes"), comments: recent.get("replies"), reposts: recent.get("reposts"), quotes: recent.get("quotes"), clicks: recent.get("clicks") },
    };
  },
};

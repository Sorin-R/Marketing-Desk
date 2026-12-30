import { type Options, YOUTUBE_CATEGORIES } from "../../shared/options.ts";
import type { ConnectorField } from "../../shared/types.ts";
import { YOUTUBE_CAPTIONS, YOUTUBE_SCOPE } from "../../shared/signin.ts";
import { Beside, chosen, names, words } from "./beside.ts";
import type { HttpReply } from "./http.ts";
import { endsSoon, GOOGLE_KEYS_HOST, googleKeys, googleNo, googlePage, switchedOff } from "./google.ts";
import { quote } from "./oauth.ts";
import { type Changed, type Connector, type ConnectorCtx, type Credentials, keyOf, type MediaFile, type Outgoing, type Published, PublishError, type Reading } from "./types.ts";

const API = "https://www.googleapis.com/youtube/v3";
const UPLOADS = "https://www.googleapis.com/upload/youtube/v3";
const UPLOAD = `${UPLOADS}/videos`;
const REFUSALS = [308, 400, 401, 403, 404, 409, 410, 412, 429, 500, 502, 503, 504];

/** An answer from YouTube that says no. */
class YouTubeProblem extends PublishError {
  status: number;
  constructor(kind: PublishError["kind"], message: string, status: number, reason: string, said: string, retryAfter: number | null = null) {
    super(kind, message, retryAfter);
    this.status = status;
    this.code = reason;
    this.said = said;
  }
}

/** Google counts its days in California. */
function untilNewDay(now: number): number {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit" }).format(now).split(":").map(Number) as [number, number];
  return ((24 - h) * 60 - m + 5) * 60_000;
}

function explain(ctx: ConnectorCtx, reply: HttpReply): YouTubeProblem {
  const no = googleNo(ctx, reply);
  const { status, reason, said } = no;
  const tail = quote("YouTube", said);
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => new YouTubeProblem(kind, message, status, reason, said, after);
  if (reason === "youtubeSignupRequired") return make("fatal", "This Google account has no YouTube channel yet. Create one on YouTube, then sign in again.");
  if (status === 401) return Object.assign(make("fatal", "YouTube no longer accepts the saved sign-in. Open Channels, press Connect again and sign in once more."), { login: true });
  if (switchedOff(no)) return make("fatal", "The YouTube Data API v3 is not switched on in your Google project. The guide under Connect shows where. After you switch it on, wait a few minutes.");
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") return make("retry", "The free daily amount of requests at YouTube is used up. It counts afresh from midnight in California.", untilNewDay(ctx.now()));
  if (status === 429 || /rateLimitExceeded/i.test(reason)) return make("retry", "YouTube asks to slow down.", Number(reply.headers.get("retry-after")) * 1000 || null);
  if (reason === "uploadLimitExceeded") return make("fatal", "YouTube takes no more videos from this channel today. Try again tomorrow.");
  if (reason === "insufficientPermissions") return make("fatal", `The saved sign-in does not allow this. Press Connect again and allow everything that Google asks.${tail}`);
  if (status >= 500) return make("retry", "YouTube has a problem on its side.");
  return make("fatal", tail ? `YouTube refused this.${tail}` : `YouTube refused this without giving a reason (${status}).`);
}

async function ask(ctx: ConnectorCtx, address: string, o: Parameters<ConnectorCtx["http"]>[1] = {}): Promise<HttpReply> {
  const reply = await ctx.http(address, { ...o, accept: REFUSALS, headers: { authorization: `Bearer ${ctx.creds.token}`, ...o.headers } });
  if (reply.status >= 400) throw explain(ctx, reply);
  return reply;
}
const read = async <T>(ctx: ConnectorCtx, path: string): Promise<T[]> => (await ask(ctx, `${API}/${path}`)).json<{ items?: T[] }>().items ?? [];

const PRIVACY = { public: "Everyone", unlisted: "Only people who have the link", private: "Only me" };
const QUESTIONS: ConnectorField[] = [
  { key: "privacy", label: "Who can see new videos?", type: "select", required: true, options: Object.entries(PRIVACY).map(([value, label]) => ({ value, label })) },
  { key: "kids", label: "Are your videos made for children?", type: "select", required: true, options: [{ value: "no", label: "No, they are not made for children" }, { value: "yes", label: "Yes, they are made for children" }], help: "YouTube asks everybody this, because of laws that protect children. Videos for children get no comments and no personal adverts." },
  { key: "category", label: "Category", type: "select", required: true, value: "22", options: YOUTUBE_CATEGORIES.map(([value, label]) => ({ value, label })) },
];
const usual = ({ privacy, kids, category }: Credentials): Options => ({ ...(privacy && { privacy }), ...(kids && { kids }), ...(category && { category }) });

interface Video { id: string; processingDetails?: { processingStatus?: string }; snippet?: Record<string, unknown>; status?: { uploadStatus?: string; failureReason?: string; rejectionReason?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }

/** Opens a place for this one video. Everything about it is said here, so that a repeat can only finish the same video. */
async function openSession(ctx: ConnectorCtx, post: Outgoing, file: MediaFile): Promise<string> {
  const o = chosen(post, usual(ctx.creds));
  const tags = names(o, "tags"), language = words(o, "language");
  // YouTube makes it public by itself at that time. When the post went out late, the time may have passed.
  const from = o.privacy === "planned" && words(o, "publishAt") ? ctx.moment(words(o, "publishAt")) : null;
  const waits = from !== null && from > ctx.now() + 60_000;
  const reply = await ask(ctx, `${UPLOAD}?uploadType=resumable&part=snippet,status${o.paid ? ",paidProductPlacementDetails" : ""}${o.notify === false ? "&notifySubscribers=false" : ""}`, {
    headers: { "x-upload-content-length": String(file.size), "x-upload-content-type": file.mime },
    json: {
      snippet: { title: post.title.trim(), description: post.text.trim(), categoryId: words(o, "category") || "22", ...(tags.length && { tags }), ...(language && { defaultLanguage: language, defaultAudioLanguage: language }) },
      status: {
        privacyStatus: o.privacy === "planned" ? (waits ? "private" : "public") : o.privacy, ...(waits && { publishAt: new Date(from).toISOString() }), selfDeclaredMadeForKids: o.kids === "yes",
        ...(file.ai && { containsSyntheticMedia: true }), ...(o.embed === false && { embeddable: false }), ...(o.license === "creativeCommon" && { license: "creativeCommon" }),
      },
      ...(o.paid && { paidProductPlacementDetails: { hasPaidProductPlacement: true } }),
    },
  });
  const session = reply.headers.get("location");
  if (!session) throw new PublishError("retry", "YouTube gave no place for the video.");
  return session;
}

/** How much of the video is there already. Finished: the video itself. */
const arrived = (reply: HttpReply): number | Video => (reply.status === 308 ? Number(/-(\d+)$/.exec(reply.headers.get("range") ?? "")?.[1] ?? -1) + 1 : reply.json<Video>());

/** The cover, the subtitles and the playlist come after the video, because YouTube wants to know its number first. */
async function complete(ctx: ConnectorCtx, post: Outgoing, id: string): Promise<string | undefined> {
  const o = chosen(post);
  const beside = new Beside(ctx);
  const { cover } = post;
  if (cover) {
    // YouTube draws its own covers while it works on a video, and takes another one safely only afterwards.
    for (const wait of [0, 10_000, 20_000, 30_000, 30_000, 45_000, 45_000]) {
      if (wait && !(await ctx.sleep(wait).then(() => true, () => false))) break;
      const [v] = await read<Video>(ctx, `videos?part=processingDetails&id=${id}`).catch(() => [] as Video[]);
      if (v?.processingDetails?.processingStatus !== "processing") break;
    }
    await beside.step("cover", "Your cover is missing", async () => {
      const bytes = new Uint8Array(await cover.read());
      await ask(ctx, `${UPLOADS}/thumbnails/set?videoId=${id}`, { method: "POST", headers: { "content-type": cover.mime }, body: bytes, timeout: 180_000 }).catch((e: unknown) => {
        if (e instanceof YouTubeProblem && e.status === 403 && !e.login) throw new PublishError("fatal", "YouTube takes covers of your own only when the phone number of the channel is confirmed. Do that at youtube.com/verify, and add the cover in YouTube Studio.");
        if (e instanceof YouTubeProblem && e.status === 404) throw new PublishError("retry", "YouTube is still working on the video. Add the cover in YouTube Studio.");
        throw e;
      });
    });
  }
  const captions = words(o, "captions");
  if (captions) {
    await beside.step("captions", "The subtitles are missing", async () => {
      const reply = await ask(ctx, `${UPLOADS}/captions?uploadType=resumable&part=snippet`, { headers: { "x-upload-content-type": "application/octet-stream" }, json: { snippet: { videoId: id, language: words(o, "language") || "en", name: "" } } });
      const place = reply.headers.get("location");
      if (!place) throw new PublishError("retry", "YouTube gave no place for them.");
      await ask(ctx, place, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new TextEncoder().encode(captions), timeout: 180_000 });
    });
  }
  const playlist = words(o, "playlist");
  if (playlist) await beside.step("playlist", "The video is not in the playlist", () => ask(ctx, `${API}/playlistItems?part=snippet`, { json: { snippet: { playlistId: playlist, resourceId: { kind: "youtube#video", videoId: id } } } }));
  return beside.note;
}

/** What an earlier try left behind: how far it got with which version of the post. */
interface State { key?: string; session?: string; size?: number; video?: string }

/** null: YouTube forgot it, or never got to the end. Then there is no video from it. */
const look = (ctx: ConnectorCtx, session: string, size: number) => ask(ctx, session, { method: "PUT", headers: { "content-range": `bytes */${size}` } }).then(arrived, (e: unknown) => {
  if (e instanceof YouTubeProblem && (e.status === 404 || e.status === 410)) return null;
  throw e;
});

/** The session belongs to one video, so trying again goes on where it stopped and never makes a second one. */
async function upload(ctx: ConnectorCtx, post: Outgoing, file: MediaFile): Promise<Video> {
  const state = ctx.state as State;
  const bytes = await file.read();
  let from = 0;
  if (state.session) {
    const now = await look(ctx, state.session, bytes.length);
    if (now !== null && typeof now === "object") return now;
    if (now === null) delete state.session;
    else from = now;
  }
  if (!state.session) {
    state.session = await openSession(ctx, post, file);
    state.size = bytes.length;
    ctx.saveState();
  }
  const end = await ask(ctx, state.session, { method: "PUT", headers: { "content-type": file.mime, ...(from && { "content-range": `bytes ${from}-${bytes.length - 1}/${bytes.length}` }) }, body: new Uint8Array(bytes.subarray(from)), timeout: 1_800_000 }).then(arrived);
  if (typeof end === "number") throw new PublishError("retry", "Only a part of the video arrived at YouTube.");
  return end;
}

const REASONS: Record<string, string> = {
  codec: "it cannot read this kind of video", conversion: "it could not convert the video", emptyFile: "the file is empty", invalidFile: "the file is not a video it can read", tooSmall: "the video is too small", uploadAborted: "the upload was stopped",
  duplicate: "the same video is on the channel already", inappropriate: "it is against its rules", length: "the video is too long for this channel. Confirm your phone number on YouTube to send longer ones", termsOfUse: "it is against its terms", copyright: "somebody else has the rights to it", trademark: "it uses a protected name", claim: "somebody else has the rights to it", legal: "of a legal reason",
};

/** The owner changed the post after a try that broke off. A video that got there anyway has the old words, and only the owner can decide about it. */
async function startAfresh(ctx: ConnectorCtx, state: State): Promise<void> {
  const there = state.video ? { id: state.video } : state.session ? await look(ctx, state.session, state.size ?? 0).catch((e: unknown) => {
    if (e instanceof PublishError && e.kind === "fatal" && !e.login) return null;
    throw e;
  }) : null;
  for (const k of ["key", "session", "size", "video"] as const) delete state[k];
  ctx.saveState();
  if (there !== null && typeof there === "object") throw new PublishError("fatal", `YouTube already has this video the way it was before your last change: https://www.youtube.com/watch?v=${there.id}. Press Try again to send the new one too, and delete the old one on YouTube.`);
}

async function publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published> {
  const file = post.media.find((m) => m.mime.startsWith("video/"));
  if (!file || post.media.length > 1) throw new PublishError("fatal", "YouTube takes exactly one video for each post.");
  const state = ctx.state as State;
  const key = keyOf(post);
  if (state.key && state.key !== key) await startAfresh(ctx, state);
  state.key = key;
  if (!state.video) {
    state.video = (await upload(ctx, post, file)).id;
    delete state.session;
    ctx.saveState();
  }
  const id = state.video;
  // A short look at what YouTube makes of it. Working on it can take much longer, and that is fine.
  for (const wait of [0, 5_000, 10_000, 15_000]) {
    if (wait) await ctx.sleep(wait);
    const [v] = await read<Video>(ctx, `videos?part=status&id=${id}`).catch(() => [] as Video[]);
    const s = v?.status;
    if (s?.uploadStatus === "failed" || s?.uploadStatus === "rejected") {
      delete state.video;
      ctx.saveState();
      throw new PublishError("fatal", `YouTube did not take the video, because ${REASONS[s.failureReason ?? s.rejectionReason ?? ""] ?? "of a reason it does not tell"}.`);
    }
    if (s?.uploadStatus === "processed") break;
  }
  return { id, url: `https://www.youtube.com/watch?v=${id}`, note: await complete(ctx, post, id) };
}

const count = (n?: string) => (n === undefined ? undefined : Number(n));
interface Channel { id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean; viewCount?: string; videoCount?: string } }
async function channel(ctx: ConnectorCtx, part = "snippet"): Promise<Channel> {
  const [c] = await read<Channel>(ctx, `channels?part=${part}&mine=true`);
  if (!c) throw new PublishError("fatal", "This Google account has no YouTube channel yet. Create one on YouTube, then sign in again.");
  return c;
}

export const youtube: Connector = {
  network: "youtube",
  name: "YouTube",
  description: "Publishes videos and Shorts on your YouTube channel, with a title and a description.",
  wizard: "signin",
  identity: ["user"],
  fields: [{ key: "id", label: "Client ID", type: "text", required: true }, { key: "secret", label: "Client secret", type: "secret", required: true }],
  guide: ["Follow the steps to get two free keys from Google.", "Sign in with the Google account of your channel."],
  limits: { text: 5_000, title: 100, without: "<>", needsTitle: true, needsMedia: true, media: 1, mediaTypes: ["video/mp4"], mediaSize: 50_000_000 },
  hosts: () => ["www.googleapis.com", GOOGLE_KEYS_HOST],
  signIn: {
    // Google sends people back to a program only on their own computer.
    local: true,
    page: googlePage(YOUTUBE_SCOPE),
    async keys(ctx, { code, back, verifier }) {
      const { answer, creds } = await googleKeys.first(ctx, code, back, verifier);
      return { ...creds, scopes: answer.scope ?? "", user: (await channel({ ...ctx, creds })).id };
    },
    ask: async (ctx) => ({ who: (await channel(ctx)).snippet?.title ?? "your channel", fields: QUESTIONS }),
  },
  renew: googleKeys.renew,
  async verify(ctx) {
    const { snippet } = await channel(ctx);
    return { label: snippet?.title?.trim() || "YouTube channel", ...endsSoon(ctx) };
  },
  publish,
  usual,
  cannot: ({ scopes = "" }): Record<string, string> => (scopes.includes(YOUTUBE_CAPTIONS) ? {} : { captions: "for subtitles, YouTube wants one more yes from you. Open Channels, press Connect again and sign in once more." }),
  async choices(ctx, what) {
    if (what !== "playlists") return [];
    return (await read<{ id: string; snippet?: { title?: string } }>(ctx, "playlists?part=snippet&mine=true&maxResults=50")).map((p) => ({ value: p.id, label: p.snippet?.title ?? p.id }));
  },
  async numbers(ctx, ids) {
    const found = new Map((await read<Video>(ctx, `videos?part=statistics&id=${ids.join(",")}`)).map((v) => [v.id, v.statistics ?? {}]));
    return ids.map((id): Reading => {
      const s = found.get(id);
      return s ? { numbers: { views: count(s.viewCount), likes: count(s.likeCount), comments: count(s.commentCount) } as Reading["numbers"] } : { numbers: {}, gone: true };
    });
  },
  numbersAtOnce: 50,
  async account(ctx) {
    const { statistics: s = {} } = await channel(ctx, "statistics");
    return { now: { followers: s.hiddenSubscriberCount ? undefined : count(s.subscriberCount), posts: count(s.videoCount), videoViews: count(s.viewCount) } as Reading["numbers"] };
  },
  async look(ctx, name) {
    const by = name.startsWith("@") ? `forHandle=${encodeURIComponent(name)}` : name.startsWith("user/") ? `forUsername=${encodeURIComponent(name.slice(5))}` : `id=${encodeURIComponent(name)}`;
    const [c] = await read<Channel & { contentDetails?: { relatedPlaylists?: { uploads?: string } } }>(ctx, `channels?part=statistics,contentDetails&${by}`);
    if (!c) throw new PublishError("fatal", "YouTube knows no channel with this name.");
    const uploads = c.contentDetails?.relatedPlaylists?.uploads;
    // A channel without videos has an empty list, or none at all.
    const list = uploads ? await read<{ contentDetails?: { videoId?: string } }>(ctx, `playlistItems?part=contentDetails&playlistId=${uploads}&maxResults=15`).catch((e: unknown) => { if (e instanceof YouTubeProblem && e.status === 404) return []; throw e; }) : [];
    const ids = list.flatMap((i) => i.contentDetails?.videoId ?? []);
    const videos = ids.length ? await read<{ id: string; snippet?: { title?: string; publishedAt?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }>(ctx, `videos?part=snippet,statistics&id=${ids.join(",")}`) : [];
    return {
      followers: c.statistics?.hiddenSubscriberCount ? undefined : count(c.statistics?.subscriberCount), total: count(c.statistics?.videoCount),
      posts: videos.map((v) => ({ id: v.id, at: Date.parse(v.snippet?.publishedAt ?? ""), text: v.snippet?.title ?? "", url: `https://www.youtube.com/watch?v=${v.id}`, form: "video" as const, numbers: { views: count(v.statistics?.viewCount), likes: count(v.statistics?.likeCount), comments: count(v.statistics?.commentCount) } as Reading["numbers"] })),
    };
  },
  async latest(ctx) {
    const c = (await channel(ctx, "contentDetails")) as Channel & { contentDetails?: { relatedPlaylists?: { uploads?: string } } };
    const uploads = c.contentDetails?.relatedPlaylists?.uploads;
    const list = uploads ? await read<{ contentDetails?: { videoId?: string } }>(ctx, `playlistItems?part=contentDetails&playlistId=${uploads}&maxResults=10`).catch((e: unknown) => { if (e instanceof YouTubeProblem && e.status === 404) return []; throw e; }) : [];
    const ids = list.flatMap((i) => i.contentDetails?.videoId ?? []);
    const videos = ids.length ? await read<{ id: string; snippet?: { title?: string; description?: string; publishedAt?: string }; status?: { privacyStatus?: string } }>(ctx, `videos?part=snippet,status&id=${ids.join(",")}`) : [];
    return videos.filter((v) => v.status?.privacyStatus === "public").map((v) => ({ id: v.id, at: Date.parse(v.snippet?.publishedAt ?? ""), title: v.snippet?.title ?? "", text: v.snippet?.description ?? "", url: `https://www.youtube.com/watch?v=${v.id}` }));
  },
  measures: { post: ["views", "likes", "comments"], words: { followers: "Subscribers", posts: "Videos" }, silent: "YouTube shows watch time and shares only in YouTube Studio." },
  async edit(ctx, post, { title, text }): Promise<Changed> {
    // YouTube empties everything that is not sent along, so the rest is read first.
    const [v] = await read<Video>(ctx, `videos?part=snippet&id=${post.id}`);
    if (!v?.snippet) return "gone";
    const { tags, categoryId, defaultLanguage, defaultAudioLanguage } = v.snippet;
    await ask(ctx, `${API}/videos?part=snippet`, { method: "PUT", json: { id: post.id, snippet: { title: title.trim(), description: text.trim(), categoryId, tags, defaultLanguage, defaultAudioLanguage } } });
    return "done";
  },
  async remove(ctx, post): Promise<Changed> {
    try {
      await ask(ctx, `${API}/videos?id=${post.id}`, { method: "DELETE" });
      return "done";
    } catch (e) {
      if (e instanceof YouTubeProblem && e.status === 404) return "gone";
      throw e;
    }
  },
};

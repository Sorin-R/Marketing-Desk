import { base, safeHost } from "./http.ts";
import { Beside, chosen, words } from "./beside.ts";
import { type Changed, type Connector, type ConnectorCtx, type MediaFile, PublishError, type Reading } from "./types.ts";

interface Session {
  did: string;
  handle: string;
  accessJwt: string;
  /** Where the account really lives. The usual address only passes on to it. */
  didDoc?: { service?: { id: string; serviceEndpoint?: string }[] };
}

/** Everything on Bluesky is public. Reading here needs no login, and the number of logins per day is limited. */
const PUBLIC = "public.api.bsky.app";
/** Videos go to a place of their own, which gets them ready. */
const VIDEO = "video.bsky.app";
const server = (ctx: ConnectorCtx) => base(ctx.creds.server || "https://bsky.social");

async function signIn(ctx: ConnectorCtx): Promise<Session> {
  const identifier = ctx.creds.handle!.trim().replace(/^@/, "");
  const reply = await ctx.http(`${server(ctx)}/xrpc/com.atproto.server.createSession`, { json: { identifier, password: ctx.creds.password }, accept: [400, 401] });
  if (reply.status !== 200) throw new PublishError("fatal", "Bluesky did not accept the name or the app password.");
  return reply.json<Session>();
}

interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: Record<string, string>[];
}

/** Bluesky does not find links by itself. Their positions are counted in UTF-8 bytes, not in characters. */
export function findFacets(text: string): { facets: Facet[]; mentions: { handle: string; index: Facet["index"] }[] } {
  const bytes = (end: number) => Buffer.byteLength(text.slice(0, end));
  const facets: Facet[] = [];
  const mentions: { handle: string; index: Facet["index"] }[] = [];
  const at = (start: number, length: number) => ({ byteStart: bytes(start), byteEnd: bytes(start + length) });
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    let url = m[0].replace(/[.,;:!?'"]+$/, "");
    if (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1);
    if (URL.canParse(url)) facets.push({ index: at(m.index, url.length), features: [{ $type: "app.bsky.richtext.facet#link", uri: url }] });
  }
  for (const m of text.matchAll(/(^|\s)(#[^\s#.,;:!?()[\]{}"'<>]+)/gu)) {
    const tag = m[2]!.slice(1);
    if (/^\d+$/.test(tag) || tag.length > 64) continue;
    facets.push({ index: at(m.index + m[1]!.length, m[2]!.length), features: [{ $type: "app.bsky.richtext.facet#tag", tag }] });
  }
  for (const m of text.matchAll(/(^|\s|\()@([a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+)/gi)) {
    mentions.push({ handle: m[2]!, index: at(m.index + m[1]!.length, m[2]!.length + 1) });
  }
  return { facets, mentions };
}

async function allFacets(ctx: ConnectorCtx, text: string, headers: Record<string, string>): Promise<Facet[]> {
  const { facets, mentions } = findFacets(text);
  for (const m of mentions) {
    // A name that does not exist stays plain text.
    const found = await ctx.http(`${server(ctx)}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(m.handle)}`, { headers }).catch(() => null);
    const did = found?.json<{ did?: string }>().did;
    if (did) facets.push({ index: m.index, features: [{ $type: "app.bsky.richtext.facet#mention", did }] });
  }
  return facets;
}
/** Which links, hashtags and mentions a text has, wherever they stand. */
const features = (facets: Facet[] = []) => JSON.stringify(facets.flatMap((f) => f.features.map((x) => JSON.stringify(Object.entries(x).sort()))).sort());

/** at://did/app.bsky.feed.post/key */
function place(session: Session, id: string) {
  const [, repo, collection, rkey] = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(id) ?? [];
  if (repo !== session.did || !collection || !rkey) throw new PublishError("fatal", "This post belongs to another Bluesky account than the one that is connected now.");
  return { repo, collection, rkey };
}
const MINUTE = 60_000;

interface Job { jobId?: string; state?: string; error?: string; message?: string; blob?: unknown }
const jobOf = (body: unknown): Job => ((body as { jobStatus?: Job } | null)?.jobStatus ?? body ?? {}) as Job;
async function putVideo(ctx: ConnectorCtx, session: Session, file: MediaFile): Promise<unknown> {
  const home = session.didDoc?.service?.find((s) => s.id.endsWith("#atproto_pds"))?.serviceEndpoint ?? server(ctx);
  const pass = await ctx.http(`${server(ctx)}/xrpc/com.atproto.server.getServiceAuth?${new URLSearchParams({ aud: `did:web:${new URL(home).host}`, lxm: "com.atproto.repo.uploadBlob", exp: String(Math.floor(ctx.now() / 1000) + 1800) })}`, { headers: { authorization: `Bearer ${session.accessJwt}` } });
  const headers = { authorization: `Bearer ${pass.json<{ token: string }>().token}` };
  const reply = await ctx.http(`https://${VIDEO}/xrpc/app.bsky.video.uploadVideo?${new URLSearchParams({ did: session.did, name: `${file.mark.slice(0, 16)}.mp4` })}`, {
    method: "POST", headers: { ...headers, "content-type": "video/mp4" }, body: new Uint8Array(await file.read()), timeout: 600_000, accept: [400, 401, 403, 409, 413],
  });
  let job = jobOf(reply.json());
  // The same video from an earlier try is as good as a new one.
  if (reply.status >= 400 && !job.blob && !job.jobId) {
    const said = job.message ?? job.error ?? "";
    if (/unconfirmed_email|confirm.*email|verify.*email/i.test(`${job.error} ${job.message}`)) throw new PublishError("fatal", "Bluesky takes videos only from accounts whose email address is confirmed. Do that in Bluesky, under Settings, Account.");
    throw new PublishError("fatal", `Bluesky did not take the video.${said ? ` It said: ${said.slice(0, 200)}` : ""}`);
  }
  for (let wait = 1_500, spent = 0; !job.blob; spent += wait, wait = Math.min(wait * 1.5, 10_000)) {
    if (job.state === "JOB_STATE_FAILED") throw new PublishError("fatal", `Bluesky could not read the video. Use an MP4 with H.264 video, up to 3 minutes long.${job.message ? ` It said: ${job.message.slice(0, 200)}` : ""}`);
    if (spent > 300_000 || !job.jobId) throw new PublishError("retry", "Bluesky is still working on the video.");
    await ctx.sleep(wait);
    job = jobOf((await ctx.http(`https://${VIDEO}/xrpc/app.bsky.video.getJobStatus?${new URLSearchParams({ jobId: job.jobId })}`, { headers })).json());
  }
  return job.blob;
}

const ANSWERS: Record<string, string[]> = { following: ["followingRule"], followers: ["followerRule"], mentioned: ["mentionRule"], nobody: [] };
/** Who may answer is a note of its own, which has the same name as the post. */
async function closeAnswers(ctx: ConnectorCtx, session: Session, uri: string, who: string): Promise<void> {
  await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.putRecord`, {
    headers: { authorization: `Bearer ${session.accessJwt}` },
    json: {
      repo: session.did, collection: "app.bsky.feed.threadgate", rkey: uri.split("/").pop(),
      record: { $type: "app.bsky.feed.threadgate", post: uri, allow: ANSWERS[who]!.map((rule) => ({ $type: `app.bsky.feed.threadgate#${rule}` })), createdAt: new Date(ctx.now()).toISOString() },
    },
  });
}

export const bluesky: Connector = {
  network: "bluesky",
  name: "Bluesky",
  description: "Posts to your Bluesky account: text, up to 4 pictures, or a video.",
  identity: ["label"],
  fields: [
    { key: "handle", label: "Your Bluesky name", type: "text", required: true, placeholder: "yourshop.bsky.social" },
    { key: "password", label: "App password", type: "secret", required: true, placeholder: "xxxx-xxxx-xxxx-xxxx", help: "Not your normal password." },
    { key: "server", label: "Server", type: "url", value: "https://bsky.social", help: "Leave as it is unless you host your own." },
  ],
  guide: [
    "In Bluesky, open Settings, then Privacy and Security, then App Passwords.",
    "Press Add App Password and give it a name such as Marketing.",
    "Copy the password shown and paste it here. Bluesky shows it only once.",
  ],
  limits: { text: 300, count: "graphemes", media: 4, mediaTypes: ["image/jpeg", "image/png", "image/webp", "video/mp4"], mediaSize: 1_000_000, videoSize: 50_000_000, videoAlone: true },
  hosts: (creds) => [...safeHost(creds.server || "https://bsky.social"), PUBLIC, VIDEO],

  async verify(ctx) {
    return { label: `@${(await signIn(ctx)).handle}` };
  },

  async publish(ctx, post) {
    const session = await signIn(ctx);
    const headers = { authorization: `Bearer ${session.accessJwt}` };
    const o = chosen(post);
    const language = words(o, "language");
    const video = post.media.find((m) => m.mime.startsWith("video/"));
    if (video && post.media.length > 1) throw new PublishError("fatal", "Bluesky shows a video only on its own. Remove the other files.");
    const images: unknown[] = [];
    const film = video && await putVideo(ctx, session, video);
    for (const m of video ? [] : post.media) {
      const up = await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.uploadBlob`, { method: "POST", headers: { ...headers, "content-type": m.mime }, body: new Uint8Array(await m.read()), timeout: 120_000 });
      images.push({ alt: m.alt, image: up.json<{ blob: unknown }>().blob });
    }
    const facets = await allFacets(ctx, post.text, headers);
    const sent = (
      await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.createRecord`, {
        headers,
        json: {
          repo: session.did,
          collection: "app.bsky.feed.post",
          record: {
            $type: "app.bsky.feed.post",
            text: post.text,
            createdAt: new Date(ctx.now()).toISOString(),
            ...(facets.length && { facets }),
            ...(language && { langs: [language] }),
            ...(images.length && { embed: { $type: "app.bsky.embed.images", images } }),
            ...(video && { embed: { $type: "app.bsky.embed.video", video: film, ...(video.alt && { alt: video.alt }), ...(video.width && video.height && { aspectRatio: { width: video.width, height: video.height } }) } }),
          },
        },
        commit: true,
      })
    ).json<{ uri: string }>();
    const beside = new Beside(ctx);
    const who = words(o, "replies");
    if (ANSWERS[who]) await beside.step("answers", "Everybody can answer this post", () => closeAnswers(ctx, session, sent.uri, who), [2_000, 5_000]);
    return { id: sent.uri, url: `https://bsky.app/profile/${session.handle}/post/${sent.uri.split("/").pop()}`, note: beside.note };
  },

  ways: (post, state, now) => ({
    edit: state.edited ? { by: "no", note: "Bluesky allows only one change for each post, and this one was changed already." }
      : now - post.sentAt > 5 * MINUTE ? { by: "no", note: "Bluesky allows a change only in the first 5 minutes after posting." }
      : { by: "app", note: "Bluesky allows one change in the first 5 minutes. Links, hashtags and mentions have to stay as they are." },
  }),

  async edit(ctx, post, { text }): Promise<Changed> {
    const session = await signIn(ctx);
    const headers = { authorization: `Bearer ${session.accessJwt}` };
    const at = place(session, post.id);
    const found = await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.getRecord?${new URLSearchParams(at)}`, { headers, accept: [400, 404] });
    if (found.status !== 200) return "gone";
    const { cid: before, value: old } = found.json<{ cid: string; value: { text: string; facets?: Facet[] } }>();
    let cid = before;
    // After a broken connection the new text may be there already.
    if (old.text !== text) {
      const facets = await allFacets(ctx, text, headers);
      // Bluesky would take such a change and then silently keep showing the old text.
      if (features(facets) !== features(old.facets)) throw new PublishError("fatal", "Bluesky does not allow a change of links, hashtags or mentions. Leave them as they are, and change only the words around them.");
      const { facets: _, ...rest } = old;
      cid = (await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.putRecord`, { headers, json: { ...at, record: { ...rest, text, ...(facets.length && { facets }) }, swapRecord: before } })).json<{ cid: string }>().cid;
      ctx.state.edited = true;
      ctx.saveState();
    }
    for (let i = 0; i < 10; i++) {
      await ctx.sleep(1_500);
      const { posts } = (await ctx.http(`https://${PUBLIC}/xrpc/app.bsky.feed.getPosts?${new URLSearchParams({ uris: post.id })}`)).json<{ posts: { cid: string }[] }>();
      if (posts[0]?.cid === cid) return "done";
    }
    throw new PublishError("fatal", "Bluesky took the change but does not show it. Changing posts is new there and does not work for every account yet. Look at the post in a few minutes. If it still has the old text, delete it and post it again.");
  },

  async remove(ctx, post): Promise<Changed> {
    const session = await signIn(ctx);
    const headers = { authorization: `Bearer ${session.accessJwt}` };
    const at = place(session, post.id);
    // Deleting works without an error for a post that is not there, so the app looks first.
    const found = await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.getRecord?${new URLSearchParams(at)}`, { headers, accept: [400, 404] });
    if (found.status !== 200) return "gone";
    await ctx.http(`${server(ctx)}/xrpc/com.atproto.repo.deleteRecord`, { headers, json: at });
    return "done";
  },

  numbersAtOnce: 25,
  async numbers(ctx, ids) {
    interface Counts { uri: string; likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number; bookmarkCount?: number }
    const { posts } = (await ctx.http(`https://${PUBLIC}/xrpc/app.bsky.feed.getPosts?${new URLSearchParams(ids.map((id) => ["uris", id]))}`)).json<{ posts: Counts[] }>();
    return ids.map((id) => {
      const p = posts.find((x) => x.uri === id);
      if (!p) return { numbers: {}, gone: true };
      return { numbers: { likes: p.likeCount, comments: p.replyCount, shares: p.repostCount === undefined ? undefined : p.repostCount + (p.quoteCount ?? 0), saves: p.bookmarkCount, reposts: p.repostCount, quotes: p.quoteCount } };
    });
  },
  async look(ctx, name) {
    interface Seen { uri: string; record?: { text?: string; createdAt?: string }; indexedAt?: string; embed?: { $type?: string; media?: { $type?: string } }; likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number }
    const reply = await ctx.http(`https://${PUBLIC}/xrpc/app.bsky.actor.getProfile?${new URLSearchParams({ actor: name })}`, { accept: [400, 404] });
    if (reply.status !== 200) throw new PublishError("fatal", "Bluesky knows no account with this name.");
    const p = reply.json<{ handle: string; displayName?: string; description?: string; website?: string; followersCount?: number; postsCount?: number; labels?: { val?: string }[] }>();
    // Bluesky asks programs to respect this wish. It is a switch in the settings of every account.
    if (p.labels?.some((l) => l.val === "!no-unauthenticated")) throw new PublishError("fatal", "This account wants its posts to be seen only by people who are signed in to Bluesky.");
    const { feed } = (await ctx.http(`https://${PUBLIC}/xrpc/app.bsky.feed.getAuthorFeed?${new URLSearchParams({ actor: name, limit: "50", filter: "posts_no_replies" })}`)).json<{ feed: { post: Seen; reason?: unknown }[] }>();
    return {
      followers: p.followersCount, total: p.postsCount, profile: { name: p.displayName ?? "", about: p.description ?? "", link: p.website ?? "" },
      // With a reason, it is a post of somebody else that they passed on, or an old one that they pinned to the top.
      posts: feed.filter((f) => !f.reason).slice(0, 30).map(({ post: s }) => {
        const kind = `${s.embed?.$type} ${s.embed?.media?.$type}`;
        return {
          id: s.uri, at: Date.parse(s.record?.createdAt ?? s.indexedAt ?? ""), text: s.record?.text ?? "", url: `https://bsky.app/profile/${p.handle}/post/${s.uri.split("/").pop()}`,
          form: /video/.test(kind) ? "video" as const : /images/.test(kind) ? "picture" as const : "text" as const,
          numbers: { likes: s.likeCount, comments: s.replyCount, shares: s.repostCount === undefined ? undefined : s.repostCount + (s.quoteCount ?? 0) } as Reading["numbers"],
        };
      }),
    };
  },
  /** The address of Bluesky that is open to everybody turns searches away, so this asks as the owner. */
  async search(ctx, phrases, since) {
    interface Hit { uri: string; author?: { handle?: string }; record?: { text?: string; createdAt?: string }; indexedAt?: string }
    const session = await signIn(ctx), out = [];
    for (const phrase of phrases) {
      const reply = await ctx.http(`${server(ctx)}/xrpc/app.bsky.feed.searchPosts?${new URLSearchParams({ q: `"${phrase.replaceAll('"', " ").trim()}"`, sort: "latest", since: new Date(since).toISOString(), limit: "100" })}`, { headers: { authorization: `Bearer ${session.accessJwt}` } });
      const { posts = [], cursor } = reply.json<{ posts?: Hit[]; cursor?: string }>();
      out.push({
        whole: posts.length < 100 && !cursor,
        posts: posts.map((p) => ({ id: p.uri, at: Date.parse(p.record?.createdAt ?? p.indexedAt ?? ""), author: p.author?.handle ?? "", text: p.record?.text ?? "", url: p.author?.handle ? `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split("/").pop()}` : null })),
      });
    }
    return out;
  },
  measures: { post: ["likes", "comments", "shares", "saves", "reposts", "quotes"], words: { comments: "Replies", saves: "Bookmarks" }, silent: "Bluesky does not count views." },

  async account(ctx) {
    const name = ctx.creds.handle!.trim().replace(/^@/, "");
    // Somebody may log in with an email address, which nobody can look up.
    const actor = name.includes("@") ? (await signIn(ctx)).did : name;
    const p = (await ctx.http(`https://${PUBLIC}/xrpc/app.bsky.actor.getProfile?${new URLSearchParams({ actor })}`)).json<{ followersCount?: number; followsCount?: number; postsCount?: number }>();
    return { now: { followers: p.followersCount, following: p.followsCount, posts: p.postsCount } };
  },
};

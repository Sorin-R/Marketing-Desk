import { FITS } from "../../shared/pictures.ts";
import type { Numbers } from "../../shared/results.ts";
import { META_INBOX } from "../../shared/meta.ts";
import type { Options } from "../../shared/options.ts";
import { Beside, chosen, names, words } from "./beside.ts";
import { change, counts, explainMeta, graph, insights, NO_PLACE, number, pictureAddress, placeOf, readComments, refusal, sendVideo } from "./meta.ts";
import { type CommentDoor, type Connector, type ConnectorCtx, keyOf, type MediaFile, type Outgoing, type Published, PublishError, type SeenComment } from "./types.ts";

const isVideo = (m: MediaFile) => m.mime.startsWith("video/");
const call = <T>(ctx: ConnectorCtx, path: string, options = {}) => graph<T>(ctx.http, ctx.creds.token!, path, options);
const account = (ctx: ConnectorCtx) => number(ctx.creds.account);

const EVERY_POST = ["views", "viewers", "reach", "shares", "saved", "reposts", "total_interactions", "total_views", "total_viewers", "total_likes", "total_comments"];
const ONLY_POSTS = ["follows", "profile_visits", "profile_activity"];
const ONLY_STORIES = ["replies", "follows", "profile_visits", "profile_activity"];
const ONLY_REELS = ["ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "reels_skip_rate"];

/** Names on a picture need a place, so they stand side by side along its lower edge. In videos and stories Instagram wants none. */
const tags = (people: string[], placed: boolean) =>
  people.length ? { user_tags: people.map((username, i) => ({ username, ...(placed && { x: Math.round(((i + 1) / (people.length + 1)) * 100) / 100, y: 0.9 }) })) } : {};

/** Instagram calls a prepared post a container. It is not visible yet. */
async function prepare(ctx: ConnectorCtx, file: MediaFile, more: Record<string, unknown>, as: "alone" | "in a group" | "story", people: string[] = []): Promise<string> {
  const create = (json: Record<string, unknown>) => call<{ id: string; uri?: string }>(ctx, `${account(ctx)}/media`, { json: { ...json, ...(as === "in a group" && { is_carousel_item: true }), ...tags(people, as !== "story" && !isVideo(file)), ...more }, timeout: 120_000 });
  if (!isVideo(file)) return (await create({ ...(as === "story" && { media_type: "STORIES" }), image_url: await pictureAddress(ctx, file), ...(file.alt && as !== "story" && { alt_text: file.alt.slice(0, 1000) }) })).id;
  const { id, uri } = await create({ media_type: { alone: "REELS", "in a group": "VIDEO", story: "STORIES" }[as], upload_type: "resumable" });
  if (!uri) throw new PublishError("retry", "Instagram did not say where to send the video.");
  await sendVideo(ctx, uri, file);
  return id;
}

/** What Instagram takes only for a reel. */
async function reel(ctx: ConnectorCtx, post: Outgoing, o: Options): Promise<Record<string, unknown>> {
  const trial = words(o, "trial"), audio = words(o, "audio");
  return {
    ...(post.cover && { cover_url: await pictureAddress(ctx, post.cover) }), ...(trial ? { trial_params: { graduation_strategy: trial } } : o.feed !== undefined && { share_to_feed: o.feed }), ...(audio && { audio_name: audio }),
  };
}

type Status = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";
const look = (ctx: ConnectorCtx, id: string) => call<{ status_code: Status; status?: string }>(ctx, `${number(id)}?fields=status_code,status`);

/** Waits until Instagram has fetched and converted everything. A video can take minutes. */
async function ready(ctx: ConnectorCtx, id: string, video: boolean, onDead = () => {}): Promise<"FINISHED" | "PUBLISHED"> {
  const patience = video ? 5 * 60_000 : 60_000;
  for (let turn = 0, waited = 0; ; turn++) {
    const { status_code: code, status = "" } = await look(ctx, id);
    if (code === "FINISHED" || code === "PUBLISHED") return code;
    if (code === "EXPIRED" || code === "ERROR") onDead();
    if (code === "EXPIRED") throw explainMeta({ error_subcode: 2207020 });
    if (code === "ERROR") throw explainMeta({ error_subcode: Number(status.match(/2207\d{3}/)?.[0] ?? 0), message: status.replace(/^Error:\s*/, "") });
    const pause = Math.min(2_000 * 2 ** turn, video ? 20_000 : 8_000);
    if (waited + pause > patience) throw new PublishError("retry", `Instagram is still preparing the ${video ? "video" : "picture"}.`);
    await ctx.sleep(pause);
    waited += pause;
  }
}

/** The same post keeps its container between attempts. A container can go public only once, so nothing is posted twice. */
async function container(ctx: ConnectorCtx, post: Outgoing, key: string): Promise<string> {
  const saved = ctx.state.container as { id: string; key: string; at: number } | undefined;
  if (saved?.key === key && ctx.now() - saved.at < 20 * 3_600_000) return saved.id;
  const o = chosen(post);
  const text = post.text.trim();
  const ai = post.media.some((m) => m.ai) && { is_ai_generated: true };
  const [first] = post.media;
  const people = names(o, "people"), partners = names(o, "partners");
  const place = o.place && o.as !== "story" ? await placeOf(ctx) : null;
  const shared = { ...(text && { caption: text }), ...ai, ...(partners.length && { collaborators: partners }), ...(place && { location_id: place }), ...(o.paid && { is_paid_partnership: true }) };
  let id: string;
  if (o.as === "story") id = await prepare(ctx, first!, { ...ai }, "story", people);
  else if (post.media.length === 1) id = await prepare(ctx, first!, { ...shared, ...(isVideo(first!) && (await reel(ctx, post, o))) }, "alone", people);
  else {
    const children: string[] = [];
    for (const [i, m] of post.media.entries()) children.push(await prepare(ctx, m, {}, "in a group", i ? [] : people));
    for (const [i, child] of children.entries()) await ready(ctx, child, isVideo(post.media[i]!));
    id = (await call<{ id: string }>(ctx, `${account(ctx)}/media`, { json: { media_type: "CAROUSEL", children: children.join(","), ...shared } })).id;
  }
  ctx.state.container = { id, key, at: ctx.now() };
  ctx.saveState();
  return id;
}

/** The first picture or the video once more, as a story. The post itself is online already. */
async function alsoStory(ctx: ConnectorCtx, file: MediaFile, people: string[]): Promise<void> {
  // The container is kept, because it can go public only once. A lost answer can then never make a second story.
  const id = (ctx.state.story ??= await prepare(ctx, file, { ...(file.ai && { is_ai_generated: true }) }, "story", people)) as string;
  ctx.saveState();
  if ((await ready(ctx, id, isVideo(file), () => delete ctx.state.story)) === "PUBLISHED") return;
  await call(ctx, `${account(ctx)}/media_publish`, { json: { creation_id: id }, commit: true, repeatable: true, timeout: 120_000 });
}
async function complete(ctx: ConnectorCtx, post: Outgoing): Promise<string | undefined> {
  const o = chosen(post);
  const beside = new Beside(ctx);
  if (o.place && o.as !== "story" && !(await placeOf(ctx))) beside.say(NO_PLACE);
  const { story } = post;
  if (story) await beside.step("story", "The story is missing", () => alsoStory(ctx, story, names(o, "people")));
  return beside.note;
}

/** Found by its text, for the rare case that the answer to our own request got lost. */
async function findPost(ctx: ConnectorCtx, text: string): Promise<Published> {
  const recent = await call<{ data?: { id: string; permalink?: string; caption?: string }[] }>(ctx, `${account(ctx)}/media?fields=id,permalink,caption&limit=5`).catch(() => null);
  const found = recent?.data?.find((m) => (m.caption ?? "").trim() === text.trim());
  return found ? { id: found.id, url: found.permalink } : {};
}

async function publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published> {
  if (!post.media.length) throw new PublishError("fatal", "Instagram needs a picture or a video.");
  const id = await container(ctx, post, keyOf(post));
  // While Instagram still works on it, the next attempt goes on with the same container. After an error it starts afresh.
  const state = await ready(ctx, id, post.media.some(isVideo), () => {
    delete ctx.state.container;
    ctx.saveState();
  });
  if (state === "PUBLISHED") return findPost(ctx, post.text);
  let media: string;
  try {
    media = (await call<{ id: string }>(ctx, `${account(ctx)}/media_publish`, { json: { creation_id: id }, commit: true, repeatable: true, timeout: 120_000 })).id;
  } catch (e) {
    // The answer may have been lost although the post went online.
    if (e instanceof PublishError && e.kind === "retry" && (await look(ctx, id).catch(() => null))?.status_code === "PUBLISHED") return findPost(ctx, post.text);
    throw e;
  }
  const made = await call<{ permalink?: string }>(ctx, `${number(media)}?fields=permalink`).catch(() => null);
  return { id: media, url: made?.permalink };
}

const COMMENTS = META_INBOX[1]!;

const inbox: CommentDoor = {
  needs: { read: COMMENTS, answer: COMMENTS },
  // Meta's pages name no limit for an answer. This is short enough to be safe.
  limits: { text: 300 },

  async posts(ctx) {
    interface Item { id: string; caption?: string; permalink?: string; timestamp: string; comments_count?: number }
    const { data = [] } = await call<{ data?: Item[] }>(ctx, `${account(ctx)}/media?fields=id,caption,permalink,timestamp,comments_count&limit=50`);
    return data.map((p) => ({ id: p.id, text: p.caption ?? "", url: p.permalink, at: Date.parse(p.timestamp), comments: p.comments_count }));
  },

  async comments(ctx, post) {
    interface Item { id: string; text?: string; timestamp: string; username?: string; from?: { id?: string; username?: string }; replies?: { data?: Item[]; paging?: { next?: string } } }
    // Instagram marks its own answers only by the name, and that can change. It is asked once for each round.
    const me = (ctx.state.me ??= (await call<{ username?: string }>(ctx, `${account(ctx)}?fields=username`)).username);
    const about = "id,text,timestamp,username,from";
    const found = await readComments<Item>(ctx, number(post), `comments?fields=${about},replies.limit(50){${about}}`, `${account(ctx)}/media`, COMMENTS);
    if (found === "gone") return found;
    const view = (c: Item, parent?: string): SeenComment => {
      const author = c.username ?? c.from?.username ?? "";
      return { id: c.id, parent, author: author && `@${author}`, own: (!!author && author === me) || c.from?.id === ctx.creds.account, text: c.text ?? "", at: Date.parse(c.timestamp) };
    };
    return { all: found.all && !found.list.some((c) => c.replies?.paging?.next), list: found.list.flatMap((c) => [view(c), ...(c.replies?.data ?? []).map((r) => view(r, c.id))]) };
  },

  // Instagram puts every answer under the first comment of a conversation.
  async answer(ctx, { top }, text) {
    try {
      const { id } = await call<{ id: string }>(ctx, `${number(top)}/replies`, { json: { message: text }, commit: true });
      return { id };
    } catch (e) {
      return refusal(ctx, e, top, `${account(ctx)}/media`, COMMENTS);
    }
  },
};

export const instagram: Connector = {
  network: "instagram",
  name: "Instagram",
  description: "Posts to your Instagram Business or Creator account: up to 20 pictures, a video as a reel, or a story.",
  wizard: "meta",
  identity: ["account"],
  fields: [
    { key: "account", label: "Account number", type: "text", required: true },
    { key: "page", label: "Page number", type: "text", required: true },
    { key: "token", label: "Page key", type: "secret", required: true },
  ],
  guide: ["Link your Instagram account to a Facebook Page.", "Follow the steps to create a free Meta app.", "Copy its keys and choose your account."],
  limits: { text: 2_200, media: 20, mediaTypes: [...FITS.instagram!.types, "video/mp4"], mediaSize: FITS.instagram!.size, videoSize: 50_000_000, ratio: FITS.instagram!.ratio, hashtags: 30, needsMedia: true },
  // The third one is only for videos that go to Threads over the Page.
  hosts: () => ["graph.facebook.com", "rupload.facebook.com", "graph-video.facebook.com"],

  async verify(ctx) {
    const me = await call<{ username?: string }>(ctx, `${account(ctx)}?fields=username`);
    return { label: me.username ? `@${me.username}` : `Account ${ctx.creds.account}` };
  },

  async publish(ctx, post) {
    const done = await publish(ctx, post);
    return { ...done, note: await complete(ctx, post) };
  },

  ways: ({ options }) => ({
    edit: options?.as === "story" ? { by: "no", note: "A story has no text that could be changed." } : { by: "hand", note: "Instagram does not let any app change the text of a post. You can do it yourself in the Instagram app." },
  }),

  async remove(ctx, post) {
    return change(ctx, number(post.id), `${account(ctx)}/media`, "instagram_manage_contents", { method: "DELETE" });
  },

  inbox,

  async numbers(ctx, [id]) {
    const got = await counts<{ like_count: number; comments_count: number; media_product_type: string }>(ctx, number(id), `${account(ctx)}/media`, ["like_count", "comments_count", "media_product_type"]);
    if (got === "gone") return [{ numbers: {}, gone: true }];
    const type = got.found.media_product_type;
    const [kind, only] = type === "REELS" ? ["instagram reel", ONLY_REELS] : type === "STORY" ? ["instagram story", ONLY_STORIES] : ["instagram post", ONLY_POSTS];
    const s = await insights(ctx, kind, `${number(id)}/insights`, [...EVERY_POST, ...only]);
    const more: Numbers = s === "denied" ? {} : {
      views: s.get("views"), viewers: s.get("viewers"), reach: s.get("reach"), shares: s.get("shares"), saves: s.get("saved"), reposts: s.get("reposts"), interactions: s.get("total_interactions"),
      follows: s.get("follows"), profileVisits: s.get("profile_visits"), profileActions: s.get("profile_activity"), storyReplies: s.get("replies"),
      watchAverage: s.seconds("ig_reels_avg_watch_time"), watchTotal: s.seconds("ig_reels_video_view_total_time"), skipRate: s.get("reels_skip_rate"),
      allViews: s.get("total_views"), allViewers: s.get("total_viewers"), allLikes: s.get("total_likes"), allComments: s.get("total_comments"),
    };
    return [{
      numbers: { ...more, likes: got.found.like_count, comments: got.found.comments_count },
      note: s === "denied" ? "To see views, shares and saves on Instagram, open Channels and connect it again with the permission instagram_manage_insights." : undefined,
    }];
  },
  measures: {
    post: ["views", "viewers", "reach", "likes", "comments", "shares", "saves", "reposts", "interactions", "follows", "profileVisits", "profileActions", "watchAverage", "watchTotal", "skipRate", "allViews", "allViewers", "allLikes", "allComments"],
    silent: "Watch time and early skips exist only for videos, and new followers and profile visits only for pictures. Instagram needs up to 48 hours for its numbers.",
  },

  async look(ctx, name) {
    // Only for accounts of businesses and creators. Instagram leaves the likes out when the owner hides them, and tells views only for videos.
    type Media = { id: string; caption?: string; like_count?: number; comments_count?: number; view_count?: number; timestamp: string; permalink?: string; media_type?: string };
    type Profile = { name?: string; biography?: string; website?: string; followers_count?: number; media_count?: number; media?: { data?: Media[] } };
    if (!/^[\w.]{1,30}$/.test(name)) throw new PublishError("fatal", "This is not a name at Instagram.");
    try {
      const ask = (more: string) => call<{ business_discovery: Profile }>(ctx, `${account(ctx)}?fields=business_discovery.username(${name}){${more}followers_count,media_count,media.limit(30){id,caption,like_count,comments_count,view_count,timestamp,permalink,media_type}}`);
      // The words of the profile are extra. If Instagram does not want to tell them, the posts still count.
      const { business_discovery: p } = await ask("name,biography,website,").catch((e: unknown) => { if (e instanceof PublishError && e.code === 100) return ask(""); throw e; });
      const told = p.name !== undefined || p.biography !== undefined || p.website !== undefined;
      return {
        followers: p.followers_count, total: p.media_count, ...(told && { profile: { name: p.name ?? "", about: p.biography ?? "", link: p.website ?? "" } }),
        posts: (p.media?.data ?? []).map((m) => ({ id: m.id, at: Date.parse(m.timestamp), text: m.caption ?? "", url: m.permalink ?? null, form: m.media_type === "VIDEO" ? "video" as const : "picture" as const, numbers: { views: m.view_count, likes: m.like_count, comments: m.comments_count } as Numbers })),
      };
    } catch (e) {
      if (e instanceof PublishError && e.code === 110) throw Object.assign(new PublishError("fatal", "Instagram shows this account to no app. Either the name is wrong, or it is a private or personal account, or only for adults."), { code: 110 });
      throw e;
    }
  },
  async account(ctx) {
    const about = await call<{ followers_count?: number; follows_count?: number; media_count?: number }>(ctx, `${account(ctx)}?fields=followers_count,follows_count,media_count`);
    const until = Math.floor(ctx.now() / 1000);
    const s = await insights(ctx, "instagram account", `${account(ctx)}/insights`,
      ["views", "viewers", "reach", "accounts_engaged", "total_interactions", "likes", "comments", "shares", "saves", "reposts", "replies", "profile_views", "profile_links_taps", "website_clicks", "total_views"],
      `&period=day&metric_type=total_value&since=${until - 28 * 86_400}&until=${until}`);
    return {
      now: { followers: about.followers_count, following: about.follows_count, posts: about.media_count },
      recent: s === "denied" ? undefined : {
        views: s.get("views"), viewers: s.get("viewers"), reach: s.get("reach"), engaged: s.get("accounts_engaged"), interactions: s.get("total_interactions"), likes: s.get("likes"), comments: s.get("comments"), shares: s.get("shares"),
        saves: s.get("saves"), reposts: s.get("reposts"), storyReplies: s.get("replies"), profileVisits: s.get("profile_views"), profileActions: s.get("profile_links_taps"), websiteClicks: s.get("website_clicks"), allViews: s.get("total_views"),
      },
      note: s === "denied" ? "To see the views of your Instagram profile, open Channels and connect it again with the permission instagram_manage_insights." : undefined,
    };
  },
};

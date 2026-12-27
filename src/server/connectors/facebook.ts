import { FITS } from "../../shared/pictures.ts";
import type { Numbers } from "../../shared/results.ts";
import { META_INBOX } from "../../shared/meta.ts";
import { filePart } from "./http.ts";
import type { Options } from "../../shared/options.ts";
import { Beside, chosen, names, words } from "./beside.ts";
import { change, counts, GRAPH_VIDEO, graph, insights, NO_PLACE, number, numbers, placeOf, reactionParts, readComments, refusal, sendVideo, Stats, uploadPhoto } from "./meta.ts";
import { type AccountReading, type CommentDoor, type Connector, type ConnectorCtx, type MediaFile, type Outgoing, PublishError, type Reading } from "./types.ts";

const link = (path: string | undefined, id: string) => {
  try {
    return new URL(path || id, "https://www.facebook.com").href;
  } catch {
    return `https://www.facebook.com/${id}`;
  }
};
/** Facebook adds a preview to a comment with a web address in it. That is no picture that somebody sent. */
const isLink = (type = "") => /^(share|link)/.test(type);
/** The post is online already, so a missing link must not look like a failure. */
const permalink = async (ctx: ConnectorCtx, id: string) =>
  link((await graph<{ permalink_url?: string }>(ctx.http, ctx.creds.token!, `${id}?fields=permalink_url`).catch(() => null))?.permalink_url, id);

/** In parts, so that only the last small request makes the video public. A broken upload can then never post twice. */
async function publishVideo(ctx: ConnectorCtx, file: MediaFile, text: string, title: string): Promise<string> {
  const send = <T>(fields: Record<string, string | Blob>, options = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return graph<T>(ctx.http, ctx.creds.token!, `${GRAPH_VIDEO}/${number(ctx.creds.page)}/videos`, { body: form, timeout: 300_000, ...options });
  };
  const bytes = await file.read();
  interface Step { video_id: string; upload_session_id: string; start_offset: string; end_offset: string }
  const { video_id: id, upload_session_id: session, ...first } = await send<Step>({ upload_phase: "start", file_size: String(bytes.length) });
  let from = Number(first.start_offset);
  let to = Number(first.end_offset);
  while (from < to) {
    const next = await send<Step>({ upload_phase: "transfer", upload_session_id: session, start_offset: String(from), video_file_chunk: new Blob([new Uint8Array(bytes.subarray(from, to))], { type: file.mime }) });
    if (!(Number(next.start_offset) > from)) throw new PublishError("retry", "Facebook could not receive the video.");
    from = Number(next.start_offset);
    to = Number(next.end_offset);
  }
  const { success } = await send<{ success?: boolean }>({ upload_phase: "finish", upload_session_id: session, ...(text && { description: text }), ...(title && { title }) }, { commit: true });
  if (success === false) throw new PublishError("fatal", "Facebook did not accept the video.");
  return id;
}

/** Reels and stories have a door of their own: say that a video comes, send it, and only then make it public. */
async function upload(ctx: ConnectorCtx, door: "video_reels" | "video_stories", file: MediaFile, more: Record<string, unknown> = {}): Promise<{ id: string; post?: string }> {
  const ask = <T>(json: Record<string, unknown>, options = {}) => graph<T>(ctx.http, ctx.creds.token!, `${number(ctx.creds.page)}/${door}`, { json, timeout: 120_000, ...options });
  const { video_id: id, upload_url: address } = await ask<{ video_id: string; upload_url?: string }>({ upload_phase: "start" });
  if (!address) throw new PublishError("retry", "Facebook did not say where to send the video.");
  await sendVideo(ctx, address, file);
  const { success, post_id: post } = await ask<{ success?: boolean; post_id?: string | number }>({ upload_phase: "finish", video_id: id, ...more }, { commit: true });
  if (success === false) throw new PublishError("fatal", "Facebook did not accept the video.");
  return { id: number(String(id)), post: post === undefined ? undefined : String(post) };
}

/** Facebook converts a video after it took it. When that fails quickly, the owner hears about it here. */
async function converted(ctx: ConnectorCtx, id: string): Promise<void> {
  for (let i = 0; i < 12; i++) {
    interface Part { status?: string; error?: { message?: string } }
    const now = await graph<{ status?: { video_status?: string; processing_phase?: Part; publishing_phase?: Part } }>(ctx.http, ctx.creds.token!, `${number(id)}?fields=status`).catch(() => null);
    const status = now?.status?.video_status;
    if (status === "error") {
      const said = (now!.status!.processing_phase?.error ?? now!.status!.publishing_phase?.error)?.message?.slice(0, 200);
      throw new PublishError("fatal", `Facebook could not convert the video. Use an MP4 with H.264 video and AAC sound.${said ? ` Facebook said: ${said}` : ""}`);
    }
    if (!now || status === "ready") return;
    // The video is on its way already, so closing the app here changes nothing.
    if (!(await ctx.sleep(5_000).then(() => true, () => false))) return;
  }
}

/** A story of one picture or video. It has no text, and it is gone after 24 hours. */
async function story(ctx: ConnectorCtx, file: MediaFile): Promise<string> {
  if (file.mime.startsWith("video/")) {
    const { id, post } = await upload(ctx, "video_stories", file);
    return post ?? id;
  }
  const { post_id: id, success } = await graph<{ success?: boolean; post_id?: string | number }>(ctx.http, ctx.creds.token!, `${number(ctx.creds.page)}/photo_stories`, { json: { photo_id: await uploadPhoto(ctx, file, "story") }, commit: true });
  if (success === false || id === undefined) throw new PublishError("fatal", "Facebook did not accept the story.");
  return String(id);
}

/** What comes after the post itself. `video` is its number, if it is one. */
async function complete(ctx: ConnectorCtx, post: Outgoing, o: Options, video: string | null): Promise<string | undefined> {
  const beside = new Beside(ctx);
  const { cover, story: also } = post;
  if (video && cover) {
    await beside.step("cover", "Your cover is missing", async () => {
      const form = new FormData();
      form.set("is_preferred", "true");
      form.set("source", await filePart(cover), cover.name);
      await graph(ctx.http, ctx.creds.token!, `${number(video)}/thumbnails`, { body: form, timeout: 180_000 });
    });
  }
  if (video && o.as === "reel") {
    if (o.place && !(await placeOf(ctx))) beside.say(NO_PLACE);
    for (const page of names(o, "partners")) await beside.step(`partner ${page}`, `The Page ${page} got no invitation`, () => graph(ctx.http, ctx.creds.token!, `${number(video)}/collaborators`, { json: { target_id: number(page) } }));
  }
  if (also) await beside.step("story", "The story is missing", () => story(ctx, also));
  return beside.note;
}

/** Posts have the number of the Page in front, videos do not. */
function place(ctx: ConnectorCtx, id: string): { video: boolean; others: string } {
  const video = !numbers(id).includes("_");
  return { video, others: `${number(ctx.creds.page)}/${video ? "videos" : "published_posts"}` };
}

interface Sum { summary?: { total_count?: number } }
const sum = (edge: string) => `${edge}.summary(total_count).limit(0)`;

const SMALL_PAGE = "Facebook shares views only for Pages with at least 100 likes, and about a day later.";
const POST = ["post_media_view", "post_total_media_view_unique", "post_clicks", "post_clicks_by_type", "post_reactions_by_type_total"];
const VIDEO = ["total_video_views", "total_video_views_unique", "total_video_avg_time_watched", "total_video_view_total_time", "total_video_complete_views", "total_video_reactions_by_type_total"];
/** Facebook turns many videos into reels, which have counters of their own. */
const REEL = ["blue_reels_play_count", "post_impressions_unique", "post_video_avg_time_watched", "post_video_view_time", "fb_reels_replay_count", "post_video_followers", "post_video_likes_by_reaction_type", "post_video_social_actions"];

/** What Facebook tells about a video. As a reel it has numbers under other names. */
async function videoStats(ctx: ConnectorCtx, id: string): Promise<Numbers | "denied"> {
  const normal = await insights(ctx, "facebook video", `${id}/video_insights`, VIDEO);
  if (normal === "denied") return normal;
  if (normal.get("total_video_views") !== undefined) {
    return {
      views: normal.get("total_video_views"), viewers: normal.get("total_video_views_unique"), watchAverage: normal.seconds("total_video_avg_time_watched"), watchTotal: normal.seconds("total_video_view_total_time"),
      finished: normal.get("total_video_complete_views"), ...reactionParts(normal.parts("total_video_reactions_by_type_total")),
    };
  }
  const reel = await insights(ctx, "facebook reel", `${id}/video_insights`, REEL);
  if (reel === "denied") return {};
  return {
    views: reel.get("blue_reels_play_count"), viewers: reel.get("post_impressions_unique"), watchAverage: reel.seconds("post_video_avg_time_watched"), watchTotal: reel.seconds("post_video_view_time"),
    replays: reel.get("fb_reels_replay_count"), follows: reel.get("post_video_followers"), shares: reel.parts("post_video_social_actions").find(([name]) => name.toLowerCase() === "share")?.[1],
    ...reactionParts(reel.parts("post_video_likes_by_reaction_type")),
  };
}

const postStats = (s: Stats): Numbers => ({
  views: s.get("post_media_view"), viewers: s.get("post_total_media_view_unique"), clicks: s.get("post_clicks"),
  ...Object.fromEntries(s.parts("post_clicks_by_type").map(([name, count]) => [`click:${name}`, count])), ...reactionParts(s.parts("post_reactions_by_type_total")),
});

/** What Facebook tells about the Page as a whole. */
async function readPage(ctx: ConnectorCtx): Promise<AccountReading> {
  const page = number(ctx.creds.page);
  const about = await graph<{ followers_count?: number; fan_count?: number }>(ctx.http, ctx.creds.token!, `${page}?fields=followers_count,fan_count`);
  const s = await insights(ctx, "facebook page", `${page}/insights`, ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_views_total", "page_video_views", "page_total_actions", "page_daily_follows_unique", "page_daily_unfollows_unique"], "&period=days_28");
  return {
    now: { followers: about.followers_count, pageLikes: about.fan_count },
    recent: s === "denied" ? undefined : {
      views: s.get("page_media_view"), viewers: s.get("page_total_media_view_unique"), interactions: s.get("page_post_engagements"), profileVisits: s.get("page_views_total"), videoViews: s.get("page_video_views"),
      profileActions: s.get("page_total_actions"), follows: s.get("page_daily_follows_unique"), unfollows: s.get("page_daily_unfollows_unique"),
    },
    note: s === "denied" ? "To see the views of your Facebook Page, open Channels and connect your Page again with the permission read_insights."
      : s.get("page_media_view") === undefined ? SMALL_PAGE : undefined,
  };
}

async function readNumbers(ctx: ConnectorCtx, id: string): Promise<Reading> {
  const { video, others } = place(ctx, id);
  const got = await counts<{ shares: { count?: number }; reactions: Sum; likes: Sum; comments: Sum }>(ctx, id, others, video ? [sum("likes")] : ["shares", sum("reactions")], [sum("comments")]);
  if (got === "gone") return { numbers: {}, gone: true };
  const { found } = got;
  const stats = video ? await videoStats(ctx, id) : await insights(ctx, "facebook post", `${id}/insights`, POST);
  const more: Numbers = stats === "denied" ? {} : stats instanceof Stats ? postStats(stats) : stats;
  const lacks = [...(stats === "denied" ? ["read_insights"] : []), ...(got.denied ? ["pages_read_user_content"] : [])];
  return {
    // Facebook leaves out "shares" when there are none.
    numbers: { ...more, likes: (found.reactions ?? found.likes)?.summary?.total_count, comments: found.comments?.summary?.total_count, shares: video ? more.shares : (found.shares?.count ?? 0) },
    note: lacks.length ? `To see ${lacks.length > 1 ? "views and comments" : lacks[0] === "read_insights" ? "views" : "comments"} on Facebook, open Channels and connect your Page again with the permission ${lacks.join(" and ")}.`
      : more.views === undefined ? SMALL_PAGE : undefined,
  };
}

const READ = "pages_read_user_content";
const ANSWER = META_INBOX[0]!;

const inbox: CommentDoor = {
  needs: { read: READ, answer: ANSWER },
  // Facebook takes more, but nobody reads it.
  limits: { text: 2_000 },

  async posts(ctx) {
    interface Item { id: string; message?: string; story?: string; permalink_url?: string; created_time: string; comments?: Sum }
    // One part is enough here. "stream" also counts the answers to comments.
    const { data = [] } = await graph<{ data?: Item[] }>(ctx.http, ctx.creds.token!, `${number(ctx.creds.page)}/published_posts?fields=id,message,story,permalink_url,created_time,comments.filter(stream).summary(total_count).limit(0)&limit=50`)
      .catch((e: unknown) => refusal(ctx, e, number(ctx.creds.page), `${number(ctx.creds.page)}/published_posts`, READ).then(() => ({ data: [] })));
    return data.map((p) => ({ id: p.id, text: p.message ?? p.story ?? "", url: link(p.permalink_url, p.id), at: Date.parse(p.created_time), comments: p.comments?.summary?.total_count }));
  },

  async comments(ctx, post) {
    interface Item { id: string; message?: string; from?: { id: string; name?: string }; created_time: string; parent?: { id: string }; permalink_url?: string; attachment?: { type?: string } }
    const found = await readComments<Item>(ctx, numbers(post), "comments?filter=stream&fields=id,message,from,created_time,parent{id},permalink_url,attachment{type}&limit=100", `${number(ctx.creds.page)}/published_posts`, READ);
    return found === "gone" ? found : {
      all: found.all,
      list: found.list.map((c) => ({ id: c.id, parent: c.parent?.id, author: c.from?.name ?? "", own: c.from?.id === ctx.creds.page, text: c.message ?? "", at: Date.parse(c.created_time), url: c.permalink_url && link(c.permalink_url, c.id), media: !!c.attachment && !(c.message && isLink(c.attachment.type)) })),
    };
  },

  // Always under the first comment, because not every answer can be answered itself.
  async answer(ctx, { top }, text) {
    try {
      const { id } = await graph<{ id: string }>(ctx.http, ctx.creds.token!, `${numbers(top)}/comments`, { json: { message: text }, commit: true });
      return { id };
    } catch (e) {
      return refusal(ctx, e, top, `${number(ctx.creds.page)}/published_posts`, ANSWER);
    }
  },
};

export const facebook: Connector = {
  network: "facebook",
  name: "Facebook Page",
  description: "Posts to your Facebook Page: text, links, up to 10 pictures, a video, a reel or a story.",
  wizard: "meta",
  identity: ["page"],
  fields: [
    { key: "page", label: "Page number", type: "text", required: true },
    { key: "token", label: "Page key", type: "secret", required: true },
  ],
  guide: ["Follow the steps to create a free Meta app.", "Copy its keys and choose your Page."],
  limits: { text: 63_206, media: 10, mediaTypes: [...FITS.facebook!.types, "video/mp4"], mediaSize: FITS.facebook!.size, videoSize: 50_000_000, videoAlone: true },
  hosts: () => ["graph.facebook.com", "graph-video.facebook.com", "rupload.facebook.com"],

  async verify(ctx) {
    const page = await graph<{ name?: string }>(ctx.http, ctx.creds.token!, `${number(ctx.creds.page)}?fields=name`);
    return { label: page.name ?? `Page ${ctx.creds.page}` };
  },

  async publish(ctx, post) {
    const o = chosen(post);
    const text = post.text.trim();
    const video = post.media.find((m) => m.mime.startsWith("video/"));
    if (o.as === "story") return { id: await story(ctx, post.media[0]!) };
    if (video && post.media.length > 1) throw new PublishError("fatal", "Facebook shows a video only on its own. Remove the other files.");
    if (video) {
      const title = words(o, "title");
      const place = o.as === "reel" && o.place ? await placeOf(ctx) : null;
      const id = o.as === "reel"
        ? (await upload(ctx, "video_reels", video, { video_state: "PUBLISHED", ...(text && { description: text }), ...(title && { title }), ...(place && { place }), ...(video.ai && { is_ai_generated: true }) })).id
        : await publishVideo(ctx, video, text, title);
      await converted(ctx, id);
      return { id, url: await permalink(ctx, id), note: await complete(ctx, post, o, id) };
    }
    const photos: string[] = [];
    for (const m of post.media) photos.push(await uploadPhoto(ctx, m));
    // Facebook shows a preview card only for a link that is named separately.
    const address = photos.length ? undefined : text.match(/https?:\/\/[^\s<>"]+/)?.[0].replace(/[.,;:!?)\]}'”’»]+$/, "");
    const { id } = await graph<{ id: string }>(ctx.http, ctx.creds.token!, `${number(ctx.creds.page)}/feed`, {
      json: { ...(text && { message: text }), ...(address && { link: address }), ...(photos.length && { attached_media: photos.map((p) => ({ media_fbid: p })) }) },
      commit: true,
    });
    return { id, url: await permalink(ctx, id), note: await complete(ctx, post, o, null) };
  },

  ways: ({ options }) => (options?.as === "story" ? { edit: { by: "no", note: "A story has no text that could be changed." }, remove: { by: "hand", note: "Facebook does not let apps delete a story. Delete it yourself on your Page. It is gone after 24 hours anyway." } } : {}),

  async edit(ctx, post, { text }) {
    const { video, others } = place(ctx, post.id);
    return change(ctx, post.id, others, "pages_manage_posts", { json: video ? { description: text } : { message: text } });
  },

  async remove(ctx, post) {
    return change(ctx, post.id, place(ctx, post.id).others, "pages_manage_posts", { method: "DELETE" });
  },

  inbox,
  numbers: async (ctx, [id]) => [await readNumbers(ctx, id!)],
  account: readPage,
  measures: {
    post: ["views", "viewers", "likes", "comments", "shares", "clicks", "watchAverage", "watchTotal", "finished", "replays", "follows"],
    words: { likes: "Reactions" },
    silent: "Watch time exists only for videos. Facebook shows views only for Pages with at least 100 likes, and updates most numbers once a day. It does not tell how often a post was saved.",
  },
};

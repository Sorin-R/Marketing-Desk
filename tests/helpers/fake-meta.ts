import { dimensions, sniff } from "../../src/server/media.ts";

/**
 * A small Meta that keeps to the rules of the real one: it checks keys and permissions, turns away wrong
 * pictures, and needs time to prepare posts. Written from Meta's documentation (Graph API v27.0).
 */
export interface FakeComment { id: string; post: string; parent?: string; /** "" is the channel itself. */ from: string; text: string; at: string; picture?: boolean; /** Facebook made a preview of a web address in the text. */ link?: boolean }
export interface FakeMeta {
  /** What people wrote under the posts, in Facebook and in Instagram. */
  comments: FakeComment[];
  /** How many of them come in one part. */
  part: number;
  fetch: typeof fetch;
  /** Every request, without its key. */
  log: string[];
  facebook: { id: string; message?: string; link?: string; photos: { alt: string; name: string }[]; video?: number; at?: string; reel?: Record<string, any>; title?: string; cover?: number; guests?: string[] }[];
  /** What was sent as a story, and as what. */
  stories: { on: "facebook" | "instagram"; id: string; kind: "photo" | "video"; from?: string; bytes?: number; people?: unknown }[];
  /** The Page has an address. */
  address: boolean;
  /** Videos on the Page that nobody sees. */
  hidden: Map<string, { bytes: number; checks: number }>;
  instagram: { id: string; caption?: string; ai: boolean; items: { kind: string; alt?: string; from?: string; bytes?: number }[]; at?: string; more?: Record<string, any> }[];
  /** Answers one request in another way. Return undefined for the normal answer. */
  onRequest: (method: string, path: string) => Response | Error | undefined;
  scopes: string[];
  /** How often Instagram says that it is still working. */
  slow: number;
  pages: { id: string; name: string; tasks: string[]; instagram?: { id: string; username: string } }[];
  /** What people did with a post, by its id. `more` has other statistics under Meta's own names, also for a Page or an account. */
  numbers: Record<string, { likes?: number; comments?: number; shares?: number; views?: number; clicks?: number; saves?: number; reel?: boolean; more?: Record<string, unknown> }>;
  /** Statistics that Meta no longer has. */
  retired: string[];
  /** Every question for statistics. */
  asked: string[];
}

/** The names that Meta's documentation listed on 23 December 2026, by what they are about. Any other name is an error. */
const STATS = {
  post: ["post_media_view", "post_total_media_view_unique", "post_clicks", "post_clicks_by_type", "post_reactions_by_type_total"],
  video: ["total_video_views", "total_video_views_unique", "total_video_avg_time_watched", "total_video_view_total_time", "total_video_complete_views", "total_video_reactions_by_type_total", "blue_reels_play_count", "post_impressions_unique", "post_video_avg_time_watched", "post_video_view_time", "fb_reels_replay_count", "post_video_followers", "post_video_likes_by_reaction_type", "post_video_social_actions"],
  page: ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_views_total", "page_video_views", "page_total_actions", "page_daily_follows_unique", "page_daily_unfollows_unique"],
  FEED: ["comments", "likes", "views", "viewers", "reach", "shares", "saved", "reposts", "total_interactions", "follows", "profile_visits", "profile_activity", "total_views", "total_viewers", "total_likes", "total_comments"],
  REELS: ["comments", "likes", "views", "viewers", "reach", "shares", "saved", "reposts", "total_interactions", "ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "reels_skip_rate", "total_views", "total_viewers", "total_likes", "total_comments"],
  account: ["views", "viewers", "reach", "accounts_engaged", "total_interactions", "likes", "comments", "shares", "saves", "reposts", "replies", "profile_views", "profile_links_taps", "website_clicks", "total_views"],
};

export const META = { appId: "1234567890", appSecret: "app-secret-for-tests", token: "EAAshortUserKeyForTests0001" };
const LONG = "EAAlongUserKeyForTests0002";
export const pageKey = (id: string) => `EAApageKeyForTests${id}`;

export const metaError = (code: number, message: string, more: Record<string, unknown> = {}, status = 400) => Response.json({ error: { message, type: "OAuthException", code, fbtrace_id: "x", ...more } }, { status });

export function fakeMeta(): FakeMeta {
  let next = 1000;
  const photos = new Map<string, { page: string; alt: string; name: string; width: number; height: number; used?: boolean }>();
  const reels = new Map<string, { bytes: number }>();
  const sessions = new Map<string, { page: string; video: string; size: number; got: number }>();
  const containers = new Map<string, { account: string; json: any; bytes: number; checks: number; state: string }>();
  const m: FakeMeta = {
    log: [], facebook: [], instagram: [], stories: [], address: true, hidden: new Map(), comments: [], part: 100, onRequest: () => undefined, slow: 0, numbers: {}, retired: [], asked: [],
    scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management", "instagram_basic", "instagram_content_publish", "read_insights", "pages_read_user_content", "instagram_manage_insights", "instagram_manage_contents", "pages_manage_engagement", "instagram_manage_comments", "public_profile"],
    pages: [
      { id: "111", name: "Corner Kitchen", tasks: ["CREATE_CONTENT", "MANAGE"], instagram: { id: "17841400000000111", username: "cornerkitchen" } },
      { id: "222", name: "Corner Catering", tasks: ["ANALYZE"] },
    ],
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      const method = init.method ?? "GET";
      m.log.push(`${method} ${url.host}${url.pathname}${url.searchParams.has("fields") ? `?fields=${url.searchParams.get("fields")}` : ""}`);
      const special = m.onRequest(method, url.pathname);
      if (special instanceof Error) throw special;
      return special ?? (await answer(url, method, new Headers(init.headers), init.body));
    }) as typeof fetch,
  };

  async function answer(url: URL, method: string, headers: Headers, body: unknown): Promise<Response> {
    const auth = headers.get("authorization") ?? "";
    if (url.host === "rupload.facebook.com") {
      const name = url.pathname.split("/").pop()!;
      const c = containers.get(name) ?? (reels.has(name) ? reels.get(name) : undefined);
      if (!c || !auth.startsWith("OAuth ") || headers.get("offset") !== "0" || Number(headers.get("file_size")) !== (body as Uint8Array).length) return metaError(100, "Bad upload");
      c.bytes = (body as Uint8Array).length;
      return Response.json({ success: true, message: "Upload successful." });
    }
    const [version, first = "", second] = url.pathname.slice(1).split("/");
    if (version !== "v27.0") return metaError(2635, "You are calling a deprecated version");
    const q = url.searchParams;
    const key = auth.replace(/^Bearer /, "");
    const form = body instanceof FormData ? body : null;
    const json = typeof body === "string" ? JSON.parse(body) : {};

    if (first === "oauth") {
      if (q.get("client_id") !== META.appId) return metaError(101, "Error validating application. Cannot get application info due to a system error.");
      if (q.get("client_secret") !== META.appSecret) return metaError(1, "Error validating client secret.");
      if (q.get("fb_exchange_token") !== META.token) return metaError(190, `Malformed access token ${q.get("fb_exchange_token")}`);
      return Response.json({ access_token: LONG, token_type: "bearer", expires_in: 5_183_944 });
    }
    if (first === "debug_token") return key === `${META.appId}|${META.appSecret}` ? Response.json({ data: { app_id: META.appId, is_valid: true, scopes: m.scopes } }) : metaError(190, "Invalid key");
    if (first === "me" && second === "accounts") {
      if (key !== LONG) return metaError(190, "Invalid key");
      if (!m.scopes.includes("pages_show_list")) return Response.json({ data: [] });
      const wants = q.get("fields")!.includes("instagram_business_account");
      if (wants && !m.scopes.includes("instagram_basic")) return metaError(10, "Application does not have permission for this action");
      return Response.json({ data: m.pages.map((p) => ({ id: p.id, name: p.name, access_token: pageKey(p.id), tasks: p.tasks, ...(wants && p.instagram && { instagram_business_account: p.instagram }) })) });
    }

    // Everything else needs the key of the Page it belongs to.
    const page = m.pages.find((p) => key === pageKey(p.id));
    if (!page) return metaError(190, "Error validating access token: The session has been invalidated because the user changed their password.", { error_subcode: 460 }, 401);
    const mine = page.instagram?.id;

    const under = (post: string) => m.comments.filter((c) => c.post === post);
    /** Answers part by part. Only the last one has no "next". */
    const parts = <T extends { id: string }>(list: T[], most: number) => {
      const from = q.has("after") ? list.findIndex((x) => x.id === q.get("after")) + 1 : 0;
      const data = list.slice(from, from + Math.min(most, m.part, Number(q.get("limit") ?? 25)));
      return Response.json({ data, paging: { cursors: { after: data.at(-1)?.id }, ...(from + data.length < list.length && { next: "https://graph.facebook.com/next" }) } });
    };
    if (method === "GET") {
      if (first === page.id && second === "published_posts" && q.get("fields")?.includes("created_time")) {
        if (!m.scopes.includes("pages_read_user_content")) return metaError(10, "(#10) This endpoint requires the 'pages_read_user_content' permission");
        if (!q.get("fields")!.includes("comments.filter(stream).summary(total_count).limit(0)")) return metaError(100, "This test counts every level");
        return Response.json({ data: m.facebook.filter((p) => !p.video).toReversed().map((p) => ({ id: p.id, message: p.message, created_time: p.at ?? "2026-12-23T10:00:00+0000", permalink_url: `https://www.facebook.com/${p.id.replace("_", "/posts/")}`, comments: { data: [], summary: { total_count: under(p.id).length } } })) });
      }
      if (second === "comments" && m.facebook.some((p) => p.id === first)) {
        if (!m.scopes.includes("pages_read_user_content")) return metaError(10, "(#10) This endpoint requires the 'pages_read_user_content' permission");
        const list = under(first).filter((c) => q.get("filter") === "stream" || !c.parent).sort((a, b) => a.at.localeCompare(b.at));
        return parts(list.map((c) => ({ id: c.id, message: c.text, created_time: c.at, from: c.from ? { id: `9${c.from.length}`, name: c.from } : { id: page.id, name: page.name }, ...(c.parent && { parent: { id: c.parent } }), permalink_url: `https://www.facebook.com/${first}?comment_id=${c.id}`, ...((c.picture || c.link) && { attachment: { type: c.link ? "share" : "sticker" } }) })), 100);
      }
      if (second === "comments" && m.instagram.some((p) => p.id === first)) {
        if (!m.scopes.includes("instagram_manage_comments")) return metaError(10, "(#10) Application does not have permission for this action", {}, 403);
        const view = (c: FakeComment) => ({ id: c.id, text: c.text, timestamp: c.at, username: c.from || page.instagram!.username, from: { id: c.from ? "77" : "88", username: c.from || page.instagram!.username } });
        const newest = under(first).sort((a, b) => b.at.localeCompare(a.at));
        return parts(newest.filter((c) => !c.parent).map((c) => ({ ...view(c), ...(newest.some((r) => r.parent === c.id) && { replies: { data: newest.filter((r) => r.parent === c.id).map(view) } }) })), 50);
      }
      if (first === page.id && (second === "published_posts" || second === "videos")) return m.scopes.includes("pages_read_engagement") ? Response.json({ data: m.facebook.slice(0, 1).map((p) => ({ id: p.id })) }) : metaError(10, "(#10) This endpoint requires the 'pages_read_engagement' permission");
      const statistics = (kind: keyof typeof STATS, values: Record<string, unknown>, whole: boolean) => {
        const instagram = kind === "FEED" || kind === "REELS" || kind === "account";
        m.asked.push(`${kind}: ${q.get("metric")}`);
        if (!m.scopes.includes(instagram ? "instagram_manage_insights" : "read_insights")) return metaError(instagram ? 10 : 200, "(#200) Requires more permissions");
        const wanted = q.get("metric")!.split(",");
        if (wanted.some((w) => !STATS[kind].includes(w) || m.retired.includes(w))) return metaError(100, "(#100) The value must be a valid insights metric");
        if (kind === "account" && (q.get("metric_type") !== "total_value" || Number(q.get("until")) - Number(q.get("since")) !== 28 * 86_400)) return metaError(100, "(#100) The metric type is not supported");
        if (kind === "page" && q.get("period") !== "days_28") return metaError(100, "(#100) Wrong period");
        // The answer for several days has the older one first.
        return Response.json({ data: wanted.flatMap((name) => (values[name] === undefined ? [] : [{ name, period: whole ? "day" : "lifetime", ...(kind === "account" ? { total_value: { value: values[name] } } : { values: [...(whole ? [{ value: 0 }] : []), { value: values[name] }] }) }])), paging: {} });
      };
      if (first === page.id && second === "insights") return statistics("page", m.numbers[first]?.more ?? {}, true);
      if (first === mine && second === "insights") return statistics("account", m.numbers[first!]?.more ?? {}, true);
      if (first === page.id && q.get("fields") === "followers_count,fan_count") return Response.json({ id: first, followers_count: 240, fan_count: 231 });
      if (first === mine && q.get("fields") === "followers_count,follows_count,media_count") return Response.json({ id: first, followers_count: 812, follows_count: 90, media_count: 45 });
      if (first === page.id && q.get("fields") === "location") return Response.json({ id: page.id, ...(m.address && { location: { city: "London", street: "1 High Street", latitude: 51.5, longitude: -0.1 } }) });
      if (first === page.id) return Response.json({ id: page.id, name: page.name });
      if (first === mine && second === "media") return Response.json({ data: m.instagram.map((p) => ({ id: p.id, caption: p.caption, permalink: `https://www.instagram.com/p/${p.id}/`, timestamp: p.at ?? "2026-12-23T10:00:00+0000", comments_count: under(p.id).length })).reverse() });
      if (first === mine) return Response.json({ id: mine, username: page.instagram!.username });
      const secret = m.hidden.get(first);
      if (secret) return Response.json({ id: first, source: `https://video.xx.fbcdn.net/${first}.mp4`, status: { video_status: secret.checks++ < m.slow ? "processing" : "ready" } });
      const photo = photos.get(first);
      if (photo) return Response.json({ id: first, images: [{ source: `https://scontent.xx.fbcdn.net/${first}_small.jpg`, width: 320, height: 320 }, { source: `https://scontent.xx.fbcdn.net/${first}.jpg`, width: photo.width, height: photo.height }] });
      const c = containers.get(first);
      if (c) {
        if (c.state === "IN_PROGRESS" && (c.json.upload_type !== "resumable" || c.bytes) && c.checks++ >= m.slow) c.state = "FINISHED";
        return Response.json({ id: first, status_code: c.state, status: c.state === "ERROR" ? "Error: Media upload has failed with error code 2207026" : c.state });
      }
      const online = m.facebook.find((p) => p.id === first) ?? m.instagram.find((p) => p.id === first);
      const n = m.numbers[first] ?? {};
      if (online && (second === "insights" || second === "video_insights")) {
        if (m.instagram.some((p) => p.id === first)) return statistics(n.reel ? "REELS" : "FEED", { views: n.views, shares: n.shares, saved: n.saves, ...n.more }, false);
        return second === "insights" ? statistics("post", { post_media_view: n.views, post_clicks: n.clicks, ...n.more }, false) : statistics("video", { ...(n.reel !== false && { blue_reels_play_count: n.views }), ...n.more }, false);
      }
      if (online && q.get("fields") === "like_count,comments_count,media_product_type") return Response.json({ id: first, like_count: n.likes, comments_count: n.comments, media_product_type: n.reel ? "REELS" : "FEED" });
      if (online && /summary\(total_count\)/.test(q.get("fields") ?? "")) {
        const fields = q.get("fields")!;
        if (fields.includes("comments.") && !m.scopes.includes("pages_read_user_content")) return metaError(10, "(#10) This endpoint requires the 'pages_read_user_content' permission");
        const sum = (total_count = 0) => ({ data: [], summary: { total_count } });
        return Response.json({ id: first, ...(fields.includes("reactions.") && { reactions: sum(n.likes) }), ...(fields.includes("likes.") && { likes: sum(n.likes) }), ...(fields.includes("comments.") && { comments: sum(n.comments) }), ...(fields.includes("shares") && n.shares && { shares: { count: n.shares } }) });
      }
      if (m.facebook.some((p) => p.id === first)) return Response.json(q.get("fields") === "status" ? { status: { video_status: "ready" }, id: first } : { id: first, permalink_url: m.facebook.find((p) => p.id === first)!.video ? `/${page.id}/videos/${first}/` : `https://www.facebook.com/${first.replace("_", "/posts/")}` });
      if (m.instagram.some((p) => p.id === first)) return Response.json({ id: first, permalink: `https://www.instagram.com/p/${first}/` });
      // Word for word what Facebook answered for a deleted post on 23 December 2026.
      if (first.includes("_")) return metaError(10, "(#10) Object does not exist, cannot be loaded due to missing permission or reviewable feature, or does not support this operation. This endpoint requires the 'pages_read_engagement' permission or the 'Page Public Content Access' feature. Refer to https://developers.facebook.com/docs/apps/review/login-permissions#manage-pages for details.");
      return metaError(100, `Unsupported get request. Object with ID '${first}' does not exist`, { error_subcode: 33 });
    }

    const list = second ? undefined : [m.facebook, m.instagram].find((l) => l.some((p) => p.id === first));
    const nothing = () => metaError(100, `Unsupported ${method.toLowerCase()} request. Object with ID '${first}' does not exist, cannot be loaded due to missing permissions, or does not support this operation`, { error_subcode: 33 });
    if (method === "POST" && (second === "comments" || second === "replies")) {
      const to = m.comments.find((c) => c.id === first);
      const onInstagram = second === "replies";
      if (!to || m.instagram.some((p) => p.id === to.post) !== onInstagram) return nothing();
      if (onInstagram ? !m.scopes.includes("instagram_manage_comments") : !m.scopes.includes("pages_manage_engagement")) return onInstagram ? metaError(10, "(#10) Application does not have permission for this action", {}, 403) : metaError(283, "(#283) Requires pages_manage_engagement permission to manage the object", {}, 403);
      if (!json.message || (onInstagram && to.parent)) return metaError(100, "(#100) Invalid parameter");
      const id = onInstagram ? String(next++) : `${to.post.split("_")[1]}_${next++}`;
      m.comments.push({ id, post: to.post, parent: to.id, from: "", text: json.message, at: "2026-12-23T12:00:01+0000" });
      return Response.json({ id });
    }
    if (method === "DELETE" && m.hidden.delete(first)) return Response.json({ success: true });
    if (method === "DELETE") {
      // Meta uses the same words for a post that is gone and for a key that may not delete it.
      if (!list || !m.scopes.includes(list === m.instagram ? "instagram_manage_contents" : "pages_manage_posts")) return nothing();
      list.splice(list.findIndex((p) => p.id === first), 1);
      return Response.json({ success: true, ...(list === m.instagram && { deleted_id: first }) });
    }
    if (!second && (json.message !== undefined || json.description !== undefined)) {
      const online = m.facebook.find((p) => p.id === first);
      if (!online || (online.video === undefined) !== (json.message !== undefined)) return nothing();
      online.message = json.message ?? json.description;
      return Response.json({ success: true });
    }

    if (first === page.id && second === "photos") {
      const file = form?.get("source");
      if (form?.get("published") !== "false" || !(file instanceof File)) return metaError(100, "This test expects a hidden upload");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!["image/jpeg", "image/png", "image/gif"].includes(sniff(bytes) ?? "")) return metaError(324, "Requires upload file");
      const id = String(next++);
      photos.set(id, { page: page.id, alt: String(form.get("alt_text_custom") ?? ""), name: file.name, ...(dimensions(bytes) ?? { width: 1080, height: 1080 }) });
      return Response.json({ id });
    }
    if (first === page.id && (second === "video_reels" || second === "video_stories")) {
      if (json.upload_phase === "start") {
        const id = String(next++);
        reels.set(id, { bytes: 0 });
        return Response.json({ video_id: id, upload_url: `https://rupload.facebook.com/video-upload/v27.0/${id}` });
      }
      const r = reels.get(json.video_id);
      if (json.upload_phase !== "finish" || !r?.bytes) return metaError(100, "The video is not uploaded");
      if (second === "video_stories") {
        const id = String(next++);
        m.stories.push({ on: "facebook", id, kind: "video", bytes: r.bytes });
        return Response.json({ success: true, post_id: id });
      }
      if (json.video_state !== "PUBLISHED") return metaError(100, "This test expects a public reel");
      if (json.place && !m.address) return metaError(100, "The place has no location");
      m.facebook.push({ id: json.video_id, message: json.description ?? "", photos: [], video: r.bytes, title: json.title, reel: json });
      return Response.json({ success: true });
    }
    if (first === page.id && second === "photo_stories") {
      const photo = photos.get(json.photo_id);
      if (!photo || photo.used) return metaError(100, "The photo must be unpublished and not used yet");
      photo.used = true;
      const id = String(next++);
      m.stories.push({ on: "facebook", id, kind: "photo", from: json.photo_id });
      return Response.json({ success: true, post_id: id });
    }
    if (second === "thumbnails" && form) {
      const online = m.facebook.find((p) => p.id === first && p.video);
      const file = form.get("source");
      if (!online || !(file instanceof File) || form.get("is_preferred") !== "true") return metaError(100, "Wrong cover");
      online.cover = file.size;
      return Response.json({ success: true });
    }
    if (second === "collaborators") {
      const online = m.facebook.find((p) => p.id === first && p.reel);
      if (!online || json.target_id === page.id) return metaError(100, "This Page cannot be invited");
      (online.guests ??= []).push(json.target_id);
      return Response.json({ success: true });
    }
    if (first === page.id && second === "feed") {
      const used = ((json.attached_media ?? []) as { media_fbid: string }[]).map((a) => photos.get(a.media_fbid));
      if (used.some((p) => !p || p.used)) return metaError(100, "Unknown photo");
      for (const p of used) p!.used = true;
      if (!json.message && !used.length) return metaError(100, "Missing message");
      const id = `${page.id}_${next++}`;
      m.facebook.push({ id, message: json.message, link: json.link, photos: used.map((p) => ({ alt: p!.alt, name: p!.name })) });
      return Response.json({ id });
    }
    if (url.host === "graph-video.facebook.com" && first === page.id && second === "videos" && form) {
      const phase = form.get("upload_phase");
      const whole = form.get("source");
      if (!phase && whole instanceof File) {
        if (form.get("published") !== "false") return metaError(100, "This test expects a hidden upload");
        const id = String(next++);
        m.hidden.set(id, { bytes: whole.size, checks: 0 });
        return Response.json({ id });
      }
      if (phase === "start") {
        const s = { page: page.id, video: String(next++), size: Number(form.get("file_size")), got: 0 };
        const id = String(next++);
        sessions.set(id, s);
        return Response.json({ video_id: s.video, upload_session_id: id, start_offset: "0", end_offset: String(Math.min(s.size, 40)) });
      }
      const s = sessions.get(String(form.get("upload_session_id")));
      if (!s) return metaError(100, "Unknown session");
      if (phase === "transfer") {
        const part = form.get("video_file_chunk") as File;
        if (Number(form.get("start_offset")) !== s.got) return metaError(1363037, "Wrong offset");
        s.got += part.size;
        return Response.json({ start_offset: String(s.got), end_offset: String(Math.min(s.size, s.got + 40)) });
      }
      if (s.got !== s.size) return metaError(1363030, "Upload is not complete");
      m.facebook.push({ id: s.video, message: String(form.get("description") ?? ""), photos: [], video: s.size, ...(form.has("title") && { title: String(form.get("title")) }) });
      return Response.json({ success: true });
    }
    if (first === mine && second === "media") {
      if (json.media_type === "CAROUSEL") {
        const children = String(json.children).split(",").map((c) => containers.get(c));
        if (children.length < 2 || children.some((c) => !c || c.state !== "FINISHED" || !c.json.is_carousel_item)) return metaError(9007, "Media ID is not available", { error_subcode: 2207027 });
      } else {
        if (json.is_carousel_item && (json.caption || json.is_ai_generated || json.collaborators || json.location_id)) return metaError(100, "Not available for carousel children");
        if (json.media_type === "STORIES" && (json.caption || json.alt_text || json.collaborators || json.cover_url || json.location_id)) return metaError(100, "Not available for stories");
        if (json.user_tags?.some((u: any) => (u.x === undefined) === !!(json.image_url && json.media_type !== "STORIES"))) return metaError(100, "Tags in pictures need a place, and only there", { error_subcode: 2207018 });
        if (json.cover_url && (json.media_type !== "REELS" || ![...photos.keys()].some((id) => json.cover_url === `https://scontent.xx.fbcdn.net/${id}.jpg`))) return metaError(100, "Wrong cover");
        if (json.collaborators?.length > 3) return metaError(100, "Too many collaborators");
        if (json.image_url) {
          const photo = [...photos].find(([id]) => json.image_url === `https://scontent.xx.fbcdn.net/${id}.jpg`)?.[1];
          if (!photo) return metaError(9004, "The media could not be fetched from this URI", { error_subcode: 2207052 });
          const ratio = photo.width / photo.height;
          if (json.media_type !== "STORIES" && (ratio < 0.8 || ratio > 1.91)) return metaError(36003, "The aspect ratio is not supported.", { error_subcode: 2207009 });
        } else if (json.upload_type !== "resumable" || !(json.is_carousel_item ? ["VIDEO"] : ["REELS", "STORIES"]).includes(json.media_type)) return metaError(100, "The parameter image_url is required");
      }
      const id = String(next++);
      containers.set(id, { account: first, json, bytes: 0, checks: 0, state: "IN_PROGRESS" });
      return Response.json({ id, ...(json.upload_type && { uri: `https://rupload.facebook.com/ig-api-upload/v27.0/${id}` }) });
    }
    if (first === mine && second === "media_publish") {
      const c = containers.get(String(json.creation_id));
      if (c?.state !== "FINISHED") return metaError(9007, "Media ID is not available", { error_subcode: 2207027 });
      c.state = "PUBLISHED";
      const id = String(next++);
      const item = (x: { json: any; bytes: number }) => ({ kind: x.json.media_type ?? "IMAGE", alt: x.json.alt_text, from: x.json.image_url, bytes: x.bytes || undefined });
      if (c.json.media_type === "STORIES") {
        m.stories.push({ on: "instagram", id, kind: c.json.image_url ? "photo" : "video", from: c.json.image_url, bytes: c.bytes || undefined, people: c.json.user_tags });
        return Response.json({ id });
      }
      m.instagram.push({ id, more: c.json, caption: c.json.caption, ai: !!c.json.is_ai_generated, items: c.json.children ? String(c.json.children).split(",").map((x) => item(containers.get(x)!)) : [item(c)] });
      return Response.json({ id });
    }
    return metaError(100, "Unsupported post request.");
  }
  return m;
}

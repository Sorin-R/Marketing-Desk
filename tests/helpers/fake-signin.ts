/**
 * Small versions of Pinterest, YouTube, TikTok and X that keep to the rules in their documentation of December 2026:
 * a sign-in whose code works once and only for the app that asked, keys that end after an hour or two, renewal keys
 * that change with every use, and refusals in the form that each network uses.
 */
import { createHash } from "node:crypto";

export type Name = "pinterest" | "youtube" | "tiktok" | "x";
export const APP = { id: "app-id-for-tests", secret: "appSecretForTests0001" };
export const PAGES: Record<Name, string> = {
  pinterest: "https://www.pinterest.com/oauth/", youtube: "https://accounts.google.com/o/oauth2/v2/auth", tiktok: "https://www.tiktok.com/v2/auth/authorize/", x: "https://x.com/i/oauth2/authorize",
};
const HOSTS: Record<string, Name> = {
  "api.pinterest.com": "pinterest", "pinterest-media-upload.s3-accelerate.amazonaws.com": "pinterest", "oauth2.googleapis.com": "youtube", "www.googleapis.com": "youtube",
  "open.tiktokapis.com": "tiktok", "open-upload.tiktokapis.com": "tiktok", "api.x.com": "x",
};
const LASTS: Record<Name, [access: number, refresh: number | null]> = { pinterest: [30 * 86_400, 60 * 86_400], youtube: [3_600, null], tiktok: [7_200, 180 * 86_400], x: [7_200, null] };

export interface Post { id: string; title: string; text: string; files: { size: number; alt?: string }[]; more: Record<string, any>; numbers?: Record<string, number> }
interface Upload { id: string; size: number; got: number; text?: any; done?: string; polls: number; direct?: boolean; parts: number }

export interface FakeNetworks {
  fetch: typeof fetch;
  /** Every request, without its key. */
  log: string[];
  /** The clock of the test. */
  now: () => number;
  posts: Record<Name, Post[]>;
  /** May answer in place of the network. "drop": the network does its work, but the answer gets lost. */
  onRequest: (method: string, path: string) => Response | Error | "drop" | undefined;
  /** What the user does on the network's own page. Returns the address to which the network sends them back. */
  allow(page: string, answer?: { no?: true; scopes?: string[] }): string;
  /** How often keys were renewed. */
  renewed: number;
  /** Ends every short key at once, as if somebody had changed the password. */
  revoke(): void;
  boards: { id: string; name: string; privacy?: string }[];
  channel: { id: string; title: string } | null;
  creator: { levels: string[]; private: boolean; comments: boolean };
  audited: boolean;
  /** How often the network says that it is still working on a file. */
  slow: number;
  /** What the network finds wrong with a video. */
  broken?: string;
  plan: string;
  credits: number;
  /** Uploads stop after so many bytes, once. */
  cut?: number;
  mayEditPins: boolean;
  playlists: { id: string; title: string; videos: string[] }[];
  /** The phone number of the channel is confirmed, so it may have covers of its own. */
  covers: boolean;
}

const sha = (text: string, form: "base64url" | "hex") => createHash("sha256").update(text).digest(form);
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers });

export function fakeNetworks(): FakeNetworks {
  let next = 7_400_000_000_000_000_001n;
  const id = () => String(next++);
  let serial = 0;
  const codes = new Map<string, { net: Name; back: string; challenge: string | null; scopes: string[]; at: number }>();
  const keys = new Map<string, { net: Name; ends: number; scopes: string[] }>();
  const renewals = new Map<string, { net: Name; scopes: string[] }>();
  const uploads = new Map<string, Upload>();
  const answers = new Map<string, { body: string; reply: () => Response }>();

  const t: FakeNetworks = {
    log: [], now: Date.now, posts: { pinterest: [], youtube: [], tiktok: [], x: [] }, onRequest: () => undefined, renewed: 0, revoke: () => keys.clear(),
    boards: [{ id: "111", name: "Soups", privacy: "PUBLIC" }, { id: "222", name: "Plans", privacy: "SECRET" }], channel: { id: "UCsoup", title: "Corner Kitchen" },
    creator: { levels: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], private: true, comments: true }, audited: false, slow: 0, plan: "None", credits: 5, mayEditPins: false, playlists: [{ id: "PLsoups", title: "Soups", videos: [] }], covers: true,
    allow(page, { no, scopes } = {}) {
      const url = new URL(page);
      const net = (Object.keys(PAGES) as Name[]).find((n) => PAGES[n] === url.origin + url.pathname);
      const q = url.searchParams;
      if (!net || q.get("response_type") !== "code" || q.get(net === "tiktok" ? "client_key" : "client_id") !== APP.id || !q.get("state")) throw new Error(`Not a sign-in page: ${page}`);
      if (net !== "pinterest" && q.get("code_challenge_method") !== "S256") throw new Error("The proof is missing");
      if (net === "youtube" && (q.get("access_type") !== "offline" || q.get("prompt") !== "consent")) throw new Error("Google would give no lasting key");
      const back = new URL(q.get("redirect_uri")!);
      if (net === "x" && back.hostname === "localhost") throw new Error("X wants 127.0.0.1");
      const asked = q.get("scope")!.split(/[ ,]/);
      const code = `code-${++serial}`;
      codes.set(code, { net, back: back.href, challenge: q.get("code_challenge"), scopes: scopes ?? asked, at: t.now() });
      for (const [k, v] of Object.entries(no ? { error: "access_denied", error_description: "The user denied the request" } : { code, scope: (scopes ?? asked).join(",") })) back.searchParams.set(k, v);
      back.searchParams.set("state", q.get("state")!);
      return back.href;
    },
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      const method = init.method ?? "GET";
      t.log.push(`${method} ${url.host}${url.pathname}${url.search}`);
      const special = t.onRequest(method, url.pathname);
      if (special instanceof Error) throw special;
      if (special instanceof Response) return special;
      const reply = await answer(url, method, new Headers(init.headers), init.body);
      if (special === "drop") throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      return reply;
    }) as typeof fetch,
  };

  function give(net: Name, scopes: string[]) {
    const [access, refresh] = LASTS[net];
    const token = `${net}-key-${++serial}-${"k".repeat(12)}`;
    const renewal = `${net}-renewal-${serial}-${"r".repeat(12)}`;
    keys.set(token, { net, ends: t.now() + access * 1000, scopes });
    renewals.set(renewal, { net, scopes });
    return {
      access_token: token, refresh_token: renewal, expires_in: access, token_type: "bearer", scope: scopes.join(net === "tiktok" || net === "pinterest" ? "," : " "),
      ...(refresh && { [net === "tiktok" ? "refresh_expires_in" : "refresh_token_expires_in"]: refresh }), ...(net === "tiktok" && { open_id: "open-id-soup" }),
    };
  }

  function token(net: Name, headers: Headers, body: unknown): Response {
    const f = new URLSearchParams(String(body));
    const basic = headers.get("authorization") === `Basic ${Buffer.from(`${APP.id}:${APP.secret}`).toString("base64")}`;
    const inForm = f.get(net === "tiktok" ? "client_key" : "client_id") === APP.id && f.get("client_secret") === APP.secret;
    const no = (error: string, description: string, status = 400) => (net === "pinterest" ? json({ code: 1, message: description }, status) : json({ error, error_description: description, ...(net === "tiktok" && { log_id: "1" }) }, net === "tiktok" ? 200 : status));
    if (headers.get("content-type") !== "application/x-www-form-urlencoded") return no("invalid_request", "Wrong content type");
    if (net === "pinterest" || net === "x" ? !basic : !inForm) return no("invalid_client", "The client is not known", 401);
    if (f.get("grant_type") === "refresh_token") {
      const old = renewals.get(f.get("refresh_token") ?? "");
      if (!old || old.net !== net) return no("invalid_grant", "The refresh token is invalid or expired");
      t.renewed++;
      const fresh = give(net, old.scopes);
      if (net === "youtube") {
        // Google keeps the old one and does not repeat it.
        renewals.delete(fresh.refresh_token);
        return json({ ...fresh, refresh_token: undefined });
      }
      renewals.delete(f.get("refresh_token")!);
      return json(fresh);
    }
    const c = codes.get(f.get("code") ?? "");
    codes.delete(f.get("code") ?? "");
    if (!c || c.net !== net || (net === "x" && t.now() - c.at > 30_000)) return no("invalid_grant", "The authorization code is invalid or expired");
    if (c.back !== f.get("redirect_uri")) return no("invalid_grant", "The redirect_uri does not match");
    if (net !== "pinterest" && sha(f.get("code_verifier") ?? "", net === "tiktok" ? "hex" : "base64url") !== c.challenge) return no("invalid_grant", "The code verifier is wrong");
    return json(give(net, c.scopes));
  }

  async function answer(url: URL, method: string, headers: Headers, body: unknown): Promise<Response> {
    const net = HOSTS[url.host];
    if (!net) throw new Error(`Unknown host: ${url.host}`);
    const path = url.pathname;
    if (/\/(oauth2?\/)?token\/?$/.test(path)) return token(net, headers, body);
    if (url.host.startsWith("pinterest-media")) return store(headers, body as FormData);
    if (url.host.startsWith("open-upload")) return tiktokFile(url, method, headers, body);
    const key = keys.get((headers.get("authorization") ?? "").replace(/^Bearer /, ""));
    const live = key && key.net === net && key.ends > t.now();
    const data = typeof body === "string" ? JSON.parse(body) : undefined;
    const may = (scope: string) => !!key?.scopes.includes(scope);
    if (net === "pinterest") return live ? pinterest(url, method, data) : json({ code: 2, message: "Authentication failed." }, 401);
    if (net === "youtube") return live ? youtube(url, method, headers, data, body, may) : json({ error: { code: 401, message: "Invalid Credentials", errors: [{ reason: "authError" }] } }, 401);
    if (net === "tiktok") return live ? tiktok(url, data, may) : json({ data: {}, error: { code: "access_token_invalid", message: "The access token is invalid", log_id: "1" } }, 401);
    return live ? x(url, method, headers, data, body) : json({ title: "Unauthorized", type: "about:blank", status: 401, detail: "Unauthorized" }, 401);
  }

  /* Pinterest */
  function store(headers: Headers, form: FormData): Response {
    const u = uploads.get(String(form.get("key")));
    const file = form.get("file");
    if (!u || headers.has("authorization") || !(file instanceof Blob) || [...form.keys()].at(-1) !== "file") return new Response("<Error/>", { status: 403 });
    u.got = file.size;
    return new Response(null, { status: 204 });
  }
  function pinterest(url: URL, method: string, d: any): Response {
    const [, , kind, name] = url.pathname.split("/");
    const no = (status: number, code: number, message: string) => json({ code, message }, status);
    if (kind === "user_account") return json({ id: "549755885175", username: "cornerkitchen", business_name: "Corner Kitchen", account_type: "BUSINESS", follower_count: 1200, following_count: 80, pin_count: 45, monthly_views: 9100, board_count: t.boards.length });
    if (kind === "boards" && method === "POST") {
      const b = { id: id(), name: d.name, privacy: "PUBLIC" };
      t.boards.push(b);
      return json(b, 201);
    }
    if (kind === "boards" && name) {
      const b = t.boards.find((x) => x.id === name);
      return b ? json(b) : no(404, 40, "Board not found.");
    }
    if (kind === "boards") {
      const from = Number(url.searchParams.get("bookmark") ?? 0);
      return json({ items: t.boards.slice(from, from + 1), bookmark: from + 1 < t.boards.length ? String(from + 1) : null });
    }
    if (kind === "media" && method === "POST") {
      const u: Upload = { id: String(++serial), size: 0, got: 0, polls: 0, parts: 0 };
      uploads.set(`uploads/${u.id}`, u);
      return json({ media_id: u.id, media_type: "video", upload_url: "https://pinterest-media-upload.s3-accelerate.amazonaws.com/", upload_parameters: { key: `uploads/${u.id}`, policy: "p", "x-amz-signature": "s" } }, 201);
    }
    if (kind === "media") {
      const u = uploads.get(`uploads/${name}`);
      return u ? json({ media_id: name, media_type: "video", status: !u.got ? "registered" : t.broken ? "failed" : u.polls++ < t.slow ? "processing" : "succeeded" }) : no(404, 1, "Not found");
    }
    if (kind !== "pins") return no(404, 1, "Not found");
    if (method === "POST") {
      if (!t.boards.some((b) => b.id === d.board_id)) return no(404, 40, "Board not found.");
      if ((d.title ?? "").length > 100 || (d.description ?? "").length > 800 || (d.link ?? "").length > 2048 || (d.alt_text ?? "").length > 500) return no(400, 1, "Invalid request: too long");
      const m = d.media_source;
      const images = m.source_type === "image_base64" ? [m] : m.source_type === "multiple_image_base64" ? m.items : [];
      if (images.some((i: any) => !["image/jpeg", "image/png"].includes(i.content_type) || !/^[a-zA-Z0-9+/=]+$/.test(i.data)) || (m.items && (m.items.length < 2 || m.items.length > 5))) return no(400, 1, "Invalid media source");
      if (m.source_type === "video_id" && (!uploads.get(`uploads/${m.media_id}`)?.got || (m.cover_image_key_frame_time === undefined) === !(m.cover_image_data && m.cover_image_content_type === "image/jpeg"))) return no(400, 1, "The video is not ready, or it has no cover");
      const p: Post = { id: id(), title: d.title, text: d.description, files: m.media_id ? [{ size: uploads.get(`uploads/${m.media_id}`)!.got }] : images.map((i: any) => ({ size: Buffer.from(i.data, "base64").length, alt: d.alt_text })), more: { board: d.board_id, link: d.link, ai: d.ai_disclosures?.values, cover: m.cover_image_data && Buffer.from(m.cover_image_data, "base64").length } };
      t.posts.pinterest.push(p);
      return json({ id: p.id }, 201);
    }
    const p = t.posts.pinterest.find((x) => x.id === name);
    if (!p) return no(404, 50, "Pin not found.");
    if (method === "PATCH") {
      if (!t.mayEditPins) return no(403, 7, "Your app is not allowed to use this endpoint.");
      Object.assign(p, { title: d.title, text: d.description, more: { ...p.more, link: d.link } });
      return json({ id: p.id });
    }
    if (method === "DELETE") {
      t.posts.pinterest = t.posts.pinterest.filter((x) => x !== p);
      return new Response(null, { status: 204 });
    }
    return json({ id: p.id, pin_metrics: p.numbers ? { "90d": p.numbers, lifetime_metrics: p.numbers } : null });
  }

  /* YouTube */
  function youtube(url: URL, method: string, headers: Headers, d: any, body: unknown, may: (scope: string) => boolean): Response {
    const no = (status: number, reason: string, message: string) => json({ error: { code: status, message, errors: [{ message, domain: "youtube", reason }] } }, status);
    const q = url.searchParams;
    if (url.pathname === "/upload/youtube/v3/thumbnails/set") {
      const v = t.posts.youtube.find((x) => x.id === q.get("videoId"));
      if (!v) return no(404, "videoNotFound", "The video that you are trying to set a thumbnail for cannot be found.");
      if (!t.covers) return no(403, "forbidden", "The authenticated user doesn't have permissions to upload and set custom video thumbnails.");
      if (!(body instanceof Uint8Array) || !["image/jpeg", "image/png"].includes(headers.get("content-type") ?? "")) return no(400, "mediaBodyRequired", "The request does not include the image content.");
      v.more.cover = body.length;
      return json({ kind: "youtube#thumbnailSetResponse", items: [{}] });
    }
    const captions = url.pathname === "/upload/youtube/v3/captions";
    if (captions && !may("https://www.googleapis.com/auth/youtube.force-ssl")) return no(403, "insufficientPermissions", "Request had insufficient authentication scopes.");
    if (captions && q.get("upload_id")) {
      const u = uploads.get(q.get("upload_id")!)!;
      const words = new TextDecoder().decode(body as Uint8Array);
      if (!words.includes("-->")) return no(400, "contentRequired", "The caption track contents are not valid.");
      t.posts.youtube.find((x) => x.id === u.text.snippet.videoId)!.more.captions = { language: u.text.snippet.language, words };
      return json({ id: "cap1" });
    }
    if (captions) {
      if (!d.snippet.language || d.snippet.name === undefined || !t.posts.youtube.some((x) => x.id === d.snippet.videoId)) return no(404, "videoNotFound", "The video identified by the videoId parameter could not be found.");
      const u: Upload = { id: `up${++serial}`, size: 0, got: 0, text: d, polls: 0, parts: 0 };
      uploads.set(u.id, u);
      return new Response(null, { status: 200, headers: { location: `${url.origin}${url.pathname}?uploadType=resumable&upload_id=${u.id}` } });
    }
    if (url.pathname.startsWith("/upload/")) {
      const session = q.get("upload_id");
      if (!session) {
        const { snippet: s, status } = d;
        if (q.get("part") !== ["snippet", "status", "paidProductPlacementDetails"].filter((p) => d[p]).join(",")) return no(400, "unexpectedPart", "The parts do not match the body.");
        if (status.publishAt && (status.privacyStatus !== "private" || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(status.publishAt) || Date.parse(status.publishAt) < t.now())) return no(400, "invalidPublishAt", "The request metadata specifies an invalid scheduled publishing time.");
        if ((s.tags ?? []).join(",").length > 500) return no(400, "invalidTags", "The request metadata specifies invalid video keywords.");
        if (!s.title || s.title.length > 100 || /[<>]/.test(s.title + s.description)) return no(400, "invalidTitle", "The request metadata specifies an invalid or empty video title.");
        if (typeof status.selfDeclaredMadeForKids !== "boolean" || !["public", "unlisted", "private"].includes(status.privacyStatus)) return no(400, "invalidVideoMetadata", "The request metadata is invalid.");
        const u: Upload = { id: `up${++serial}`, size: Number(headers.get("x-upload-content-length")), got: 0, text: { ...d, quiet: q.get("notifySubscribers") === "false" }, polls: 0, parts: 0 };
        uploads.set(u.id, u);
        return new Response(null, { status: 200, headers: { location: `${url.origin}${url.pathname}?uploadType=resumable&upload_id=${u.id}` } });
      }
      const u = uploads.get(session);
      if (!u) return no(404, "notFound", "Upload not found");
      const range = headers.get("content-range") ?? "";
      const bytes = body instanceof Uint8Array ? body.length : 0;
      if (range.startsWith("bytes */")) {
        if (!u.done) return new Response(null, { status: 308, headers: u.got ? { range: `bytes=0-${u.got - 1}` } : {} });
      } else {
        const from = Number(/^bytes (\d+)-/.exec(range)?.[1] ?? 0);
        if (from !== u.got) return no(400, "badRequest", "Wrong range");
        if (t.cut !== undefined) {
          u.got += t.cut;
          t.cut = undefined;
          throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        }
        u.got += bytes;
        if (u.got !== u.size) return new Response(null, { status: 308, headers: { range: `bytes=0-${u.got - 1}` } });
        const video: Post = { id: `vid${++serial}`, title: u.text.snippet.title, text: u.text.snippet.description, files: [{ size: u.got }], more: {
          ...u.text.status, categoryId: u.text.snippet.categoryId, tags: u.text.snippet.tags ?? ["kept"], polls: 0, ...(u.text.snippet.defaultLanguage && { language: u.text.snippet.defaultLanguage }),
          ...(u.text.paidProductPlacementDetails && { paid: u.text.paidProductPlacementDetails.hasPaidProductPlacement }), ...(u.text.quiet && { quiet: true }),
        } };
        t.posts.youtube.push(video);
        u.done = video.id;
      }
      return json({ id: u.done, snippet: {}, status: { uploadStatus: "uploaded" } });
    }
    const kind = url.pathname.split("/").at(-1);
    if (kind === "channels") return json({ items: t.channel ? [{ id: t.channel.id, snippet: { title: t.channel.title }, statistics: { viewCount: "50000", subscriberCount: "321", hiddenSubscriberCount: false, videoCount: "12" } }] : [] });
    if (kind === "playlists") return json({ items: t.playlists.map((p) => ({ id: p.id, snippet: { title: p.title } })) });
    if (kind === "playlistItems") {
      const list = t.playlists.find((p) => p.id === d.snippet.playlistId);
      if (!list) return no(404, "playlistNotFound", "The playlist identified with the request's playlistId parameter cannot be found.");
      list.videos.push(d.snippet.resourceId.videoId);
      return json({ id: "item1" });
    }
    const ids = (q.get("id") ?? d?.id ?? "").split(",");
    const found = t.posts.youtube.filter((v) => ids.includes(v.id));
    if (method === "PUT") {
      const [v] = found;
      if (!v) return no(404, "videoNotFound", "The video that you are trying to update cannot be found.");
      if (!d.snippet.title || !d.snippet.categoryId) return no(400, "invalidVideoMetadata", "The request metadata is invalid.");
      // What is not sent along is emptied.
      Object.assign(v, { title: d.snippet.title, text: d.snippet.description, more: { ...v.more, tags: d.snippet.tags, categoryId: d.snippet.categoryId } });
      return json({ id: v.id });
    }
    if (method === "DELETE") {
      if (!found.length) return no(404, "videoNotFound", "The video that you are trying to delete cannot be found.");
      t.posts.youtube = t.posts.youtube.filter((v) => !found.includes(v));
      return new Response(null, { status: 204 });
    }
    return json({ items: found.map((v) => [v, v.more.polls++ < t.slow] as const).map(([v, busy]) => ({
      id: v.id, snippet: { title: v.title, description: v.text, tags: v.more.tags, categoryId: v.more.categoryId, thumbnails: {} }, statistics: v.numbers && Object.fromEntries(Object.entries(v.numbers).map(([k, n]) => [k, String(n)])),
      processingDetails: { processingStatus: busy ? "processing" : "succeeded" },
      status: t.broken ? { uploadStatus: "rejected", rejectionReason: t.broken } : { uploadStatus: busy ? "uploaded" : "processed" },
    })) });
  }

  /* TikTok */
  const fine = { code: "ok", message: "", log_id: "1" };
  function tiktok(url: URL, d: any, may: (scope: string) => boolean): Response {
    const no = (status: number, code: string, message = "") => json({ data: {}, error: { code, message, log_id: "1" } }, status);
    const path = url.pathname.replace(/^\/v2\/|\/$/g, "");
    if (path === "user/info") {
      const fields = url.searchParams.get("fields")!.split(",");
      if (fields.some((f) => f.endsWith("_count")) && !may("user.info.stats")) return no(401, "scope_not_authorized", "The user did not authorize the scope required for completing this request.");
      const all: Record<string, unknown> = { open_id: "open-id-soup", display_name: "Corner Kitchen", follower_count: 900, following_count: 10, likes_count: 4000, video_count: 31 };
      return json({ data: { user: Object.fromEntries(fields.map((f) => [f, all[f]])) }, error: fine });
    }
    if (path === "video/query") {
      if (!may("video.list")) return no(401, "scope_not_authorized");
      const videos = t.posts.tiktok.filter((v) => v.more.level === "PUBLIC_TO_EVERYONE" && d.filters.video_ids.includes(v.id)).map((v) => ({ id: v.id, share_url: `https://www.tiktok.com/@cornerkitchen/video/${v.id}`, ...v.numbers }));
      return json({ data: { videos }, error: fine });
    }
    if (path === "post/publish/creator_info/query") return may("video.publish") ? json({ data: { creator_username: "cornerkitchen", creator_nickname: "Corner Kitchen", privacy_level_options: t.creator.levels, comment_disabled: !t.creator.comments, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 }, error: fine }) : no(401, "scope_not_authorized");
    if (path === "post/publish/status/fetch") {
      const u = uploads.get(d.publish_id);
      if (!u) return no(400, "invalid_publish_id");
      if (t.broken && u.got === u.size) return json({ data: { status: "FAILED", fail_reason: t.broken }, error: fine });
      const p = t.posts.tiktok.find((x) => x.more.upload === u.id);
      const status = u.got < u.size || u.polls++ < t.slow ? "PROCESSING_UPLOAD" : u.direct || p?.more.level ? "PUBLISH_COMPLETE" : "SEND_TO_USER_INBOX";
      // The real one writes these ids as plain numbers, too long for JSON.parse.
      return new Response(`{"data":{"status":"${status}","publicaly_available_post_id":[${p?.more.level === "PUBLIC_TO_EVERYONE" ? p.id : ""}],"uploaded_bytes":${u.got}},"error":{"code":"ok","message":"","log_id":"1"}}`, { headers: { "content-type": "application/json" } });
    }
    const direct = path === "post/publish/video/init";
    if (!direct && path !== "post/publish/inbox/video/init") return no(404, "invalid_params", "Unknown path");
    if (!may(direct ? "video.publish" : "video.upload")) return no(401, "scope_not_authorized");
    const s = d.source_info;
    if (s.source !== "FILE_UPLOAD" || s.chunk_size * s.total_chunk_count !== s.video_size) return no(400, "invalid_params", "The chunk size or total chunk count is invalid");
    if (direct) {
      const p = d.post_info;
      if (typeof p.brand_content_toggle !== "boolean" || typeof p.brand_organic_toggle !== "boolean" || p.title.length > 2200) return no(400, "invalid_params", "post_info is not complete");
      if (!t.creator.levels.includes(p.privacy_level)) return no(403, "privacy_level_option_mismatch");
      if (!t.audited && (p.privacy_level !== "SELF_ONLY" || !t.creator.private)) return no(403, "unaudited_client_can_only_post_to_private_accounts", "Please review our integration guidelines");
    } else if (t.posts.tiktok.filter((x) => !x.more.level).length >= 5) return no(403, "spam_risk_too_many_pending_share");
    const u: Upload = { id: `${direct ? "v_pub_file" : "v_inbox_file"}~v2-1.${++serial}`, size: s.video_size, got: 0, polls: 0, text: d.post_info, direct, parts: 0 };
    uploads.set(u.id, u);
    return json({ data: { publish_id: u.id, upload_url: `https://open-upload.tiktokapis.com/video/?upload_id=${encodeURIComponent(u.id)}&upload_token=abc` }, error: fine });
  }
  function tiktokFile(url: URL, method: string, headers: Headers, body: unknown): Response {
    const u = uploads.get(url.searchParams.get("upload_id") ?? "");
    if (!u || method !== "PUT" || headers.has("authorization") || !(body instanceof Uint8Array)) return new Response(null, { status: 403 });
    if (headers.get("content-range") !== `bytes 0-${u.size - 1}/${u.size}` || headers.get("content-type") !== "video/mp4") return new Response(null, { status: 416 });
    if (t.cut !== undefined) {
      u.got = t.cut;
      t.cut = undefined;
      throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    }
    u.got = body.length;
    if (!t.broken) t.posts.tiktok.push({ id: id(), title: "", text: u.text?.title ?? "", files: [{ size: u.got }], more: { upload: u.id, level: u.text?.privacy_level, ...u.text } });
    return new Response(null, { status: 201 });
  }

  /* X */
  function x(url: URL, method: string, headers: Headers, d: any, body: unknown): Response {
    const no = (status: number, type: string, detail: string, more: Record<string, string> = {}) => json({ title: detail, detail, type: `https://api.x.com/2/problems/${type}`, status }, status, more);
    const [, , kind, a, b] = url.pathname.split("/");
    if (t.credits <= 0) return no(402, "credits-depleted", "You have no credits left");
    if (kind === "users" && a === "me") return json({ data: { id: "2244994945", name: "Corner Kitchen", username: "cornerkitchen", subscription_type: t.plan, public_metrics: { followers_count: 77, following_count: 5, tweet_count: 210 } } });
    if (kind === "users" && b === "tweets") {
      const [since, until] = ["since_id", "until_id"].map((k) => BigInt(url.searchParams.get(k)!)) as [bigint, bigint];
      const found = t.posts.x.filter((p) => a === "2244994945" && BigInt(p.id) > since && BigInt(p.id) < until);
      return json({ ...(found.length && { data: found.map((p) => ({ id: p.id, text: p.text, public_metrics: p.numbers })) }), meta: { result_count: found.length } });
    }
    if (kind === "media" && a === "metadata") {
      const u = uploads.get(d.id);
      if (!u || d.metadata.alt_text.text.length > 1000) return no(400, "invalid-request", "Invalid media");
      u.text = d.metadata.alt_text.text;
      return json({ data: { id: d.id } });
    }
    if (kind === "media") {
      const f = body as FormData;
      const [, , , , step, act] = url.pathname.split("/");
      if (url.searchParams.get("command") === "STATUS") {
        const u = uploads.get(url.searchParams.get("media_id")!)!;
        return json({ data: { id: u.id, processing_info: u.polls++ < t.slow ? { state: "in_progress", check_after_secs: 7 } : t.broken ? { state: "failed", error: { message: t.broken } } : { state: "succeeded" } } });
      }
      const u: Upload = uploads.get(step ?? "") ?? { id: String(1_900_000_000 + ++serial), size: 0, got: 0, polls: 0, parts: 0 };
      uploads.set(u.id, u);
      if (step === "initialize") u.size = d.total_bytes;
      else if (act === "append") {
        const part = f.get("media") as Blob;
        if (Number(f.get("segment_index")) !== u.parts || part.size > 8_000_000) return no(400, "invalid-request", "Wrong segment");
        u.parts++;
        u.got += part.size;
      } else if (act === "finalize") return u.got === u.size ? json({ data: { id: u.id, processing_info: { state: "pending", check_after_secs: 2 } } }) : no(400, "invalid-request", "Segments do not add up");
      else {
        if (f.get("media_category") !== "tweet_image" || (f.get("media") as Blob).size > 5_000_000) return no(400, "invalid-request", "Invalid media");
        u.got = u.size = (f.get("media") as Blob).size;
      }
      return json({ data: { id: u.id } });
    }
    if (kind !== "tweets") return no(404, "resource-not-found", "Not found");
    if (method === "GET") return t.posts.x.some((p) => p.id === a) ? json({ data: { id: a, text: "" } }) : json({ errors: [{ title: "Not Found Error", type: "https://api.x.com/2/problems/resource-not-found" }] });
    if (method === "DELETE") {
      const before = t.posts.x.length;
      t.posts.x = t.posts.x.filter((p) => p.id !== a);
      return t.posts.x.length < before ? json({ data: { deleted: true } }) : no(404, "resource-not-found", "Could not find tweet");
    }
    const same = headers.get("idempotency-key");
    const old = same ? answers.get(same) : undefined;
    if (old) return old.body === body ? old.reply() : no(422, "idempotency-key-mismatch", "This key was used with another request");
    const make = (): (() => Response) => {
      const files = ((d.media?.media_ids ?? []) as string[]).map((m) => ({ size: uploads.get(m)?.got ?? 0, alt: uploads.get(m)?.text as string | undefined }));
      const before = d.edit_options?.previous_post_id;
      const p = t.posts.x.find((x) => x.id === before);
      if (before && t.plan === "None") return () => no(403, "client-forbidden", "You are not permitted to edit this post");
      if (before && (!p || t.now() - p.more.at > 1_800_000)) return () => no(403, "client-forbidden", "This post can no longer be edited");
      if (!before && !files.length && t.posts.x.some((x) => x.text === d.text)) return () => no(403, "client-forbidden", "You are not allowed to create a Tweet with duplicate content.");
      if (p) t.posts.x = t.posts.x.filter((x) => x !== p);
      const made: Post = { id: id(), title: "", text: d.text, files, more: { at: p?.more.at ?? t.now(), ai: d.made_with_ai, replies: d.reply_settings, poll: d.poll, paid: d.paid_partnership } };
      t.posts.x.push(made);
      t.credits -= 0.015;
      return () => json({ data: { id: made.id, text: made.text } }, 201);
    };
    const reply = make();
    if (same) answers.set(same, { body: String(body), reply });
    return reply();
  }
  return t;
}

import { type FakeMeta, fakeMeta, metaError } from "./fake-meta.ts";

/**
 * A small Threads that keeps to the rules in Meta's documentation of December 2026. Pictures must come from a web
 * address, so it stands next to the pretend Facebook, and hands that everything that is not for Threads.
 */
export interface FakeThreads {
  fetch: typeof fetch;
  facebook: FakeMeta;
  /** Every request to Threads, without its key. */
  log: string[];
  posts: { id: string; text: string; ai: boolean; link: string; pictures: { from: string; alt?: string; video?: true }[]; at?: string; more: Record<string, string> }[];
  /** What people answered. `to` is the post or the answer above it, and "" as a name is the profile itself. */
  replies: { id: string; post: string; to: string; from: string; text: string; at: string }[];
  /** How many of them come in one part. */
  part: number;
  onRequest: (method: string, path: string) => Response | Error | undefined;
  scopes: string[];
  /** Keys that work, and when each one ends. */
  keys: Map<string, number>;
  now: () => number;
  /** How often Threads says that it is still working. */
  slow: number;
  numbers: Record<string, Record<string, number>>;
  /** What the profile did on each day. */
  profile: { views: number[]; likes: number; replies: number; reposts: number; quotes: number; clicks: number[]; followers_count: number };
  retired: string[];
  /** What Threads answers when it does not exchange a key. */
  noExchange?: { code: number; message: string };
}

export const THREADS_ME = "27182818284590452";
export const SECRET = "threads-app-secret-for-tests";
export const LASTING = "THAAlastingKeyForTests0001";
export const SHORT = "THAAshortKeyForTests0002";
const DAY = 86_400_000;

export function fakeThreads(now: () => number = () => Date.parse("2026-12-23T12:00:00Z")): FakeThreads {
  let next = 5000;
  let keys = 10;
  const containers = new Map<string, { q: URLSearchParams; state: string; checks: number; post?: string }>();
  const facebook = fakeMeta();
  const t: FakeThreads = {
    facebook, log: [], posts: [], replies: [], part: 25, onRequest: () => undefined, now, slow: 0, numbers: {}, retired: [],
    scopes: ["threads_basic", "threads_content_publish", "threads_manage_insights", "threads_delete", "threads_read_replies", "threads_manage_replies"],
    keys: new Map([[LASTING, now() + 59 * DAY], [SHORT, now() + 3_600_000]]),
    profile: { views: [3, 4, 5], likes: 21, replies: 4, reposts: 2, quotes: 1, clicks: [6, 1], followers_count: 77 },
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      if (url.host !== "graph.threads.com") return facebook.fetch(input, init);
      const method = init.method ?? "GET";
      t.log.push(`${method} ${url.pathname}${url.searchParams.has("fields") ? `?fields=${url.searchParams.get("fields")}` : ""}`);
      const special = t.onRequest(method, url.pathname);
      if (special instanceof Error) throw special;
      return special ?? answer(url, method, new Headers(init.headers), init.body);
    }) as typeof fetch,
  };

  function answer(url: URL, method: string, headers: Headers, body: unknown): Response {
    const q = url.searchParams;
    // For a new key, the real service looks for the old one only in the address (seen on 24 December 2026).
    const renewing = /^\/(refresh_)?access_token$/.test(url.pathname);
    if (renewing && !q.has("access_token")) return metaError(452, "The access token or type of access token is invalid.");
    const key = renewing ? q.get("access_token")! : (headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const ends = t.keys.get(key);
    if (ends === undefined) return metaError(190, `Malformed access token ${key}`);
    if (ends <= t.now()) return metaError(190, "Error validating access token: Session has expired", {}, 401);
    const fresh = (): Response => {
      const token = `THAAnewKeyForTests${keys++}`;
      t.keys.set(token, t.now() + 60 * DAY);
      return Response.json({ access_token: token, token_type: "bearer", expires_in: 60 * 86_400 });
    };
    if (url.pathname === "/access_token") {
      if (t.noExchange) return metaError(t.noExchange.code, t.noExchange.message);
      if (q.get("grant_type") !== "th_exchange_token" || q.get("client_secret") !== SECRET) return metaError(1, "Error validating client secret.");
      return ends - t.now() > DAY ? metaError(452, "Session key invalid. This is not a short-lived token.") : fresh();
    }
    if (url.pathname === "/refresh_access_token") return q.get("grant_type") === "th_refresh_token" && ends - t.now() < 59.5 * DAY && ends - t.now() > DAY ? fresh() : metaError(100, "The access token cannot be refreshed");
    const [version, first = "", second] = url.pathname.slice(1).split("/");
    if (version !== "v1.0") return metaError(2500, "Unknown path components");
    const may = (scope: string) => t.scopes.includes(scope);
    const denied = () => metaError(10, "Application does not have permission for this action", {}, 403);
    const nothing = () => metaError(100, `Unsupported ${method.toLowerCase()} request. Object with ID '${first}' does not exist, cannot be loaded due to missing permissions, or does not support this operation`, { error_subcode: 33 });

    if (first === "debug_token") {
      const about = t.keys.get(q.get("input_token")!);
      return Response.json({ data: { type: "USER", application: "Posts of the kitchen", is_valid: about !== undefined, expires_at: Math.floor((about ?? 0) / 1000), scopes: t.scopes, user_id: THREADS_ME } });
    }
    if (first === "me") return Response.json({ id: THREADS_ME, username: "cornerkitchen" });

    if (method === "GET") {
      const wanted = q.get("metric")?.split(",") ?? [];
      if (first === THREADS_ME && second === "threads" && q.get("fields") !== "id") {
        return Response.json({ data: t.posts.toReversed().map((p) => ({ id: p.id, text: p.text, permalink: p.link, timestamp: p.at ?? "2026-12-23T10:00:00+0000", media_type: "TEXT_POST" })) });
      }
      if (second === "conversation" && t.posts.some((p) => p.id === first)) {
        if (!may("threads_read_replies")) return denied();
        const list = t.replies.filter((r) => r.post === first).sort((a, b) => a.at.localeCompare(b.at));
        const from = q.has("after") ? list.findIndex((r) => r.id === q.get("after")) + 1 : 0;
        const data = list.slice(from, from + t.part);
        // It does not say whether more follows, as in the examples of the documentation.
        return Response.json({ data: data.map((r) => ({ id: r.id, text: r.text, username: r.from || "cornerkitchen", permalink: `https://www.threads.com/@x/post/${r.id}`, timestamp: r.at, media_type: "TEXT_POST", is_reply_owned_by_me: !r.from, replied_to: { id: r.to } })), ...(data.length && { paging: { cursors: { before: data[0]!.id, after: data.at(-1)!.id } } }) });
      }
      if (first === THREADS_ME && second === "threads") return Response.json({ data: t.posts.slice(0, 1).map((p) => ({ id: p.id })) });
      if (first === THREADS_ME && second === "threads_insights") {
        if (!may("threads_manage_insights")) return denied();
        const known = ["views", "likes", "replies", "reposts", "quotes", "clicks", "followers_count"];
        if (wanted.some((w) => !known.includes(w) || t.retired.includes(w))) return metaError(100, "Param metric must be one of the known metrics");
        if (wanted.includes("followers_count") && q.has("since")) return metaError(100, "followers_count does not support since and until");
        if (!wanted.includes("followers_count") && Number(q.get("until")) - Number(q.get("since")) !== 28 * 86_400) return metaError(100, "This test expects 28 days");
        return Response.json({ data: wanted.map((name) => ({
          name, period: "day",
          ...(name === "views" ? { values: t.profile.views.map((value) => ({ value, end_time: "2026-12-20T08:00:00+0000" })) }
            : name === "clicks" ? { link_total_values: t.profile.clicks.map((value, i) => ({ value, link_url: `https://example.com/${i}` })) }
              : { total_value: { value: t.profile[name as "likes"] } }),
        })) });
      }
      const c = containers.get(first);
      if (c) {
        if (c.state === "IN_PROGRESS" && c.checks++ >= t.slow) c.state = "FINISHED";
        return Response.json({ id: first, status: c.state, ...(c.state === "ERROR" && { error_message: "UNKNOWN" }) });
      }
      const post = t.posts.find((p) => p.id === first);
      if (!post) return nothing();
      if (second === "insights") {
        if (!may("threads_manage_insights")) return denied();
        if (wanted.some((w) => !["views", "likes", "replies", "reposts", "quotes", "shares"].includes(w) || t.retired.includes(w))) return metaError(100, "Param metric must be one of the known metrics");
        return Response.json({ data: wanted.flatMap((name) => (t.numbers[first]?.[name] === undefined ? [] : [{ name, period: "lifetime", values: [{ value: t.numbers[first]![name] }] }])) });
      }
      return Response.json({ id: first, ...(q.get("fields") === "permalink" && { permalink: post.link }) });
    }

    if (method === "DELETE") {
      if (!may("threads_delete")) return denied();
      const i = t.posts.findIndex((p) => p.id === first);
      if (i < 0) return nothing();
      t.posts.splice(i, 1);
      return Response.json({ success: true, deleted_id: first });
    }

    // The documentation shows forms, so the pretend service takes nothing else.
    if (!(body instanceof URLSearchParams) || first !== THREADS_ME) return nothing();
    if (!may("threads_content_publish")) return denied();
    if (second === "threads") {
      const type = body.get("media_type");
      const child = body.get("is_carousel_item") === "true";
      if (type === "TEXT" ? !body.get("text") || child : type === "IMAGE" ? !/^https:\/\/scontent\.xx\.fbcdn\.net\/\d+\.jpg$/.test(body.get("image_url") ?? "") : type === "VIDEO" ? !facebook.hidden.has(/^https:\/\/video\.xx\.fbcdn\.net\/(\d+)\.mp4$/.exec(body.get("video_url") ?? "")?.[1] ?? "") : type !== "CAROUSEL") return metaError(100, "Invalid parameter");
      const poll = body.get("poll_attachment");
      if (poll !== null) {
        const answers = JSON.parse(poll) as Record<string, string>;
        if (type !== "TEXT" || Object.keys(answers).some((k, i) => k !== `option_${"abcd"[i]}`) || Object.keys(answers).length < 2 || Object.values(answers).some((a) => !a || a.length > 25)) return metaError(100, "Invalid poll");
      }
      if (body.has("topic_tag") && !/^[^.&]{1,50}$/.test(body.get("topic_tag")!)) return metaError(100, "Invalid topic tag");
      if (body.has("reply_control") && !["everyone", "accounts_you_follow", "mentioned_only", "parent_post_author_only", "followers_only"].includes(body.get("reply_control")!)) return metaError(100, "Invalid reply control");
      if (child && ["topic_tag", "reply_control", "enable_reply_approvals", "is_spoiler_media"].some((k) => body.has(k))) return metaError(100, "Not available for carousel items");
      if (type === "TEXT" && body.has("alt_text")) return metaError(100, "alt_text is not available for text posts");
      if (child && body.has("is_made_with_ai")) return metaError(100, "is_made_with_ai is not available for carousel items");
      const to = body.get("reply_to_id");
      if (to !== null && !may("threads_manage_replies")) return denied();
      if (to !== null && !t.replies.some((r) => r.id === to)) return metaError(100, `Object with ID '${to}' does not exist, cannot be loaded due to missing permissions, or does not support this operation`, { error_subcode: 33 });
      if ((body.get("text") ?? "").length > 500) return metaError(100, "Param text must be at most 500 characters long.");
      if (type === "CAROUSEL") {
        const children = body.get("children")!.split(",").map((id) => containers.get(id));
        if (children.length < 2 || children.length > 20 || children.some((c) => c?.state !== "FINISHED" || c.q.get("is_carousel_item") !== "true")) return metaError(100, "Invalid children");
      }
      const id = String(next++);
      containers.set(id, { q: body, state: "IN_PROGRESS", checks: 0 });
      return Response.json({ id });
    }
    if (second === "threads_publish") {
      const c = containers.get(body.get("creation_id") ?? "");
      if (c?.post) return Response.json({ id: c.post });
      if (c?.state !== "FINISHED") return metaError(24, "The requested resource does not exist", { error_subcode: 4279009 });
      const id = String(next++);
      const all = c.q.get("children")?.split(",").map((x) => containers.get(x)!.q) ?? (c.q.has("image_url") || c.q.has("video_url") ? [c.q] : []);
      c.state = "PUBLISHED";
      c.post = id;
      const to = t.replies.find((r) => r.id === c.q.get("reply_to_id"));
      if (to) {
        t.replies.push({ id, post: to.post, to: to.id, from: "", text: c.q.get("text") ?? "", at: new Date(t.now()).toISOString() });
        return Response.json({ id });
      }
      t.posts.push({ id, text: c.q.get("text") ?? "", ai: c.q.get("is_made_with_ai") === "true", link: `https://www.threads.com/@cornerkitchen/post/${id}`, pictures: all.map((p) => ({ from: p.get("image_url") ?? p.get("video_url")!, alt: p.get("alt_text") ?? undefined, ...(p.has("video_url") && { video: true as const }) })), more: Object.fromEntries(["topic_tag", "reply_control", "enable_reply_approvals", "is_spoiler_media", "poll_attachment"].filter((k) => c.q.has(k)).map((k) => [k, c.q.get(k)!])) });
      return Response.json({ id });
    }
    return nothing();
  }
  return Object.assign(t, { expire: (id: string, state: string) => { containers.get(id)!.state = state; } });
}
/** Lets a prepared post run out or fail. */
export const spoil = (t: FakeThreads, id: string, state: "EXPIRED" | "ERROR") => (t as unknown as { expire(id: string, state: string): void }).expire(id, state);

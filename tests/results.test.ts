import { expect, test, vi } from "vitest";
import { connectAccount, getAccount, removeAccount } from "../src/server/accounts.ts";
import { TOOLS } from "../src/server/agent.ts";
import { connector } from "../src/server/connectors/index.ts";
import { connectorCtx } from "../src/server/accounts.ts";
import type { Ctx } from "../src/server/context.ts";
import { one, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addMedia } from "../src/server/media.ts";
import { deletePost, getPost } from "../src/server/posts.ts";
import { enterNumbers, merge, Results, resultsForAi, resultsView } from "../src/server/results.ts";
import { writePost } from "../src/server/write.ts";
import { WATCH_DAYS } from "../src/shared/results.ts";
import { type Call, fakeFetch, later, PNG, testApp } from "./helpers/app.ts";
import { fakeMeta, metaError, pageKey } from "./helpers/fake-meta.ts";
import { serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";

/** Asks one connector about posts, with the answers of `answer`. */
async function ask(network: string, creds: Record<string, string>, ids: string[], answer: (c: Call) => unknown) {
  const net = fakeFetch(answer);
  const c = connector(testApp(), network)!;
  return { readings: await c.numbers!(connectorCtx(testApp({ fetch: net.fetch }), c, creds), ids), calls: net.calls };
}
const status = (code: number, body: unknown = {}) => Response.json(body, { status: code });

test("Bluesky: many posts in one question, without logging in, and deleted ones are noticed", async () => {
  const ids = ["at://did:plc:a/app.bsky.feed.post/1", "at://did:plc:a/app.bsky.feed.post/2"];
  const { readings, calls } = await ask("bluesky", { handle: "shop.bsky.social", password: "app-pass-word" }, ids, () => ({ posts: [{ uri: ids[1], likeCount: 7, replyCount: 2, repostCount: 3, quoteCount: 1, bookmarkCount: 4 }] }));
  expect(readings).toEqual([{ numbers: {}, gone: true }, { numbers: { likes: 7, comments: 2, shares: 4, saves: 4, reposts: 3, quotes: 1 } }]);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url.host).toBe("public.api.bsky.app");
  expect(calls[0]!.url.searchParams.getAll("uris")).toEqual(ids);
  expect(calls[0]!.headers.has("authorization")).toBe(false);
});

test("Mastodon and Pixelfed: first without the key, then with it", async () => {
  const creds = { server: "https://social.example", token: "secret-token" };
  const post = { favourites_count: 5, replies_count: 1, reblogs_count: 2, quotes_count: 1 };
  const open = await ask("mastodon", creds, ["9"], () => post);
  expect(open.readings).toEqual([{ numbers: { likes: 5, comments: 1, shares: 3, reposts: 2, quotes: 1 } }]);
  expect(open.calls[0]!.headers.has("authorization")).toBe(false);
  const locked = await ask("pixelfed", creds, ["9"], (c) => (c.headers.has("authorization") ? { favourites_count: 5, replies_count: 1, reblogs_count: 2 } : status(401)));
  expect(locked.readings).toEqual([{ numbers: { likes: 5, comments: 1, shares: 2, reposts: 2 } }]);
  expect((await ask("mastodon", creds, ["9"], (c) => status(c.headers.has("authorization") ? 403 : 401))).readings[0]).toMatchObject({ numbers: {}, note: expect.stringContaining("read:statuses") });
  expect((await ask("mastodon", creds, ["9"], () => status(404))).readings).toEqual([{ numbers: {}, gone: true }]);
});

test("Discord, Slack and WordPress", async () => {
  const discord = (answer: (c: Call) => unknown) => ask("discord", { webhook: HOOK }, ["55"], answer);
  const read = await discord(() => ({ id: "55", reactions: [{ count: 3, emoji: { id: null, name: "🎉" } }, { count: 2, emoji: { id: "9", name: "shop" } }, { count: 1 }] }));
  expect(read.readings).toEqual([{ numbers: { likes: 6, "emoji:🎉": 3, "emoji::shop:": 2 } }]);
  expect(read.calls[0]!.url.pathname).toBe("/api/v10/webhooks/1/secret-hook/messages/55");
  expect((await discord(() => ({ id: "55" }))).readings).toEqual([{ numbers: { likes: 0 } }]);
  expect((await discord(() => status(404, { code: 10008 }))).readings).toEqual([{ numbers: {}, gone: true }]);
  await expect(discord(() => status(404, { code: 10015 }))).rejects.toThrow(/webhook was deleted/);

  const slack = (id: string, body: unknown) => ask("slack", { token: "xoxb-secret", channel: "C1" }, [id], () => body);
  const s = await slack("171.002", { ok: true, type: "message", message: { reactions: [{ name: "tada", count: 4 }], reply_count: 2 } });
  expect(s.readings).toEqual([{ numbers: { likes: 4, "emoji::tada:": 4, comments: 2 } }]);
  expect(s.calls[0]!.url.search).toBe("?channel=C1&timestamp=171.002&full=true");
  expect((await slack("171.002", { ok: false, error: "missing_scope" })).readings[0]!.note).toContain("reactions:read");
  expect((await slack("171.002", { ok: false, error: "message_not_found" })).readings[0]!.gone).toBe(true);
  const files = await slack("F0123", {});
  expect(files.calls).toHaveLength(0);
  expect(files.readings[0]!.note).toMatch(/files/);

  const wp = await ask("wordpress", { site: "https://shop.example", user: "u", password: "app pass" }, ["12"], () => Response.json([], { headers: { "x-wp-total": "6" } }));
  expect(wp.readings).toEqual([{ numbers: { comments: 6 } }]);
  expect(wp.calls[0]!.url.search).toBe("?rest_route=/wp/v2/comments&post=12&per_page=1");
});

test("Facebook and Instagram: all numbers, and what is left when permissions are missing", async () => {
  const meta = fakeMeta();
  meta.facebook.push({ id: "111_5", message: "Hi", photos: [] }, { id: "77", message: "Video", photos: [], video: 9 });
  meta.instagram.push({ id: "88", ai: false, items: [] });
  meta.numbers = { "111_5": { likes: 10, comments: 2, views: 900, clicks: 6 }, "77": { likes: 4, comments: 1, views: 300 }, "88": { likes: 30, comments: 5, views: 1200, shares: 3, saves: 8 } };
  const read = async (network: string, id: string) => {
    const c = connector(testApp(), network)!;
    const creds = { page: "111", token: pageKey("111"), account: "17841400000000111" };
    return (await c.numbers!(connectorCtx(testApp({ fetch: meta.fetch }), c, creds), [id]))[0]!;
  };
  // No "shares" in the answer means that there are none.
  expect(await read("facebook", "111_5")).toEqual({ numbers: { views: 900, likes: 10, comments: 2, shares: 0, clicks: 6 }, note: undefined });
  expect((await read("facebook", "77")).numbers).toEqual({ views: 300, likes: 4, comments: 1, shares: undefined, clicks: undefined });
  expect((await read("instagram", "88")).numbers).toEqual({ views: 1200, likes: 30, comments: 5, shares: 3, saves: 8 });
  // Meta words a deleted post like a missing permission.
  for (const [network, id] of [["facebook", "111_404"], ["facebook", "404"], ["instagram", "404"]] as const) expect(await read(network, id)).toEqual({ numbers: {}, gone: true });
  meta.numbers["111_5"]!.views = undefined;
  expect((await read("facebook", "111_5")).note).toMatch(/100 likes/);

  meta.scopes = meta.scopes.filter((s) => !["read_insights", "instagram_manage_insights", "pages_read_user_content"].includes(s));
  const fb = await read("facebook", "111_5");
  expect(fb).toMatchObject({ numbers: { likes: 10, shares: 0 }, note: expect.stringContaining("read_insights and pages_read_user_content") });
  expect(fb.numbers.comments).toBeUndefined();
  expect(await read("instagram", "88")).toMatchObject({ numbers: { likes: 30, comments: 5 }, note: expect.stringContaining("instagram_manage_insights") });
  meta.scopes = meta.scopes.filter((s) => s !== "pages_read_engagement");
  await expect(read("facebook", "111_404")).rejects.toThrow(/has no permission.*Access' feature\.$/);
  // Meta retires numbers from time to time. The others still arrive.
  meta.onRequest = (_, path) => (path.endsWith("/insights") ? metaError(100, "(#100) The value must be a valid insights metric") : undefined);
  expect((await read("instagram", "88")).numbers).toMatchObject({ likes: 30, comments: 5 });
  meta.onRequest = () => metaError(190, "Session has expired");
  await expect(read("instagram", "88")).rejects.toMatchObject({ login: true });
});

test("Facebook: every number of a post, a video, a reel and the Page", async () => {
  const meta = fakeMeta();
  const c = connector(testApp(), "facebook")!;
  const cx = connectorCtx(testApp({ fetch: meta.fetch }), c, { page: "111", token: pageKey("111") });
  meta.facebook.push({ id: "111_5", message: "Hi", photos: [] }, { id: "77", photos: [], video: 9 }, { id: "78", photos: [], video: 9 });
  meta.numbers = {
    "111_5": { likes: 6, comments: 2, shares: 1, views: 900, clicks: 6, more: { post_total_media_view_unique: 700, post_clicks_by_type: { "link clicks": 4, "other clicks": 2 }, post_reactions_by_type_total: { like: 3, love: 2, anger: 1 } } },
    "77": { likes: 4, comments: 1, reel: false, more: { total_video_views: 300, total_video_views_unique: 250, total_video_avg_time_watched: 8240, total_video_view_total_time: 2_472_000, total_video_complete_views: 90, total_video_reactions_by_type_total: { love: 4 } } },
    "78": { likes: 5, comments: 0, views: 1000, more: { post_video_avg_time_watched: 4000, fb_reels_replay_count: 70, post_video_followers: 3, post_video_likes_by_reaction_type: { REACTION_LIKE: 5 }, post_video_social_actions: { COMMENT: 0, SHARE: 9 } } },
    "111": { more: { page_media_view: 5000, page_total_media_view_unique: 3100, page_views_total: 120, page_daily_follows_unique: 14, page_daily_unfollows_unique: 2 } },
  };
  const read = async (id: string) => (await c.numbers!(cx, [id]))[0]!.numbers;
  expect(await read("111_5")).toEqual({ views: 900, viewers: 700, likes: 6, comments: 2, shares: 1, clicks: 6, "click:link clicks": 4, "click:other clicks": 2, "emoji:👍": 3, "emoji:❤️": 2, "emoji:😡": 1 });
  expect(await read("77")).toEqual({ views: 300, viewers: 250, likes: 4, comments: 1, watchAverage: 8.2, watchTotal: 2472, finished: 90, "emoji:❤️": 4 });
  expect(await read("78")).toEqual({ views: 1000, likes: 5, comments: 0, shares: 9, follows: 3, watchAverage: 4, replays: 70, "emoji:👍": 5 });
  expect(await c.account!(cx)).toEqual({ now: { followers: 240, pageLikes: 231 }, recent: { views: 5000, viewers: 3100, profileVisits: 120, follows: 14, unfollows: 2 } });
  meta.numbers["111"]!.more = {};
  expect((await c.account!(cx)).note).toMatch(/100 likes/);
  meta.scopes = meta.scopes.filter((s) => s !== "read_insights");
  expect(await c.account!(cx)).toMatchObject({ now: { followers: 240 }, note: expect.stringContaining("read_insights") });
});

test("Instagram: every number of a picture, a reel and the profile", async () => {
  const meta = fakeMeta();
  const c = connector(testApp(), "instagram")!;
  const id = "17841400000000111";
  const cx = connectorCtx(testApp({ fetch: meta.fetch }), c, { page: "111", token: pageKey("111"), account: id });
  meta.instagram.push({ id: "88", ai: false, items: [] }, { id: "89", ai: false, items: [] });
  meta.numbers = {
    "88": { likes: 30, comments: 5, views: 1200, shares: 3, saves: 8, more: { viewers: 800, reach: 790, reposts: 1, total_interactions: 46, follows: 2, profile_visits: 11, profile_activity: 4, total_views: 1300 } },
    "89": { likes: 9, comments: 1, views: 400, shares: 0, saves: 0, reel: true, more: { ig_reels_avg_watch_time: 6120, ig_reels_video_view_total_time: 2_448_000, reels_skip_rate: 41.5 } },
    [id]: { more: { views: 9000, viewers: 4000, accounts_engaged: 310, profile_views: 77, website_clicks: 6 } },
  };
  const read = async (post: string) => (await c.numbers!(cx, [post]))[0]!.numbers;
  expect(await read("88")).toEqual({ views: 1200, viewers: 800, reach: 790, likes: 30, comments: 5, shares: 3, saves: 8, reposts: 1, interactions: 46, follows: 2, profileVisits: 11, profileActions: 4, allViews: 1300 });
  expect(await read("89")).toEqual({ views: 400, likes: 9, comments: 1, shares: 0, saves: 0, watchAverage: 6.1, watchTotal: 2448, skipRate: 41.5 });
  expect(await c.account!(cx)).toEqual({ now: { followers: 812, following: 90, posts: 45 }, recent: { views: 9000, viewers: 4000, engaged: 310, profileVisits: 77, websiteClicks: 6 } });
  // Each kind of post is asked only for what it has.
  expect(meta.asked).toHaveLength(3);
});

test("Meta retires numbers: the app finds out which, keeps the others and does not ask again that day", async () => {
  const meta = fakeMeta();
  const c = connector(testApp(), "instagram")!;
  const app = testApp({ fetch: meta.fetch });
  app.clock.now += 1000 * DAY;
  const cx = connectorCtx(app, c, { page: "111", token: pageKey("111"), account: "17841400000000111" });
  meta.instagram.push({ id: "88", ai: false, items: [] });
  meta.numbers = { "88": { likes: 30, comments: 5, views: 1200, shares: 3, saves: 8, more: { viewers: 800, follows: 2 } } };
  meta.retired = ["reach", "total_likes"];
  const read = async () => (await c.numbers!(cx, ["88"]))[0]!;
  const all = { views: 1200, viewers: 800, likes: 30, comments: 5, shares: 3, saves: 8, follows: 2 };
  expect((await read()).numbers).toEqual(all);
  expect(meta.asked.length).toBeLessThan(18);
  meta.asked.length = 0;
  expect((await read()).numbers).toEqual(all);
  expect(meta.asked).toHaveLength(1);
  expect(meta.asked[0]).not.toMatch(/reach|total_likes/);
  // A day later it looks again, in case the number is back.
  app.clock.now += 25 * HOUR;
  meta.retired = [];
  meta.asked.length = 0;
  await read();
  expect(meta.asked[0]).toMatch(/reach/);
  // One statistic that needs another permission must not look as if all of them did.
  meta.onRequest = () => undefined;
  const only = meta.fetch;
  const strict = testApp({ fetch: (async (input: string | URL, init?: RequestInit) => (String(input).includes("viewers") ? metaError(10, "(#10) Application does not have permission for this action") : only(input, init))) as typeof fetch });
  strict.clock.now = app.clock.now + 2 * DAY;
  const reading = (await c.numbers!(connectorCtx(strict, c, { page: "111", token: pageKey("111"), account: "17841400000000111" }), ["88"]))[0]!;
  expect(reading.note).toBeUndefined();
  expect(reading.numbers).toMatchObject({ views: 1200, saves: 8 });
});

test("followers of Bluesky, Mastodon, Telegram, Slack and WordPress", async () => {
  const account = async (network: string, creds: Record<string, string>, answer: (c: Call) => unknown) => {
    const net = fakeFetch(answer);
    const c = connector(testApp(), network)!;
    return { reading: await c.account!(connectorCtx(testApp({ fetch: net.fetch }), c, creds)), calls: net.calls };
  };
  const profile = { did: "did:plc:a", followersCount: 40, followsCount: 5, postsCount: 9 };
  const sky = await account("bluesky", { handle: "@shop.bsky.social", password: "app-pass-word" }, () => profile);
  expect(sky.reading).toEqual({ now: { followers: 40, following: 5, posts: 9 } });
  expect(sky.calls.map((c) => [c.url.host, c.url.searchParams.get("actor"), c.headers.has("authorization")])).toEqual([["public.api.bsky.app", "shop.bsky.social", false]]);
  // Nobody can look up an email address, and it should not travel in an address.
  const mail = await account("bluesky", { handle: "me@shop.example", password: "app-pass-word" }, (c) => (c.url.pathname.endsWith("createSession") ? { did: "did:plc:a", handle: "shop", accessJwt: "x" } : profile));
  expect(mail.calls.at(-1)!.url.searchParams.get("actor")).toBe("did:plc:a");
  const creds = { server: "https://social.example", token: "secret-token" };
  expect((await account("mastodon", creds, () => ({ acct: "shop", followers_count: 12, following_count: 3, statuses_count: 4 }))).reading).toEqual({ now: { followers: 12, following: 3, posts: 4 } });
  expect((await account("mastodon", creds, () => status(403))).reading).toMatchObject({ now: {}, note: expect.stringContaining("read:accounts") });
  const tg = await account("telegram", { token: "123:AA", chat: "@shop" }, () => ({ ok: true, result: 77 }));
  expect(tg.reading).toEqual({ now: { followers: 77 } });
  expect(tg.calls[0]!.url.pathname).toMatch(/getChatMemberCount$/);
  expect((await account("slack", { token: "xoxb-secret", channel: "C1" }, () => ({ ok: true, channel: { num_members: 18 } }))).reading).toEqual({ now: { followers: 18 } });
  expect((await account("slack", { token: "xoxb-secret", channel: "C1" }, () => ({ ok: false, error: "missing_scope" }))).reading.note).toContain("channels:read");
  const wp = await account("wordpress", { site: "https://shop.example", user: "u", password: "app pass" }, (c) => Response.json([], { headers: { "x-wp-total": c.url.search.includes("comments") ? "6" : "30" } }));
  expect(wp.reading).toEqual({ now: { posts: 30, comments: 6 } });
});

test("a missing number keeps its value, but reactions that were taken back disappear", () => {
  expect(merge({ views: 10, likes: 3, "emoji:🎉": 2, "emoji:👍": 1, clicks: 2, "click:link clicks": 2 }, { likes: 1, "emoji:👍": 1, comments: undefined })).toEqual({ views: 10, likes: 1, "emoji:👍": 1, clicks: 2, "click:link clicks": 2 });
});

/** Puts a post online without going through the publisher. */
function online(ctx: Ctx, o: { account: number | null; network?: string; at: number; text?: string; remote?: string | null; media?: number[]; likes?: number; hand?: boolean }): { post: number; target: number } {
  const post = run(ctx.db, "INSERT INTO posts (text, media, status, created_at, updated_at) VALUES (?, ?, 'finished', ?, ?)", o.text ?? "Hello", JSON.stringify(o.media ?? []), o.at, o.at).id;
  const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)", post, o.network ?? "discord", o.account, o.account === null ? 1 : 0, o.account === null ? "done" : "sent", o.remote === undefined ? `m${post}` : o.remote, o.at).id;
  if (o.likes !== undefined) run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, ?, ?, ?, ?)", target, JSON.stringify({ likes: o.likes }), ctx.now(), ctx.now() + DAY, o.hand ? 1 : 0);
  return { post, target };
}
async function discordApp(answer: (id: string, c: Call) => unknown = () => ({ reactions: [{ count: 1 }] })) {
  const net = fakeFetch((c) => (c.url.pathname.includes("/messages/") ? answer(c.url.pathname.split("/").pop()!, c) : { name: "Shop", guild_id: "g" }));
  const ctx = testApp({ fetch: net.fetch });
  const account = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  return { ctx, account, results: new Results(ctx), asked: () => net.calls.filter((c) => c.url.pathname.includes("/messages/")).length };
}
const result = (ctx: Ctx, post: number) => getPost(ctx, post).targets[0]!.result;

test("new posts are looked at often, old ones rarely, and after 90 days no more", async () => {
  let likes = 1;
  const { ctx, account, results, asked } = await discordApp(() => ({ reactions: [{ count: likes++ }] }));
  const { post } = online(ctx, { account, at: ctx.now() });
  await results.tick();
  expect(asked()).toBe(0);
  ctx.clock.now += HOUR;
  await Promise.all([results.tick(), results.tick()]);
  expect(asked()).toBe(1);
  expect(result(ctx, post)).toEqual({ numbers: { likes: 1 }, at: ctx.now(), byHand: false, gone: false, note: null });
  const start = ctx.now();
  const days = async (n: number) => { const before = asked(); const end = ctx.now() + n * DAY; while (ctx.now() < end) { ctx.clock.now += HOUR; await results.tick(); } return asked() - before; };
  expect(await days(1)).toBeGreaterThanOrEqual(11);
  expect(await days(10)).toBeLessThan(20);
  expect(await days(WATCH_DAYS - 11)).toBeLessThan(16);
  expect(await days(5)).toBe(0);
  expect(ctx.now() - start).toBeGreaterThan(WATCH_DAYS * DAY);
  await results.checkNow();
  expect(await days(1)).toBe(0);
});

test("a deleted post keeps its last numbers, and a post deleted here while asking does no harm", async () => {
  let gone = false;
  const { ctx, account, results } = await discordApp((id) => {
    if (id === "bye") deletePost(ctx, second.post);
    return gone ? status(404, { code: 10008 }) : { reactions: [{ count: 8 }] };
  });
  const first = online(ctx, { account, at: ctx.now() - 2 * HOUR });
  const second = online(ctx, { account, at: ctx.now() - 3 * HOUR, remote: "bye" });
  expect(await results.checkNow()).toBe(0);
  expect(one(ctx.db, "SELECT COUNT(*) n FROM results")).toEqual({ n: 1 });
  gone = true;
  ctx.clock.now += HOUR;
  await results.checkNow();
  expect(result(ctx, first.post)).toMatchObject({ numbers: { likes: 8 }, gone: true });
});

test("a network that is down is left alone for a while, and one bad post does not hold up the others", async () => {
  let mode: "down" | "bad" | "slow" = "down";
  const { ctx, account, results, asked } = await discordApp((id) => (mode === "down" ? status(503) : mode === "slow" ? new Response("{}", { status: 429, headers: { "retry-after": "7200" } }) : id === "bad" ? status(400, { message: "no" }) : { reactions: [{ count: 2 }] }));
  const good = online(ctx, { account, at: ctx.now() - 5 * HOUR });
  const bad = online(ctx, { account, at: ctx.now() - 4 * HOUR, remote: "bad" });
  await results.tick();
  expect(asked()).toBe(1);
  expect(result(ctx, good.post)).toMatchObject({ at: null, note: expect.stringContaining("problem on its side") });
  await results.tick();
  expect(asked()).toBe(1);
  mode = "bad";
  ctx.clock.now += HOUR;
  await results.tick();
  expect(result(ctx, good.post)).toMatchObject({ numbers: { likes: 2 }, note: null });
  expect(result(ctx, bad.post)!.note).toMatch(/rejected/);
  mode = "slow";
  ctx.clock.now += 2 * HOUR;
  await results.tick();
  const before = asked();
  ctx.clock.now += 1.5 * HOUR;
  await results.tick();
  expect(asked()).toBe(before);
  expect(await results.checkNow()).toBe(2);
  // Old numbers stay on the screen meanwhile.
  expect(result(ctx, good.post)).toMatchObject({ numbers: { likes: 2 }, note: expect.stringContaining("slow down") });
});

test("a dead key shows up in Channels, once for all posts", async () => {
  const meta = fakeMeta();
  const ctx = testApp({ fetch: meta.fetch });
  const { id } = await connectAccount(ctx, "facebook", { page: "111", token: pageKey("111") });
  for (let i = 0; i < 3; i++) online(ctx, { account: id, network: "facebook", at: ctx.now() - 2 * HOUR, remote: `111_${i}` });
  meta.onRequest = () => metaError(190, "Session has expired");
  meta.log.length = 0;
  await new Results(ctx).tick();
  expect(meta.log).toHaveLength(1);
  expect(getAccount(ctx, id)).toMatchObject({ status: "error", lastError: expect.stringContaining("connect again") });
});

test("the owner types in what no program may read, and the app then leaves it alone", async () => {
  const { ctx, account, results, asked } = await discordApp();
  const hand = online(ctx, { account: null, network: "tiktok", at: ctx.now() - 5 * HOUR });
  expect(getPost(ctx, hand.post).targets[0]).toMatchObject({ automatic: false, result: null });
  enterNumbers(ctx, hand.target, { views: 500, likes: 20 });
  expect(result(ctx, hand.post)).toEqual({ numbers: { views: 500, likes: 20 }, at: ctx.now(), byHand: true, gone: false, note: null });
  enterNumbers(ctx, hand.target, null);
  expect(result(ctx, hand.post)).toBeNull();
  const auto = online(ctx, { account, at: ctx.now() - 5 * HOUR });
  await results.checkNow();
  expect(asked()).toBe(1);
  expect(() => enterNumbers(ctx, auto.target, { likes: 1_000_000 })).toThrow(/reads these numbers/);
  run(ctx.db, "UPDATE post_targets SET status = 'failed' WHERE id = ?", hand.target);
  expect(() => enterNumbers(ctx, hand.target, { likes: 1 })).toThrow(/not online/);
  // After disconnecting, the numbers stay.
  removeAccount(ctx, account);
  expect(getPost(ctx, auto.post).targets[0]).toMatchObject({ automatic: false, result: { numbers: { likes: 1 } } });
});

test("what works: every post is compared with its own channel, and small samples say nothing", async () => {
  const { ctx, account } = await discordApp();
  const other = (await connectAccount(ctx, "discord", { webhook: HOOK.replace("/1/", "/2/") })).id;
  const day = (n: number, time: string) => Date.parse(`2026-12-${String(n).padStart(2, "0")}T${time}:00Z`);
  for (let i = 0; i < 4; i++) online(ctx, { account, at: day(1 + i, "09:00"), likes: 10 });
  expect(resultsView(ctx, 30).works).toEqual({ ready: false, most: 4, groups: [] });
  expect(resultsForAi(ctx, 30)).toMatchObject({ what_works_in_90_days: null, best_posts: [], note: expect.stringContaining("too little") });
  const png = await addMedia(ctx, "a.png", PNG);
  // The small channel gets a tenth of the likes. Its evenings are just as good.
  for (let i = 0; i < 4; i++) online(ctx, { account, at: day(1 + i, "19:00"), likes: 30, media: [png.id], text: `Evening ${i}` });
  for (let i = 0; i < 3; i++) { online(ctx, { account: other, at: day(8 + i, "09:00"), likes: 1 }); online(ctx, { account: other, at: day(8 + i, "19:00"), likes: 3, media: [png.id] }); }
  // Too new to count, and a post without numbers.
  online(ctx, { account, at: ctx.now() - DAY, likes: 0 });
  online(ctx, { account, at: day(12, "09:00") });
  const v = resultsView(ctx, 30);
  expect(v).toMatchObject({ posts: 16, totals: [{ metric: "likes", sum: 172, posts: 15 }], works: { ready: true, most: 8 } });
  const [time, , kind] = [v.works.groups.find((g) => g.title === "Time of day")!, 0, v.works.groups.find((g) => g.title === "Kind of post")!];
  expect(time.items.map((i) => [i.label, i.posts, +i.change.toFixed(2)])).toEqual([["Morning, 5 to 11", 7, -0.5], ["Evening, 18 to 22", 7, 0.5]]);
  expect(kind.items.map((i) => i.label)).toEqual(["Text only", "With a picture"]);
  expect(v.channels.map((c) => [c.posts, c.counted, c.responses])).toEqual([[10, 9, 160], [6, 6, 12]]);
  expect(resultsView(ctx, 7).posts).toBe(1);
  const ai = JSON.stringify(resultsForAi(ctx, 90));
  expect(ai).toContain("Evening, 18 to 22: +50% (7 posts)");
  expect(ai).toMatch(/Evening \d/);
});

test("the assistant can look at results but change nothing, and the writer learns from the best posts", async () => {
  const server = await serve(async (_, res) => streamAnswer(res, { text: JSON.stringify({ title: "", text: "New", versions: [] }) }));
  later(() => server.close());
  const { ctx, account } = await discordApp();
  const llm = new Llm(ctx);
  llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto" });
  const system = async () => { await writePost(ctx, llm, { brief: "Soup", targets: [{ network: "discord", accountId: account }], hasMedia: false }); return JSON.stringify(JSON.parse(server.requests.at(-1)!.body).messages); };
  expect(await system()).not.toContain("what_worked");
  for (let i = 0; i < 6; i++) online(ctx, { account, at: ctx.now() - (i + 3) * DAY, likes: i === 2 ? 50 : 5, text: i === 2 ? "Our soup won the market" : `Plain ${i}` });
  const told = await system();
  expect(told).toContain("Our soup won the market");
  expect(told).not.toContain("Plain 1");
  const tool = TOOLS.find((t) => t.name === "read_results")!;
  const out = await tool.run({ days: 30 }, ctx, new AbortController().signal, 0);
  expect(out.content).toMatchObject({ posts_online: 6, totals: { likes: { sum: 75, from_posts: 6 } } });
});

test("followers: read four times a day, one line for each day, and the growth in the chosen time", async () => {
  let followers = 100;
  let down = false;
  const net = fakeFetch((c) => (down ? status(503) : c.url.pathname.endsWith("getProfile") ? { followersCount: followers, followsCount: 5, postsCount: 9 } : { did: "did:plc:a", handle: "shop.bsky.social", accessJwt: "x" }));
  const ctx = testApp({ fetch: net.fetch });
  const { id } = await connectAccount(ctx, "bluesky", { handle: "shop.bsky.social", password: "app-pass-word" });
  const results = new Results(ctx);
  const asked = () => net.calls.filter((c) => c.url.pathname.endsWith("getProfile")).length;
  const view = (days: number) => resultsView(ctx, days).channels.find((c) => c.key === `bluesky/${id}`)!.account!;
  await results.tick();
  // The channel is listed although nothing was posted there.
  expect(view(30)).toMatchObject({ at: ctx.now(), note: null, now: [{ key: "followers", name: "Followers", value: 100, change: null }, { key: "following", value: 5 }, { key: "posts", value: 9 }] });
  for (let h = 0; h < 24 * 20; h++) { ctx.clock.now += HOUR; if (h % 24 === 0) followers += 2; await results.tick(); }
  expect(asked()).toBeLessThanOrEqual(1 + 4 * 20);
  expect(asked()).toBeGreaterThan(60);
  expect(one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM account_numbers")!.n).toBeLessThanOrEqual(21);
  expect(view(30).now[0]).toMatchObject({ value: 140, change: 38 });
  expect(view(7).now[0]!.change).toBeLessThan(20);
  expect(JSON.stringify(resultsForAi(ctx, 30))).toContain('"followers":140,"new_followers_in_this_time":38');
  down = true;
  ctx.clock.now += HOUR;
  expect(await results.checkNow()).toBe(1);
  expect(view(30)).toMatchObject({ now: [{ value: 140 }, {}, {}], note: expect.stringContaining("tries again later") });
  const before = asked();
  await results.tick();
  expect(asked()).toBe(before);
  removeAccount(ctx, id);
  expect(one(ctx.db, "SELECT COUNT(*) n FROM account_numbers")).toEqual({ n: 0 });
});

test("a channel shows every number of its network, with sums only where they make sense", async () => {
  const meta = fakeMeta();
  const ctx = testApp({ fetch: meta.fetch });
  const { id } = await connectAccount(ctx, "instagram", { page: "111", token: pageKey("111"), account: "17841400000000111" });
  const post = (remote: string, text: string) => { meta.instagram.push({ id: remote, ai: false, items: [] }); return online(ctx, { account: id, network: "instagram", at: ctx.now() - 3 * DAY, remote, text }).post; };
  post("88", "First");
  const best = post("89", "Second");
  post("90", "A reel");
  meta.numbers = { "88": { likes: 10, comments: 0, views: 100, more: { viewers: 80 } }, "89": { likes: 30, comments: 2, views: 300, more: { viewers: 200 } }, "90": { likes: 1, comments: 0, views: 100, reel: true, more: { reels_skip_rate: 50, ig_reels_avg_watch_time: 5000 } } };
  await new Results(ctx).checkNow();
  const c = resultsView(ctx, 7).channels[0]!;
  const of = (key: string) => c.metrics.find((m) => m.key === key);
  expect(c).toMatchObject({ key: `instagram/${id}`, posts: 3, counted: 3, views: 500, responses: 43 });
  expect(c.rate).toBeCloseTo(8.6);
  expect(of("views")).toMatchObject({ sum: 500, posts: 3, best: { postId: best, name: "Second", value: 300 } });
  // The same person may have seen both posts.
  expect(of("viewers")).toMatchObject({ sum: null, average: 140, posts: 2 });
  expect(of("watchAverage")).toMatchObject({ sum: null, average: 5, unit: "seconds", posts: 1, best: null });
  // What the network could tell, but has not told yet, is shown too.
  expect(of("allViewers")).toMatchObject({ sum: null, average: null, posts: 0 });
  expect(of("clicks")).toBeUndefined();
  expect(c.account!.now.map((n) => n.value)).toEqual([812, 90, 45]);

  const { ctx: other, account } = await discordApp(() => ({ reactions: [{ count: 2, emoji: { name: "👍" } }, { count: 5, emoji: { name: "🎉" } }] }));
  online(other, { account, at: other.now() - 2 * HOUR });
  enterNumbers(other, online(other, { account: null, network: "tiktok", at: other.now() - DAY }).target, { views: 50, likes: 5 });
  await new Results(other).checkNow();
  const [discord, tiktok] = resultsView(other, 7).channels;
  expect(discord!.metrics.map((m) => [m.name, m.sum])).toEqual([["Reactions", 7], ["🎉", 5], ["👍", 2]]);
  expect(discord).toMatchObject({ rate: null, account: null, silent: expect.stringContaining("no views") });
  expect(tiktok).toMatchObject({ key: "tiktok/", rate: 10, silent: expect.stringContaining("type them in") });
});

test("over the web: only for the signed-in owner, with checked input", async () => {
  const net = fakeFetch((c) => (c.url.pathname.includes("/messages/") ? { reactions: [{ count: 6 }] } : { name: "Shop", guild_id: "g" }));
  const s = site({}, net.fetch);
  expect((await s.call("GET", "/api/results")).status).toBe(401);
  await s.login();
  const account = (await s.call("POST", "/api/accounts", { network: "discord", fields: { webhook: HOOK } })).json.id as number;
  const auto = online(s.ctx, { account, at: s.ctx.now() - 60_000 });
  const hand = online(s.ctx, { account: null, network: "tiktok", at: s.ctx.now() - DAY });
  expect((await s.call("POST", "/api/results/check")).json).toEqual({ failed: 0 });
  expect((await s.call("PUT", `/api/targets/${hand.target}/numbers`, { views: 70 })).status).toBe(200);
  expect((await s.call("PUT", `/api/targets/${hand.target}/numbers`, { views: -1 })).status).toBe(400);
  expect((await s.call("PUT", `/api/targets/${auto.target}/numbers`, { views: 1 })).status).toBe(409);
  const view = (await s.call("GET", "/api/results?days=7")).json;
  expect(view).toMatchObject({ days: 7, posts: 2, totals: [{ metric: "views", sum: 70, posts: 1 }, { metric: "likes", sum: 6, posts: 1 }], lastAt: s.ctx.now() });
  expect(view.rows).toHaveLength(2);
  expect((await s.call("GET", "/api/results?days=abc")).json.days).toBe(30);
});

test("a problem inside one channel does not stop the app", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const { ctx, account, results } = await discordApp(() => { throw new RangeError("odd"); });
  const { post } = online(ctx, { account, at: ctx.now() - 2 * HOUR });
  await results.tick();
  expect(result(ctx, post)?.at).toBeNull();
  quiet.mockRestore();
});

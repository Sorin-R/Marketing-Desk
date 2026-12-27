import { expect, test } from "vitest";
import { accountCredentials, connectAccount, connectorCtx, getAccount, listAccounts, recheckAccount, removeAccount } from "../src/server/accounts.ts";
import { connector } from "../src/server/connectors/index.ts";
import type { ConnectorCtx, MediaFile } from "../src/server/connectors/types.ts";
import { all, one } from "../src/server/db.ts";
import { Keys } from "../src/server/keys.ts";
import { addMedia } from "../src/server/media.ts";
import { Online } from "../src/server/online.ts";
import { approvePost, createPost, decideTarget, getPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { Results, resultsView } from "../src/server/results.ts";
import { findProblems, textLength } from "../src/shared/limits.ts";
import type { Options } from "../src/shared/options.ts";
import { testApp } from "./helpers/app.ts";
import { metaError, pageKey } from "./helpers/fake-meta.ts";
import { type FakeThreads, fakeThreads, LASTING, SECRET, SHORT, spoil, THREADS_ME } from "./helpers/fake-threads.ts";

const DAY = 86_400_000;
const jpeg = (width: number, height: number, seed = 0) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, seed, 0xff, 0xd9]);
const picture = (seed = 0, more: Partial<MediaFile> = {}): MediaFile => ({ name: "soup.jpg", mime: "image/jpeg", size: 24, alt: "A bowl of soup", mark: `soup-${seed}`, read: async () => jpeg(1000, 1000, seed), ...more });
const PAGE = { page: "111", token: pageKey("111") };

/** An app whose Threads and Facebook are pretend ones, on the clock of the test. */
function world() {
  let net!: FakeThreads;
  const ctx = testApp({ fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch });
  net = fakeThreads(() => ctx.clock.now);
  const connect = (token = LASTING, secret = "") => connectAccount(ctx, "threads", { token, secret });
  const send = async (text: string, mediaIds: number[] = []) => {
    const p = createPost(ctx, { title: "", campaign: "", text, mediaIds, targets: [{ network: "threads", accountId: listAccounts(ctx).find((a) => a.network === "threads")!.id }], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    await new Publisher(ctx).tick();
    return getPost(ctx, p.id);
  };
  return { ctx, net, connect, send };
}
/** The connector alone, with a Facebook Page beside it. */
async function direct(extra: Partial<ConnectorCtx> = {}) {
  const { ctx, net } = world();
  await connectAccount(ctx, "facebook", PAGE);
  const c = connector(ctx, "threads")!;
  const waits: number[] = [];
  const cx = connectorCtx(ctx, c, { account: THREADS_ME, token: LASTING, until: "0" }, { sleep: async (ms) => void waits.push(ms), ...extra });
  return { ctx, net, cx, waits, publish: (text: string, media: MediaFile[] = [], options: Options = {}) => c.publish(cx, { title: "", text, media, options }) };
}

test("text, one picture, and a group of pictures", async () => {
  const { net, publish } = await direct();
  const sent = await publish("Soup today: https://example.com #soup");
  expect(sent).toEqual({ id: net.posts[0]!.id, url: net.posts[0]!.link });
  expect(net.posts[0]).toMatchObject({ text: "Soup today: https://example.com #soup", ai: false, pictures: [] });

  await publish("One", [picture(0, { ai: true })]);
  expect(net.posts[1]).toMatchObject({ text: "One", ai: true, pictures: [{ from: expect.stringMatching(/^https:\/\/scontent/), alt: "A bowl of soup" }] });
  await publish("", [picture(1), picture(2, { alt: "", ai: true }), picture(3)]);
  expect(net.posts[2]).toMatchObject({ text: "", ai: true, pictures: [{ alt: "A bowl of soup" }, { alt: undefined }, {}] });
  expect(new Set(net.posts[2]!.pictures.map((p) => p.from)).size).toBe(3);
  // The pictures are only hidden on the Page, and no key appears in an address.
  expect(net.facebook.facebook).toEqual([]);
  expect([...net.log, ...net.facebook.log].join(" ")).not.toMatch(/THAA|EAA/);
});

test("a topic, who may answer, a poll, and videos over the Page", async () => {
  const { net, waits, publish } = await direct();
  await publish("Which soup?", [], { topic: "Small business", replies: "followers_only", check: true, poll: ["Onion", "Leek", "Pea"] });
  expect(net.posts[0]!.more).toEqual({ topic_tag: "Small business", reply_control: "followers_only", enable_reply_approvals: "true", poll_attachment: JSON.stringify({ option_a: "Onion", option_b: "Leek", option_c: "Pea" }) });
  await publish("Plain", [], { replies: "everyone" });
  expect(net.posts[1]!.more).toEqual({});

  const video = picture(9, { name: "soup.mp4", mime: "video/mp4", read: async () => Buffer.alloc(500, 7) });
  net.facebook.slow = 2;
  const sent = await publish("Film", [video], { hidden: true });
  expect(net.posts[2]).toMatchObject({ pictures: [{ video: true }], more: { is_spoiler_media: "true" } });
  expect(waits.length).toBeGreaterThan(1);
  // The hidden copy on the Page is gone again.
  expect(net.facebook.hidden.size).toBe(0);
  expect(net.facebook.facebook).toEqual([]);
  expect(sent.note).toBeUndefined();

  net.facebook.onRequest = (method) => (method === "DELETE" ? metaError(10, "no") : undefined);
  const mixed = await publish("Both", [picture(), video]);
  expect(net.posts[3]!.pictures).toMatchObject([{ alt: "A bowl of soup" }, { video: true }]);
  expect(mixed.note).toMatch(/A hidden copy of the video is still on your Facebook Page/);
});

test("waits while Threads prepares a picture, gives up in time, and goes on where it stopped", async () => {
  const { net, waits, publish } = await direct();
  net.slow = 3;
  await publish("Soup", [picture()]);
  expect(waits).toEqual([2000, 4000, 8000]);
  net.slow = 100;
  waits.length = 0;
  await expect(publish("Slow", [picture(1)])).rejects.toMatchObject({ kind: "retry", message: expect.stringContaining("still preparing") });
  expect(waits.reduce((a, b) => a + b)).toBeLessThanOrEqual(120_000);
  net.slow = 0;
  const made = () => net.log.filter((l) => l.startsWith("POST") && l.endsWith("/threads")).length;
  const before = made();
  await publish("Slow", [picture(1)]);
  expect(made()).toBe(before);
  expect(net.posts.map((p) => p.text)).toEqual(["Soup", "Slow"]);
});

test("a lost answer never makes a second post, not even days later", async () => {
  const { ctx, net, publish } = await direct();
  let lost = false;
  net.onRequest = (_, path) => {
    if (!path.endsWith("/threads_publish") || lost) return undefined;
    lost = true;
    // Threads published it, but the connection broke before it could say so.
    void net.fetch(`https://graph.threads.com${path}`, { method: "POST", headers: { authorization: `Bearer ${LASTING}` }, body: new URLSearchParams({ creation_id: "5000" }) });
    return new TypeError("fetch failed");
  };
  await expect(publish("Soup")).rejects.toMatchObject({ kind: "retry" });
  expect(net.posts).toHaveLength(1);
  ctx.clock.now += 3 * DAY;
  expect(await publish("Soup")).toEqual({ id: net.posts[0]!.id, url: net.posts[0]!.link });
  expect(net.posts).toHaveLength(1);
});

test("a prepared post that ran out or failed is made afresh", async () => {
  const { net, cx, publish } = await direct();
  net.onRequest = (_, path) => (path.endsWith("/threads_publish") ? metaError(2, "Service temporarily unavailable", {}, 500) : undefined);
  await expect(publish("Soup")).rejects.toMatchObject({ kind: "retry" });
  const first = (cx.state.container as { id: string }).id;
  net.onRequest = () => undefined;
  spoil(net, first, "EXPIRED");
  await publish("Soup");
  expect(net.posts).toHaveLength(1);
  expect((cx.state.container as { id: string }).id).not.toBe(first);

  net.onRequest = (method, path) => (method === "GET" && /\/5\d+$/.test(path) ? Response.json({ status: "ERROR", error_message: "UNKNOWN" }) : undefined);
  await expect(publish("Stew")).rejects.toMatchObject({ kind: "retry", message: "Threads could not prepare the post." });
  expect(cx.state.container).toBeUndefined();
});

test("limits: emojis count by their bytes, and at most five links", () => {
  const limits = connector(testApp(), "threads")!.limits;
  const problems = (text: string) => findProblems("Threads", limits, { title: "", text, media: [] });
  expect(textLength("Ciorbă 🍲", limits)).toBe(7 + 4);
  expect(textLength("👨‍👩‍👧", limits)).toBe(18);
  expect(problems("ă".repeat(500))).toEqual([]);
  expect(problems("a".repeat(497) + "🍲")).toEqual(["Threads: the text is 1 characters too long (limit 500)."]);
  const links = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/${i}`).join(" ");
  expect(problems(`${links(5)} and again https://example.com/1, www.example.com`)).toEqual(["Threads: at most 5 links. The text has 6."]);
  expect(problems(`${links(5)} (https://example.com/0).`)).toEqual([]);
});

test("connecting: a lasting key is kept, a key for an hour is exchanged, and the secret is forgotten", async () => {
  const { ctx, net, connect } = world();
  const a = await connect();
  expect(a).toMatchObject({ label: "@cornerkitchen", status: "ok", note: null });
  expect(accountCredentials(ctx, a.id)).toEqual({ account: THREADS_ME, token: LASTING, until: String(Math.floor((ctx.clock.now + 59 * DAY) / 1000) * 1000) });

  await expect(connect(SHORT)).rejects.toThrow(/only an hour.*app secret/);
  await expect(connect(SHORT, "the-secret-of-the-meta-app")).rejects.toThrow(/Threads app secret, not.*Threads said: Error validating client secret/);
  // Another refusal is told as it is, and not blamed on the secret.
  net.noExchange = { code: 452, message: `Session key invalid for ${SECRET}` };
  const other = await connect(SHORT, SECRET).catch((e: Error) => e.message);
  expect(other).toBe("The access token works, but Threads did not give a lasting one for it. Threads said: Session key invalid for [hidden] (number 452)");
  net.noExchange = undefined;
  const again = await connect(SHORT, SECRET);
  expect(again.id).toBe(a.id);
  expect(accountCredentials(ctx, a.id)).toEqual({ account: THREADS_ME, token: "THAAnewKeyForTests10", until: String(ctx.clock.now + 60 * DAY) });
  const stored = JSON.stringify([all(ctx.db, "SELECT * FROM accounts"), all(ctx.db, "SELECT * FROM audit"), listAccounts(ctx)]);
  for (const secret of [SECRET, "THAA"]) expect(stored).not.toContain(secret);

  const wrong = await connect("THAAsomethingElse").catch((e: Error) => e.message);
  expect(wrong).toMatch(/does not accept this access token/);
  expect(wrong).not.toContain("THAA");
  expect(net.posts).toEqual([]);
});

test("connecting: missing permissions are named", async () => {
  const { ctx, net, connect } = world();
  net.scopes = ["threads_basic"];
  await expect(connect()).rejects.toThrow(/may not post.*threads_content_publish/);
  net.scopes = ["threads_basic", "threads_content_publish"];
  const a = await connect();
  expect(a).toMatchObject({ status: "ok", note: expect.stringMatching(/^Posting works.*threads_manage_insights.*threads_delete.*threads_read_replies.*threads_manage_replies.*Connect again/) });
  // The owner can have several Meta apps, so the app names the one that the key is from.
  expect(a.note).toContain("your Meta app “Posts of the kitchen”");
  net.scopes.push("threads_manage_insights", "threads_delete", "threads_read_replies", "threads_manage_replies");
  expect((await recheckAccount(ctx, a.id)).note).toBeNull();
});

test("the key renews itself, and a connection made in the meantime wins", async () => {
  const { ctx, net, connect } = world();
  const { id } = await connect();
  const keys = new Keys(ctx);
  const token = () => accountCredentials(ctx, id).token;
  await keys.tick();
  expect(token()).toBe(LASTING);
  // Every ten days or so, for a year.
  const seen = new Set<string>();
  for (let day = 0; day < 365; day += 5) {
    ctx.clock.now += 5 * DAY;
    await keys.tick();
    seen.add(token()!);
  }
  expect(seen.size).toBeGreaterThan(20);
  expect(seen.size).toBeLessThan(40);
  expect(getAccount(ctx, id)).toMatchObject({ status: "ok", lastError: null });
  expect(await recheckAccount(ctx, id)).toMatchObject({ status: "ok" });

  ctx.clock.now += 20 * DAY;
  net.keys.set("THAAtypedByTheOwner", ctx.clock.now + 60 * DAY);
  let typed: Promise<unknown> | undefined;
  net.onRequest = (_, path) => {
    if (path === "/refresh_access_token" && !typed) typed = connect("THAAtypedByTheOwner");
    return undefined;
  };
  const refresh = net.fetch;
  net.fetch = (async (input: string | URL, init?: RequestInit) => {
    const reply = await refresh(input, init);
    if (String(input).includes("refresh_access_token")) await typed;
    return reply;
  }) as typeof fetch;
  await keys.tick();
  expect(token()).toBe("THAAtypedByTheOwner");
});

test("when renewing fails, the owner hears about it two weeks before the end, and at the end", async () => {
  const { ctx, net, connect } = world();
  const { id } = await connect();
  const keys = new Keys(ctx);
  net.onRequest = (_, path) => (path === "/refresh_access_token" ? metaError(2, "Service temporarily unavailable", {}, 500) : undefined);
  ctx.clock.now += 30 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)).toMatchObject({ status: "ok", lastError: null });
  ctx.clock.now += 20 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)).toMatchObject({ status: "ok", lastError: expect.stringMatching(/runs out in 9 days.*Connect again/) });
  net.onRequest = () => undefined;
  await keys.tick();
  expect(getAccount(ctx, id)!.lastError).toBeNull();
  // The computer was off for a long time.
  ctx.clock.now += 61 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)).toMatchObject({ status: "error", lastError: expect.stringMatching(/two months.*connect again/) });
});

test("pictures need a Facebook Page, and a dead Page key is not blamed on Threads", async () => {
  const { ctx, net, connect, send } = world();
  const a = await connect();
  const photo = await addMedia(ctx, "soup.jpg", jpeg(1000, 1000), { alt: "Soup" });
  expect(a.limits.noMedia).toMatch(/connect your Facebook Page/);
  await expect(send("With a picture", [photo.id])).rejects.toThrow(/Threads: for pictures, connect your Facebook Page too/);
  expect((await send("Only text")).targets[0]).toMatchObject({ status: "sent", remoteUrl: expect.stringContaining("threads.com") });

  const page = await connectAccount(ctx, "facebook", PAGE);
  expect(getAccount(ctx, a.id)!.limits.noMedia).toBeUndefined();
  expect((await send("With a picture", [photo.id])).targets[0]!.status).toBe("sent");
  expect(net.posts[1]!.pictures).toMatchObject([{ alt: "Soup" }]);

  const other = await addMedia(ctx, "stew.jpg", jpeg(900, 900, 5));
  net.facebook.onRequest = () => metaError(190, "Session has been invalidated", {}, 401);
  const failed = await send("Stew", [other.id]);
  expect(failed.targets[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/Facebook Page.*connect the Page again/) });
  expect([getAccount(ctx, a.id)!.status, getAccount(ctx, page.id)!.status]).toEqual(["ok", "error"]);
  net.facebook.onRequest = () => undefined;
  await connectAccount(ctx, "facebook", PAGE);
  decideTarget(ctx, failed.targets[0]!.id, "send");
  await new Publisher(ctx).tick();
  expect(getPost(ctx, failed.id).targets[0]!.status).toBe("sent");
});

test("the Instagram connection is enough for pictures, too", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  await connectAccount(ctx, "instagram", { account: "17841400000000111", ...PAGE });
  const photo = await addMedia(ctx, "soup.jpg", jpeg(1000, 1000));
  expect((await send("Soup", [photo.id])).targets[0]!.status).toBe("sent");
  expect([net.posts.length, net.facebook.instagram.length]).toEqual([1, 0]);
});

test("results of posts and of the profile", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  const p = await send("Soup");
  net.numbers[net.posts[0]!.id] = { views: 120, likes: 9, replies: 2, reposts: 3, quotes: 1, shares: 4 };
  ctx.clock.now += 2 * 3_600_000;
  const results = new Results(ctx);
  await results.tick();
  const numbers = () => JSON.parse(one<{ numbers: string }>(ctx.db, "SELECT numbers FROM results WHERE target_id = ?", p.targets[0]!.id)!.numbers);
  // "Shares" means the same as on every other network: everything that passed the post on.
  expect(numbers()).toEqual({ views: 120, likes: 9, comments: 2, reposts: 3, quotes: 1, shares: 8 });
  const daily = JSON.parse(one<{ numbers: string }>(ctx.db, "SELECT numbers FROM account_numbers")!.numbers);
  expect(daily).toEqual({ now: { followers: 77 }, recent: { profileVisits: 12, likes: 21, comments: 4, reposts: 2, quotes: 1, clicks: 7 } });

  // A number that Meta retires costs only that number.
  net.retired = ["shares"];
  net.numbers[net.posts[0]!.id]!.views = 150;
  ctx.clock.now += DAY;
  await results.tick();
  expect(numbers()).toMatchObject({ views: 150, shares: 4 });
  expect(JSON.stringify(resultsView(ctx, 7))).toContain("Replies");

  net.posts.length = 0;
  ctx.clock.now += DAY;
  await results.tick();
  expect(one(ctx.db, "SELECT gone FROM results")).toEqual({ gone: 1 });
});

test("without the permission for results, the app says which one is missing", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  await send("Soup");
  net.scopes = ["threads_basic", "threads_content_publish"];
  ctx.clock.now += 2 * 3_600_000;
  await new Results(ctx).tick();
  expect(one(ctx.db, "SELECT numbers, gone, note FROM results")).toEqual({ numbers: "{}", gone: 0, note: expect.stringContaining("threads_manage_insights") });
  expect(one<{ note: string }>(ctx.db, "SELECT numbers_note note FROM accounts")!.note).toContain("threads_manage_insights");
});

test("deleting works from the app, and editing only by hand", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  const online = new Online(ctx);
  const p = await send("Soup");
  const target = p.targets[0]!;
  expect(target.online).toMatchObject({ edit: { by: "hand", note: expect.stringContaining("short time") }, remove: { by: "app" } });

  net.scopes = net.scopes.filter((s) => s !== "threads_delete");
  expect((await online.remove(p.id, [target.id], false)).targets[0]).toMatchObject({ status: "sent", error: expect.stringMatching(/Not deleted.*threads_delete/) });
  // The log keeps what Meta said, but never the key.
  const logged = one<{ detail: string }>(ctx.db, "SELECT detail FROM audit WHERE action = 'channel.problem' ORDER BY id DESC LIMIT 1")!.detail;
  expect(JSON.parse(logged)).toMatchObject({ what: "remove", code: 10, said: expect.stringContaining("permission") });
  expect(logged).not.toContain("THAA");
  expect(net.posts).toHaveLength(1);
  net.scopes.push("threads_delete");
  expect((await online.remove(p.id, [target.id], false)).targets[0]).toMatchObject({ status: "removed", error: null });
  expect(net.posts).toEqual([]);

  // Somebody deleted it in the Threads app already.
  const second = await send("Stew");
  net.posts.length = 0;
  await send("Still there");
  expect((await online.remove(second.id, [second.targets[0]!.id], false)).targets[0]!.status).toBe("removed");
  expect(net.posts).toHaveLength(1);
});

test("after a disconnect, the same profile gets its posts back", async () => {
  const { ctx, connect, send } = world();
  const a = await connect();
  const p = await send("Soup");
  removeAccount(ctx, a.id);
  expect(getPost(ctx, p.id).targets[0]!.online?.remove.by).toBe("hand");
  await connect(SHORT, SECRET);
  expect(getPost(ctx, p.id).targets[0]!.online?.remove.by).toBe("app");
});

import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { accountCredentials, connectAccount, connectorCtx, getAccount, listAccounts, recheckAccount, removeAccount } from "../src/server/accounts.ts";
import { connector } from "../src/server/connectors/index.ts";
import { toLittle } from "../src/server/connectors/linkedin.ts";
import type { ConnectorCtx, MediaFile, Outgoing } from "../src/server/connectors/types.ts";
import { all, one } from "../src/server/db.ts";
import { Keys } from "../src/server/keys.ts";
import { addMedia } from "../src/server/media.ts";
import { Online } from "../src/server/online.ts";
import { approvePost, createPost, decideTarget, getPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { enterNumbers, Results } from "../src/server/results.ts";
import { findProblems } from "../src/shared/limits.ts";
import { PNG, testApp } from "./helpers/app.ts";
import { type FakeLinkedIn, fakeLinkedIn, ME, PAGE_KEY, PROFILE_KEY, readLittle } from "./helpers/fake-linkedin.ts";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const PAGE = "urn:li:organization:2414183";
const file = (more: Partial<MediaFile> = {}, bytes: Buffer = PNG): MediaFile => ({ name: "soup.png", mime: "image/png", size: bytes.length, alt: "A bowl of soup", mark: createHash("sha256").update(bytes).digest("hex"), read: async () => bytes, ...more });
const film = (size: number) => file({ name: "soup.mp4", mime: "video/mp4", alt: "" }, Buffer.alloc(size, 7));

/** An app whose LinkedIn is a pretend one. */
function world() {
  const net: FakeLinkedIn = fakeLinkedIn();
  const ctx = testApp({ fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch });
  const connect = (network = "linkedin", more: Record<string, string> = {}) => connectAccount(ctx, network, { token: network === "linkedin" ? PROFILE_KEY : PAGE_KEY, ...more });
  const send = async (text: string, network = "linkedin", mediaIds: number[] = []) => {
    const p = createPost(ctx, { title: "", campaign: "", text, mediaIds, targets: [{ network, accountId: listAccounts(ctx).find((a) => a.network === network)!.id }], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    await new Publisher(ctx).tick();
    return getPost(ctx, p.id);
  };
  return { ctx, net, connect, send };
}
/** The connector alone. */
function direct(network = "linkedin", extra: Partial<ConnectorCtx> = {}) {
  const { ctx, net } = world();
  const c = connector(ctx, network)!;
  const waits: number[] = [];
  const cx = connectorCtx(ctx, c, network === "linkedin" ? { token: PROFILE_KEY, person: ME } : { token: PAGE_KEY, org: PAGE }, { sleep: async (ms) => void waits.push(ms), ...extra });
  return { ctx, net, cx, c, waits, publish: (text: string, media: MediaFile[] = [], more: Partial<Outgoing> = {}) => c.publish(cx, { title: "", text, media, ...more }) };
}

test("the text arrives whole, whatever signs it has", () => {
  const text = "Soup (today) * 50% off_season [new] <b> {x} a|b ~ me@shop.example \\o/ #1 & #Ciorbă_bună, #soup! C# https://shop.example/a_(b)?x=1#top\n\n* one";
  expect(readLittle(toLittle(text))).toEqual({ shown: text, tags: ["Ciorbă_bună", "soup"] });
  // Without the marks, LinkedIn would stop at the first bracket.
  expect(readLittle(text).shown).toBe("Soup ");
  expect(toLittle("Plain text. Two lines\nand 100 %!")).toBe("Plain text. Two lines\nand 100 %!");
});

test("text, one picture, several pictures, and a video", async () => {
  const { net, publish } = direct();
  const sent = await publish("Soup (hot) #soup");
  expect(sent).toEqual({ id: net.posts[0]!.id, url: `https://www.linkedin.com/feed/update/${net.posts[0]!.id}/` });
  expect(net.posts[0]).toMatchObject({ author: `urn:li:person:${ME}`, text: "Soup (hot) #soup", tags: ["soup"], files: [] });

  await publish("One", [file()]);
  expect(net.posts[1]!.files).toMatchObject([{ alt: "A bowl of soup" }]);
  await publish("", [file(), file({ alt: "" }), file({ alt: "x".repeat(5_000) })]);
  expect(net.posts[2]!.files.map((f) => f.alt?.length)).toEqual([14, undefined, 4_086]);

  // Larger than one part of 4 MB.
  await publish("Film", [film(9_000_000)]);
  expect(net.posts[3]!.files[0]!.id).toContain(":video:");
  expect(net.files.get(net.posts[3]!.files[0]!.id)!.size).toBe(9_000_000);
  expect(net.log.filter((l) => l.startsWith("PUT")).length).toBe(1 + 3 + 3);
  await expect(publish("Both", [film(10), file()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("only on its own") });
  expect(net.log.join(" ")).not.toContain("AQX");
});

const VTT = "WEBVTT\n\nNOTE from the kitchen\n\nintro\n00:01.000 --> 00:02.500 align:start\n<v Ana>Chop the <b>onions</b>.\n\n00:03.000 --> 00:04.000\nStir.\n";
test("who sees it, a poll, a PDF, and a video with cover and subtitles", async () => {
  const { net, c, publish } = direct();
  await publish("Which soup?", [], { options: { visibility: "CONNECTIONS", reshare: false, poll: ["Onion", "Leek"], question: "Which one do you like?", pollDays: "THREE_DAYS" } });
  expect(net.posts[0]!.more).toEqual({ visibility: "CONNECTIONS", reshare: false, poll: { question: "Which one do you like?", options: [{ text: "Onion" }, { text: "Leek" }], settings: { duration: "THREE_DAYS", voteSelectionType: "SINGLE_VOTE", isVoterVisibleToAuthor: true } } });
  expect(c.ways!({ media: 0, sentAt: 0, options: { poll: ["a", "b"] } }, {}, 0)).toMatchObject({ edit: { by: "no" } });

  await publish("Our menu", [], { options: { title: "Winter menu" }, paper: file({ name: "menu.pdf", mime: "application/pdf" }, Buffer.from("%PDF-1.7 menu")) });
  expect(net.posts[1]!.files).toEqual([{ id: expect.stringContaining(":document:"), alt: undefined, title: "Winter menu" }]);

  const sent = await publish("Film", [film(5_000_000)], { options: { title: "How we cook", captions: VTT }, cover: file({ mime: "image/jpeg" }, Buffer.alloc(700, 1)) });
  expect(sent.note).toBeUndefined();
  const video = net.posts[2]!.files[0]!;
  expect(video.title).toBe("How we cook");
  // LinkedIn takes only SRT, so the app writes the other kind in that form.
  expect(net.files.get(video.id)).toMatchObject({ size: 5_000_000, cover: 700, captions: { text: "1\n00:00:01,000 --> 00:00:02,500\nChop the <b>onions</b>.\n\n2\n00:00:03,000 --> 00:00:04,000\nStir.\n" } });

  net.noExtras = true;
  expect(await publish("Film 2", [film(500)], { options: { captions: VTT }, cover: file() })).toMatchObject({ id: net.posts[3]!.id, note: expect.stringMatching(/^Your cover is missing\. .*The subtitles are missing\. /) });
});

test("a page waits until a file is ready, and hears about a broken one", async () => {
  const { net, waits, publish } = direct("linkedin-page");
  net.slow = 2;
  await publish("Film", [film(5_000)]);
  expect(net.posts[0]).toMatchObject({ author: PAGE, text: "Film" });
  expect(waits).toEqual([1000, 2000, 4000]);
  await expect(publish("Broken", [film(13)])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/could not read soup\.mp4.*MP4/) });
  // LinkedIn shows a post as soon as its video is ready, so the app does not wait for ever.
  net.slow = 1_000;
  waits.length = 0;
  await publish("Slow", [film(5_000)]);
  expect(waits.reduce((a, b) => a + b)).toBeLessThan(120_000);
  expect(net.posts.map((p) => p.text)).toEqual(["Film", "Slow"]);
});

test("a lost answer never makes a second post", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  const { fetch } = net;
  net.fetch = (async (input: string | URL, init?: RequestInit) => {
    const reply = await fetch(input, init);
    if (init?.method === "POST" && String(input).endsWith("/rest/posts")) throw new TypeError("fetch failed");
    return reply;
  }) as typeof globalThis.fetch;
  const p = await send("Soup");
  expect(p.targets[0]).toMatchObject({ status: "unknown", error: expect.stringContaining("check before you send it again") });
  net.fetch = fetch;
  decideTarget(ctx, p.targets[0]!.id, "send");
  await new Publisher(ctx).tick();
  expect(net.posts).toHaveLength(1);
  expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "sent", remoteUrl: `https://www.linkedin.com/feed/update/${net.posts[0]!.id}/` });

  // The same text as an older post is another matter. That one is not this post.
  const twin = await send("Soup");
  expect(twin.targets[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/same post is online already.*Change the text/) });
  expect(net.posts).toHaveLength(1);
});

test("when LinkedIn switches a version off, the app moves on to the next one", async () => {
  const { ctx, net, publish } = direct();
  const used = (from: number) => net.log.slice(from).length;
  net.versions = ["202702", "202703"];
  ctx.clock.now = Date.parse("2027-12-10T12:00:00Z");
  await publish("Soup");
  expect(net.posts).toHaveLength(1);
  // It remembers the one that works.
  const before = net.log.length;
  await publish("Stew");
  expect(used(before)).toBe(1);
  net.versions = [];
  await expect(publish("Tea")).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("update the app") });
  net.versions = ["202702", "202712"];
  expect((await publish("Tea")).id).toBeTruthy();
});

test("refusals: what to do next is clear, and the key stays secret", async () => {
  const { ctx, net, publish } = direct();
  const no = (status: number, body: unknown = { status, message: `Problem with ${PROFILE_KEY}`, code: "X" }, headers = {}) => { net.onRequest = (m, path) => (m === "POST" && path === "/rest/posts" ? Response.json(body, { status, headers }) : undefined); };
  no(429);
  // The count starts again at midnight. Now it is noon.
  await expect(publish("a")).rejects.toMatchObject({ kind: "retry", retryAfter: 12 * HOUR + 300_000 });
  no(429, {}, { "retry-after": "60" });
  await expect(publish("a")).rejects.toMatchObject({ kind: "retry", retryAfter: 60_000 });
  no(500);
  await expect(publish("a")).rejects.toMatchObject({ kind: "unknown" });
  no(409);
  await expect(publish("a")).rejects.toMatchObject({ kind: "retry" });
  no(401);
  await expect(publish("a")).rejects.toMatchObject({ kind: "fatal", login: true, message: expect.stringMatching(/60 days.*Connect again/) });
  no(400);
  await expect(publish("a")).rejects.toMatchObject({ kind: "fatal", code: "X", said: "Problem with [hidden]", message: "LinkedIn refused this. LinkedIn said: Problem with [hidden]." });
  net.onRequest = () => new Response("<html>Bad gateway</html>", { status: 502 });
  await expect(connector(ctx, "linkedin")!.verify(connectorCtx(ctx, connector(ctx, "linkedin")!, { token: PROFILE_KEY, person: ME }))).rejects.toMatchObject({ kind: "retry" });
});

test("limits: length, files and pixels", () => {
  const { limits } = connector(testApp(), "linkedin")!;
  const problems = (text: string, media: { name: string; mime: string; size: number; width?: number; height?: number }[] = []) => findProblems("LinkedIn", limits, { title: "", text, media });
  expect(problems("a".repeat(3_000))).toEqual([]);
  expect(problems("a".repeat(3_001))).toHaveLength(1);
  const photo = { name: "a.jpg", mime: "image/jpeg", size: 5_000_000 };
  expect(problems("", [{ ...photo, width: 6_000, height: 4_000 }])).toEqual([]);
  expect(problems("", [{ ...photo, width: 8_000, height: 6_000 }])).toEqual(["LinkedIn: a.jpg has 48 million pixels. The limit is 36 million, so make it smaller first."]);
  expect(problems("", [{ ...photo, mime: "image/webp" }])).toHaveLength(1);
  expect(problems("", Array.from({ length: 21 }, () => photo))).toEqual(["LinkedIn: at most 20 files."]);
});

test("connecting a profile: only a key that can post is saved, and nothing is posted", async () => {
  const { ctx, net, connect } = world();
  const a = await connect();
  expect(a).toMatchObject({ label: "Ana Pop", network: "linkedin", status: "ok", note: null });
  expect(accountCredentials(ctx, a.id)).toEqual({ token: PROFILE_KEY, person: ME, until: String(ctx.clock.now + 60 * DAY) });
  expect(net.posts).toEqual([]);
  const stored = JSON.stringify([all(ctx.db, "SELECT * FROM accounts"), all(ctx.db, "SELECT * FROM audit"), listAccounts(ctx)]);
  expect(stored).not.toContain("AQX");

  const say = (token: string) => connect("linkedin", { token }).then(() => "", (e: Error) => e.message);
  net.keys.set("AQXnoPost", ["openid", "profile"]).set("AQXnoName", ["w_member_social"]);
  expect(await say("AQXnoPost")).toMatch(/may not post.*tick w_member_social too/);
  expect(await say("AQXnoName")).toMatch(/tick openid and profile too/);
  expect(await say("AQXwrong")).toBe("LinkedIn does not accept this key. Copy the whole key again, or make a new one.");
  expect(listAccounts(ctx)).toHaveLength(1);

  // A key from an app for company pages works for the profile as well, and it is the same account.
  expect((await connect("linkedin", { token: PAGE_KEY })).id).toBe(a.id);
});

test("connecting a page: the app finds it, and asks when there are several", async () => {
  const { ctx, net, connect } = world();
  const a = await connect("linkedin-page");
  expect(a).toMatchObject({ label: "Corner Kitchen Ltd", network: "linkedin-page", status: "ok" });
  expect(accountCredentials(ctx, a.id)).toEqual({ token: PAGE_KEY, org: PAGE, until: expect.any(String) });

  net.pages.push({ id: "55", name: "Corner Bakery", short: "corner-bakery", role: "CONTENT_ADMINISTRATOR" }, { id: "66", name: "Not mine", short: "not-mine", role: "ANALYST" });
  const say = (page: string) => connect("linkedin-page", { page }).then((x) => x.label, (e: Error) => e.message);
  expect(await say("")).toBe("This key can post to several company pages: Corner Kitchen Ltd, Corner Bakery. Type the name of the one you want.");
  expect(await say("Not mine")).toMatch(/cannot post to a page called “Not mine”.*Corner Kitchen Ltd, Corner Bakery/);
  for (const name of ["corner bakery", "55", "https://www.linkedin.com/company/corner-bakery/about/"]) expect(await say(name)).toBe("Corner Bakery");
  expect(listAccounts(ctx)).toHaveLength(2);

  await expect(connect("linkedin-page", { token: PROFILE_KEY })).rejects.toThrow(/cannot see your company pages.*w_organization_social/);
  net.pages[0]!.role = "ANALYST";
  expect(await recheckAccount(ctx, a.id)).toMatchObject({ status: "error", lastError: expect.stringContaining("may no longer post") });
  net.pages = [];
  await expect(connect("linkedin-page")).rejects.toThrow(/signed in as an admin/);
});

test("the key cannot renew itself, so the owner is told two weeks before", async () => {
  const { ctx, net, connect, send } = world();
  const { id } = await connect();
  const keys = new Keys(ctx);
  ctx.clock.now += 40 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)!.lastError).toBeNull();
  ctx.clock.now += 10 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)).toMatchObject({ status: "ok", lastError: expect.stringMatching(/runs out in 10 days.*Connect again/) });
  await connect();
  await keys.tick();
  expect(getAccount(ctx, id)!.lastError).toBeNull();

  ctx.clock.now += 61 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)!.lastError).toMatch(/has run out/);
  net.keys.clear();
  expect((await send("Soup")).targets[0]).toMatchObject({ status: "failed", error: expect.stringContaining("Connect again") });
  expect(getAccount(ctx, id)!.status).toBe("error");
});

test("changing and deleting posts", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  const online = new Online(ctx);
  const photo = await addMedia(ctx, "soup.png", PNG, { alt: "Soup" });
  const p = await send("Soup", "linkedin", [photo.id]);
  const target = p.targets[0]!;
  expect(target.online).toMatchObject({ edit: { by: "app" }, remove: { by: "app" } });
  const changed = await online.edit(p.id, [{ target: target.id, title: "", text: "Soup (now hot) #soup" }], false);
  expect(changed.targets[0]).toMatchObject({ status: "sent", error: null });
  expect(net.posts[0]).toMatchObject({ text: "Soup (now hot) #soup", tags: ["soup"], files: [{ alt: "Soup" }] });

  net.keys.set(PROFILE_KEY, ["openid", "profile"]);
  expect((await online.remove(p.id, [target.id], false)).targets[0]).toMatchObject({ status: "sent", error: expect.stringMatching(/Not deleted.*does not allow this/) });
  const logged = one<{ detail: string }>(ctx.db, "SELECT detail FROM audit WHERE action = 'channel.problem' ORDER BY id DESC LIMIT 1")!.detail;
  expect(JSON.parse(logged)).toMatchObject({ what: "remove", code: "ACCESS_DENIED", said: expect.stringContaining("Not enough permissions") });
  net.keys.set(PROFILE_KEY, ["openid", "profile", "w_member_social"]);
  expect((await online.remove(p.id, [target.id], false)).targets[0]).toMatchObject({ status: "removed", error: null });
  expect(net.posts).toEqual([]);

  // Somebody deleted it on LinkedIn already.
  const second = await send("Stew");
  net.posts = [];
  expect((await online.edit(second.id, [{ target: second.targets[0]!.id, title: "", text: "Stew 2" }], false)).targets[0]!.error).toBe("Not changed. The post is no longer on LinkedIn (personal profile).");
});

test("results of a page: its posts, its followers, and a deleted post keeps its numbers", async () => {
  const { ctx, net, connect, send } = world();
  await connect("linkedin-page");
  const photo = await addMedia(ctx, "soup.png", PNG);
  const [text, picture, quiet] = [await send("Soup", "linkedin-page"), await send("Stew", "linkedin-page", [photo.id]), await send("Tea", "linkedin-page")];
  const full = { impressionCount: 500, uniqueImpressionsCount: 320, clickCount: 12, likeCount: 9, commentCount: 2, shareCount: 1, engagement: 0.05 };
  net.stats = { [net.posts[0]!.id]: full, [net.posts[1]!.id]: { ...full, likeCount: -1, impressionCount: 80 } };
  net.days = [full, { ...full, impressionCount: 10 }];
  ctx.clock.now += 2 * HOUR;
  const results = new Results(ctx);
  const before = net.log.length;
  await results.tick();
  // One question for each kind of post, one for the post without numbers, and two for the page itself.
  expect(net.log.length - before).toBe(5);
  const numbers = (p: { targets: { id: number }[] }) => JSON.parse(one<{ numbers: string }>(ctx.db, "SELECT numbers FROM results WHERE target_id = ?", p.targets[0]!.id)!.numbers);
  expect(numbers(text)).toEqual({ views: 500, viewers: 320, likes: 9, comments: 2, shares: 1, clicks: 12 });
  expect(numbers(picture)).toMatchObject({ views: 80, likes: 0 });
  expect(numbers(quiet)).toEqual({ views: 0, viewers: 0, likes: 0, comments: 0, shares: 0, clicks: 0 });
  expect(JSON.parse(one<{ numbers: string }>(ctx.db, "SELECT numbers FROM account_numbers")!.numbers)).toEqual({ now: { followers: 340 }, recent: { views: 510, likes: 18, comments: 4, shares: 2, clicks: 24 } });

  net.stats = {};
  net.posts.shift();
  ctx.clock.now += DAY;
  await results.tick();
  expect(one(ctx.db, "SELECT gone FROM results WHERE target_id = ?", text.targets[0]!.id)).toEqual({ gone: 1 });
  expect(numbers(text)).toMatchObject({ views: 500, likes: 9 });
});

test("LinkedIn tells nothing about posts of a profile, so the owner types the numbers in", async () => {
  const { ctx, net, connect, send } = world();
  await connect();
  const p = await send("Soup");
  ctx.clock.now += 2 * DAY;
  const before = net.log.length;
  await new Results(ctx).tick();
  expect(net.log.length).toBe(before);
  enterNumbers(ctx, p.targets[0]!.id, { views: 90, likes: 7 });
  expect(getPost(ctx, p.id).targets[0]!.result).toMatchObject({ byHand: true, numbers: { views: 90, likes: 7 } });
});

test("after a disconnect, the same profile gets its posts back", async () => {
  const { ctx, connect, send } = world();
  const a = await connect();
  const p = await send("Soup");
  removeAccount(ctx, a.id);
  expect(getPost(ctx, p.id).targets[0]!.online?.remove.by).toBe("hand");
  await connect();
  expect(getPost(ctx, p.id).targets[0]!.online?.remove.by).toBe("app");
});

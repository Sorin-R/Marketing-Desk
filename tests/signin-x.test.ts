import { expect, test } from "vitest";
import { addMedia } from "../src/server/media.ts";
import { Online } from "../src/server/online.ts";
import { decideTarget, getPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { Results } from "../src/server/results.ts";
import { findProblems, hasXLink, textLength } from "../src/shared/limits.ts";
import { PNG } from "./helpers/app.ts";
import { clip, file, HOUR, world } from "./helpers/signin.ts";

const MINUTE = 60_000;

test("X counts in its own way", () => {
  const n = (text: string) => textLength(text, { count: "weighted", linkLength: 23 });
  // Dashes and quotes count as one, the three dots as two.
  expect(n("Soup, ready in 20 minutes – “hot”…")).toBe(35);
  expect(n("Ciorbă bună")).toBe(11);
  expect(n("e\u0301")).toBe(1);
  expect(n("汤热")).toBe(4);
  expect(n("👨‍👩‍👧‍👦 🇷🇴 👍🏽")).toBe(8);
  expect(n("See https://shop.example/a/very/long/address?with=much&more=text#and-so-on")).toBe(27);
  expect(n("See shop.com and www.shop.ro/menu now")).toBe(4 + 23 + 5 + 23 + 4);
  for (const plain of ["at 10.30 we open", "me@shop.com", "Hello.World", "3.5 kg", "e.g. soup", "end.New start"]) expect(hasXLink(plain), plain).toBe(false);
  for (const link of ["shop.com", "(shop.app)", "https://a.b/c", "shop.ro/menu", "www.shop.ro"]) expect(hasXLink(link), link).toBe(true);
});

test("text, pictures with descriptions, a GIF, and a video in parts", async () => {
  const { net, publish, waits, state } = await world().direct("x");
  expect(await publish("Soup")).toEqual({ id: net.posts.x[0]!.id, url: `https://x.com/i/web/status/${net.posts.x[0]!.id}` });
  const fresh = () => Object.keys(state).forEach((k) => delete state[k]);
  fresh();
  let n = 1;
  const next = () => ({ idempotencyKey: `md-1-${++n}` });
  await publish("Two", [file({ ai: true }), file({ alt: "" })], "", next());
  expect(net.posts.x[1]).toMatchObject({ files: [{ size: 7, alt: "A bowl of soup" }, { size: 7, alt: undefined }], more: { ai: true } });
  fresh();
  net.slow = 2;
  await publish("Film", [clip(9_000_000)], "", next());
  expect(net.posts.x[2]!.files).toEqual([{ size: 9_000_000, alt: undefined }]);
  expect(net.log.filter((l) => l.includes("/append"))).toHaveLength(3);
  expect(waits).toEqual([2_000, 7_000, 7_000]);
  fresh();
  net.slow = 0;
  await publish("Move", [file({ name: "a.gif", mime: "image/gif" })], "", next());
  expect(net.posts.x[3]!.files).toHaveLength(1);
  await expect(publish("Both", [clip(), file()])).rejects.toMatchObject({ kind: "fatal" });
  net.broken = "Unsupported codec";
  fresh();
  await expect(publish("Film", [clip()], "", next())).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/could not read soup\.mp4.*Unsupported codec/) });
});

test("a poll, who may answer, and a paid partnership", async () => {
  const { c, net, publish } = await world().direct("x");
  await publish("Which soup?", [], "", {}, { options: { replies: "following", poll: ["Pumpkin", "Tomato"], pollHours: "72", paid: true } });
  expect(net.posts.x[0]!.more).toMatchObject({ replies: "following", poll: { options: ["Pumpkin", "Tomato"], duration_minutes: 4_320 }, paid: true });
  await publish("Bread", [], "", { idempotencyKey: "md-2-1", state: {} }, { options: { replies: "everyone" } });
  expect(net.posts.x[1]!.more).toMatchObject({ replies: undefined, poll: undefined, paid: undefined });
  const asked = { id: "1", title: "", text: "", media: 0, sentAt: 0, options: { poll: ["a", "b"] } };
  expect(c.ways!(asked, {}, 1).edit).toMatchObject({ by: "no", note: expect.stringMatching(/poll/) });
});

test("a lost answer never makes or charges a second post", async () => {
  const { ctx, net, connect, send } = world();
  await connect("x");
  const { id: picture } = await addMedia(ctx, "soup.png", PNG);
  net.onRequest = (m, path) => (m === "POST" && path === "/2/tweets" ? "drop" : undefined);
  const p = await send("x", "Soup", { mediaIds: [picture] });
  expect(p.targets[0]).toMatchObject({ status: "unknown", error: expect.stringContaining("check before you send it again") });
  net.onRequest = () => undefined;
  decideTarget(ctx, p.targets[0]!.id, "send");
  await new Publisher(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "sent", remoteUrl: `https://x.com/i/web/status/${net.posts.x[0]!.id}` });
  expect(net.posts.x).toHaveLength(1);
  // The picture was not uploaded a second time either.
  expect(net.log.filter((l) => l === "POST api.x.com/2/media/upload")).toHaveLength(1);
});

test("when X forgot the first try, its word about the same text is not mistaken", async () => {
  const { net, state, publish } = await world().direct("x");
  net.onRequest = (m, path) => (m === "POST" && path === "/2/tweets" ? "drop" : undefined);
  await expect(publish("Soup")).rejects.toMatchObject({ kind: "unknown" });
  net.onRequest = () => undefined;
  await expect(publish("Soup", [], "", { idempotencyKey: "another" })).rejects.toMatchObject({ kind: "unknown", message: "X says that a post with this text is online already." });
  Object.keys(state).forEach((k) => delete state[k]);
  await expect(publish("Soup", [], "", { idempotencyKey: "third" })).rejects.toMatchObject({ kind: "fatal", message: "X does not take the same text twice. Change a few words." });
});

test("without credits nothing goes out, and after paying it works at once", async () => {
  const { net, publish } = await world().direct("x");
  net.credits = 0;
  await expect(publish("Soup")).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/credits at X are used up.*console\.x\.com/) });
  net.credits = 5;
  // X repeats its answer to the same request for a day. The app has to ask in a new way.
  net.onRequest = (m, path) => (m === "POST" && path === "/2/tweets" ? Response.json({ title: "Forbidden", detail: "Not now" }, { status: 403 }) : undefined);
  await expect(publish("Soup")).rejects.toMatchObject({ kind: "fatal", message: "X refused this. X said: Not now." });
  net.onRequest = () => undefined;
  expect((await publish("Soup")).id).toBeTruthy();
});

test("change within 30 minutes, numbers for one post at a time, delete", async () => {
  const { ctx, net, connect, send } = world();
  net.plan = "Premium";
  expect((await connect("x")).limits.text).toBe(25_000);
  const p = await send("x", "Soup");
  await send("x", "Another one");
  const target = p.targets[0]!.id;
  const first = net.posts.x[0]!.id;
  const online = new Online(ctx);
  expect(p.targets[0]!.online).toMatchObject({ edit: { by: "app", note: expect.stringMatching(/30 minutes.*charges/) }, remove: { by: "app" } });
  await online.edit(p.id, [{ target, title: "", text: "Stew" }], false);
  const now = net.posts.x.find((x) => x.text === "Stew")!;
  expect(now.id).not.toBe(first);
  // The changed post has a new number. Everything after this has to use it.
  expect(getPost(ctx, p.id).targets[0]!.remoteUrl).toBe(`https://x.com/i/web/status/${now.id}`);
  now.numbers = { impression_count: 400, like_count: 9, reply_count: 1, retweet_count: 2, quote_count: 0, bookmark_count: 3 };
  ctx.clock.now += HOUR;
  net.log.length = 0;
  await new Results(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.result!.numbers).toEqual({ views: 400, likes: 9, comments: 1, reposts: 2, quotes: 0, saves: 3 });
  expect(net.log).toContain(`GET api.x.com/2/users/2244994945/tweets?since_id=${BigInt(now.id) - 1n}&until_id=${BigInt(now.id) + 1n}&max_results=5&tweet.fields=public_metrics`);
  expect(getPost(ctx, p.id).targets[0]!.online!.edit).toMatchObject({ by: "no", note: expect.stringMatching(/first 30 minutes/) });
  expect((await online.remove(p.id, [target], false)).targets[0]!.status).toBe("removed");
  expect(net.posts.x).toHaveLength(1);

  // Somebody deletes the other one on X.
  net.posts.x = [];
  ctx.clock.now += 3 * HOUR;
  await new Results(ctx).tick();
  const other = getPost(ctx, p.id + 1).targets[0]!;
  expect(other.result).toMatchObject({ gone: true });
});

test("a change needs the right plan, and posts with pictures are changed by hand", async () => {
  const { ctx, net, connect, send } = world();
  expect((await connect("x")).limits.text).toBe(280);
  const p = await send("x", "Soup");
  const after = await new Online(ctx).edit(p.id, [{ target: p.targets[0]!.id, title: "", text: "Stew" }], false);
  expect(after.targets[0]!.error).toMatch(/X refused this\. X said: You are not permitted to edit this post/);
  const { id } = await addMedia(ctx, "soup.png", PNG);
  expect((await send("x", "With a picture", { mediaIds: [id] })).targets[0]!.online!.edit).toMatchObject({ by: "hand" });
  ctx.clock.now += 31 * MINUTE;
  expect(net.posts.x).toHaveLength(2);
});

test("who does not want to pay for numbers pays nothing", async () => {
  const { ctx, net, connect, send } = world();
  await connect("x", { numbers: "no" });
  const p = await send("x", "Soup");
  net.log.length = 0;
  ctx.clock.now += HOUR;
  await new Results(ctx).tick();
  expect(net.log.filter((l) => !l.includes("oauth2/token"))).toEqual([]);
  expect(getPost(ctx, p.id).targets[0]!.result).toMatchObject({ numbers: {}, note: expect.stringMatching(/chose not to read numbers/) });
});

test("refusals and limits", async () => {
  const { ctx, net, c, publish } = await world().direct("x");
  const no = (status: number, headers = {}, type = "") => { net.onRequest = (m, path) => (m === "POST" && path === "/2/tweets" ? Response.json({ title: "No", type }, { status, headers }) : undefined); };
  no(429, { "x-rate-limit-reset": String(ctx.clock.now / 1000 + 900) });
  await expect(publish("a")).rejects.toMatchObject({ kind: "retry", retryAfter: 900_000 });
  no(401);
  await expect(publish("a")).rejects.toMatchObject({ login: true });
  no(403, {}, "https://api.twitter.com/2/problems/unsupported-authentication");
  await expect(publish("a")).rejects.toMatchObject({ login: true });
  no(503);
  await expect(publish("a")).rejects.toMatchObject({ kind: "unknown" });
  no(409, {}, "https://api.x.com/2/problems/idempotency-conflict");
  await expect(publish("a")).rejects.toMatchObject({ kind: "unknown" });
  const problems = (text: string, media: { name: string; mime: string; size: number }[] = []) => findProblems("X", c.limits, { title: "", text, media });
  const gif = { name: "a.gif", mime: "image/gif", size: 1 };
  expect(problems("a".repeat(280))).toEqual([]);
  expect(problems("汤".repeat(141))).toHaveLength(1);
  expect(problems("a", [gif])).toEqual([]);
  expect(problems("a", [gif, { ...gif, mime: "image/png" }])).toEqual(["X: a GIF must be the only file in the post."]);
});

test("a picture or its description that changed after a failed try is the one that goes out", async () => {
  const { net, publish } = await world().direct("x");
  net.onRequest = (m, path) => (m === "POST" && path === "/2/tweets" ? Response.json({ title: "Too Many Requests" }, { status: 429 }) : undefined);
  await expect(publish("Soup", [file()])).rejects.toMatchObject({ kind: "retry" });
  await expect(publish("Soup", [file()])).rejects.toMatchObject({ kind: "retry" });
  // The same files are not sent again.
  expect(net.log.filter((l) => l === "POST api.x.com/2/media/upload")).toHaveLength(1);
  net.onRequest = () => undefined;
  await publish("Soup", [file({ alt: "A blue bowl" }, Buffer.from("a new one"))]);
  expect(net.posts.x.map((p) => p.files)).toEqual([[{ size: 9, alt: "A blue bowl" }]]);
});

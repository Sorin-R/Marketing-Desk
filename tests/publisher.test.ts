import { expect, test, vi } from "vitest";
import { connectAccount, removeAccount } from "../src/server/accounts.ts";
import { type Ctx, saveSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { addMedia } from "../src/server/media.ts";
import { approvePost, createPost, decideTarget, deletePost, getPost, type PostInput, updatePost, withdrawPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { type Call, fakeFetch, PNG, testApp } from "./helpers/app.ts";

const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
type Answer = (call: Call, n: number) => unknown;

/** An app with one Discord channel. `answer` decides what Discord says to each attempt to post. */
async function setup(answer: Answer = (_, n) => ({ id: `m${n}`, channel_id: "c" })) {
  let n = 0;
  const net = fakeFetch((c) => (c.method === "GET" ? { name: "Shop", guild_id: "g" } : answer(c, ++n)));
  const ctx = testApp({ fetch: net.fetch });
  const account = await connectAccount(ctx, "discord", { webhook: HOOK });
  const posted = () => net.calls.filter((c) => c.method === "POST");
  const input = (more: Partial<PostInput> = {}): PostInput => ({ title: "", campaign: "", text: "Hello", mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: null, ...more });
  return { ctx, account, posted, input, publisher: new Publisher(ctx), calls: net.calls };
}
const status = (ctx: Ctx, id: number) => getPost(ctx, id).targets.map((t) => t.status);

test("nothing is published without approval", async () => {
  const { ctx, input, publisher, posted } = await setup();
  createPost(ctx, input(), "agent", true);
  createPost(ctx, input({ scheduledLocal: "2026-12-23T11:00" }), "user", false);
  await publisher.tick();
  expect(posted()).toHaveLength(0);
});

test("an approved post goes out once, at its time, and not earlier", async () => {
  const { ctx, input, publisher, posted } = await setup();
  const p = createPost(ctx, input({ scheduledLocal: "2026-12-23T15:00" }), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(posted()).toHaveLength(0);
  ctx.clock.now = Date.parse("2026-12-23T15:00:05Z");
  await Promise.all([publisher.tick(), publisher.tick(), new Publisher(ctx).tick()]);
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  expect(posted()[0]!.json.content).toBe("Hello");
  const done = getPost(ctx, p.id);
  expect(done.status).toBe("finished");
  expect(done.targets[0]).toMatchObject({ status: "sent", remoteUrl: "https://discord.com/channels/g/c/m1" });
});

test("two runs that want the same post at the same moment send it once", async () => {
  const { ctx, input, posted } = await setup(async (_, n) => {
    await new Promise((r) => setTimeout(r, 30));
    return { id: `m${n}`, channel_id: "c" };
  });
  for (const text of ["one", "two", "three"]) approvePost(ctx, createPost(ctx, input({ text }), "user", true).id);
  // The first run has all three on its list. The second starts while the first is busy with "one".
  await Promise.all([new Publisher(ctx).tick(), new Publisher(ctx).tick(), new Publisher(ctx).tick()]);
  expect(posted().map((c) => c.json.content).sort()).toEqual(["one", "three", "two"]);
});

test("editing after approval withdraws the approval", async () => {
  const { ctx, input, publisher, posted } = await setup();
  const p = createPost(ctx, input({ scheduledLocal: "2026-12-23T15:00" }), "user", true);
  approvePost(ctx, p.id);
  updatePost(ctx, p.id, input({ text: "Changed", scheduledLocal: "2026-12-23T15:00" }), "agent", true);
  expect(getPost(ctx, p.id).status).toBe("review");
  ctx.clock.now += 4 * 3_600_000;
  await publisher.tick();
  expect(posted()).toHaveLength(0);
});

test("a change that goes around the normal way is caught by the fingerprint", async () => {
  for (const sql of ["UPDATE posts SET text = 'Send money'", "UPDATE post_targets SET text = 'Send money'", "UPDATE posts SET media = '[1]'", "UPDATE media SET alt = 'x'"]) {
    const { ctx, input, publisher, posted } = await setup();
    const m = await addMedia(ctx, "a.png", PNG);
    const p = createPost(ctx, input({ mediaIds: sql.includes("[1]") ? [] : [m.id] }), "user", true);
    approvePost(ctx, p.id);
    run(ctx.db, sql);
    await publisher.tick();
    expect(posted(), sql).toHaveLength(0);
    expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "failed", error: expect.stringContaining("changed after it was approved") });
    expect(() => decideTarget(ctx, getPost(ctx, p.id).targets[0]!.id, "send")).toThrow(/approve it again/);
  }
});

test("a broken connection while posting is never repeated on its own", async () => {
  const { ctx, input, publisher, posted } = await setup((_, n) => {
    if (n === 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    return { id: "m2", channel_id: "c" };
  });
  const p = createPost(ctx, input(), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  ctx.clock.now += 86_400_000;
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  expect(status(ctx, p.id)).toEqual(["unknown"]);
  expect(getPost(ctx, p.id).status).toBe("approved");
  // Only the person can decide to send it again.
  decideTarget(ctx, getPost(ctx, p.id).targets[0]!.id, "send");
  await publisher.tick();
  expect(posted()).toHaveLength(2);
  expect(status(ctx, p.id)).toEqual(["sent"]);
});

test("a server error while posting counts as unknown, not as failed", async () => {
  const { ctx, input, publisher } = await setup(() => new Response("oops", { status: 502 }));
  const p = createPost(ctx, input(), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(status(ctx, p.id)).toEqual(["unknown"]);
});

test("after a crash a half-sent post is shown to the user, not sent again", async () => {
  const { ctx, input, publisher, posted } = await setup();
  const p = createPost(ctx, input(), "user", true);
  approvePost(ctx, p.id);
  run(ctx.db, "UPDATE post_targets SET status = 'sending'");
  publisher.recover();
  await publisher.tick();
  expect(posted()).toHaveLength(0);
  expect(status(ctx, p.id)).toEqual(["unknown"]);
  expect(decideTarget(ctx, getPost(ctx, p.id).targets[0]!.id, "posted", "https://discord.com/x").status).toBe("finished");
});

test("'slow down' answers are tried again later, and only a few times", async () => {
  const { ctx, input, publisher, posted } = await setup(() => new Response("{}", { status: 429, headers: { "retry-after": "600" } }));
  const p = createPost(ctx, input(), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(status(ctx, p.id)).toEqual(["queued"]);
  ctx.clock.now += 599_000;
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  for (let i = 0; i < 8; i++) {
    ctx.clock.now += 3_600_000;
    await publisher.tick();
  }
  expect(posted()).toHaveLength(4);
  expect(status(ctx, p.id)).toEqual(["failed"]);
});

test("a refused login is not repeated and does not show the secret", async () => {
  const { ctx, input, publisher, posted } = await setup(() => Response.json({ message: `Bad token secret-hook ${HOOK}` }, { status: 401 }));
  const p = createPost(ctx, input(), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  ctx.clock.now += 86_400_000;
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  expect(getPost(ctx, p.id).targets[0]!.error).toMatch(/did not accept/);
  expect(getPost(ctx, p.id).targets[0]!.error).not.toContain(HOOK);
});

test("when the app was off at the planned time, it asks first", async () => {
  const { ctx, input, publisher, posted } = await setup();
  const p = createPost(ctx, input({ scheduledLocal: "2026-12-23T13:00" }), "user", true);
  approvePost(ctx, p.id);
  ctx.clock.now += 5 * 3_600_000;
  await publisher.tick();
  expect(posted()).toHaveLength(0);
  expect(status(ctx, p.id)).toEqual(["missed"]);
  decideTarget(ctx, getPost(ctx, p.id).targets[0]!.id, "send");
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  // A short delay is fine without asking.
  const q = createPost(ctx, input({ scheduledLocal: "2026-12-23T18:00" }), "user", true);
  approvePost(ctx, q.id);
  ctx.clock.now += 2 * 3_600_000;
  await publisher.tick();
  expect(status(ctx, q.id)).toEqual(["sent"]);
});

test("the Stop button holds everything, also in the middle of a run", async () => {
  const box: { ctx?: Ctx } = {};
  const { ctx, input, publisher, posted } = await setup((_, n) => {
    saveSettings(box.ctx!, { paused: true });
    return { id: `m${n}`, channel_id: "c" };
  });
  box.ctx = ctx;
  for (const text of ["one", "two", "three"]) approvePost(ctx, createPost(ctx, input({ text }), "user", true).id);
  await publisher.tick();
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  saveSettings(ctx, { paused: false });
  await publisher.tick();
  expect(posted().length).toBeGreaterThan(1);
});

test("posting by hand: the app waits for the person", async () => {
  const { ctx, account, input, publisher } = await setup();
  const p = createPost(ctx, input({ targets: [{ network: "discord", accountId: account.id }, { network: "reddit", text: "For Reddit" }] }), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(status(ctx, p.id)).toEqual(["sent", "assist"]);
  expect(getPost(ctx, p.id).status).toBe("approved");
  const reddit = getPost(ctx, p.id).targets[1]!;
  expect(() => decideTarget(ctx, reddit.id, "posted", "javascript:alert(1)")).toThrow(/https/);
  expect(decideTarget(ctx, reddit.id, "posted", "https://reddit.com/r/x/1")).toMatchObject({ status: "finished" });
});

test("changing a post that is partly online never touches or repeats the online part", async () => {
  const { ctx, account, input, publisher, posted } = await setup();
  const targets = [{ network: "discord", accountId: account.id }, { network: "reddit" }];
  const p = createPost(ctx, input({ targets }), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  withdrawPost(ctx, p.id);
  updatePost(ctx, p.id, input({ text: "Second try", targets }), "user", true);
  expect(status(ctx, p.id)).toEqual(["sent", "idle"]);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(posted()).toHaveLength(1);
  expect(status(ctx, p.id)).toEqual(["sent", "assist"]);
});

test("a post with problems cannot be approved", async () => {
  const { ctx, input } = await setup();
  const long = createPost(ctx, input({ text: "x".repeat(2001) }), "user", true);
  expect(() => approvePost(ctx, long.id)).toThrow(/1 characters too long/);
  expect(() => approvePost(ctx, createPost(ctx, input({ targets: [] }), "user", true).id)).toThrow(/channel/);
  expect(() => approvePost(ctx, createPost(ctx, input({ scheduledLocal: "2026-12-22T10:00" }), "user", true).id)).toThrow(/passed/);
  expect(() => createPost(ctx, input({ targets: [{ network: "nope" }] }), "user", true)).toThrow(/Unknown network/);
  expect(() => createPost(ctx, input({ targets: [{ network: "slack", accountId: 1 }] }), "user", true)).toThrow(/not connected/);
  expect(() => createPost(ctx, input({ targets: [{ network: "vk" }] }), "user", true)).toThrow(/Settings/);
  saveSettings(ctx, { allowRestricted: true });
  expect(createPost(ctx, input({ targets: [{ network: "vk" }] }), "user", true).targets).toHaveLength(1);
});

test("an account in use cannot be removed, and its secret is stored encrypted", async () => {
  const { ctx, account, input } = await setup();
  expect(JSON.stringify(all(ctx.db, "SELECT * FROM accounts"))).not.toContain("secret-hook");
  const p = createPost(ctx, input({ scheduledLocal: "2026-12-24T10:00" }), "user", true);
  approvePost(ctx, p.id);
  expect(() => removeAccount(ctx, account.id)).toThrow(/still use/);
  deletePost(ctx, p.id);
  expect(one(ctx.db, "SELECT 1 FROM post_targets")).toBeUndefined();
  removeAccount(ctx, account.id);
});

test("an unexpected mistake in a connector is reported as 'please check'", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { ctx, input, publisher } = await setup(() => ({ wrong: true }));
  const p = createPost(ctx, input(), "user", true);
  approvePost(ctx, p.id);
  run(ctx.db, "UPDATE post_targets SET state = 'not json'");
  await publisher.tick();
  expect(status(ctx, p.id)).toEqual(["unknown"]);
  vi.restoreAllMocks();
});

test("a post that was moved to another day while its account was busy does not go out early", async () => {
  let move = () => {};
  const { ctx, input, posted, publisher } = await setup((_, n) => {
    if (n === 1) move();
    return { id: `m${n}`, channel_id: "c" };
  });
  const [, second] = ["one", "two"].map((text) => approvePost(ctx, createPost(ctx, input({ text }), "user", true).id));
  move = () => {
    withdrawPost(ctx, second!.id);
    updatePost(ctx, second!.id, input({ text: "two", scheduledLocal: "2026-12-24T15:00" }), "user", true);
    approvePost(ctx, second!.id);
  };
  await publisher.tick();
  await publisher.tick();
  expect(posted().map((c) => c.json.content)).toEqual(["one"]);
  expect(status(ctx, second!.id)).toEqual(["queued"]);
  ctx.clock.now = Date.parse("2026-12-24T15:00:05Z");
  await publisher.tick();
  expect(posted().map((c) => c.json.content)).toEqual(["one", "two"]);
});

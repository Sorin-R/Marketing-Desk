import { expect, test } from "vitest";
import { connectAccount, removeAccount } from "../src/server/accounts.ts";
import { getBrain, saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import type { Ctx } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { honest, Planner, spread } from "../src/server/plan.ts";
import { approvePost, createPost, deletePost, getPost, listPosts, updatePost } from "../src/server/posts.ts";
import { Results } from "../src/server/results.ts";
import { Studio } from "../src/server/studio.ts";
import { lookBack } from "../src/server/week.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { type Order, openAiPictures } from "./helpers/fake-pictures.ts";
import { cleverEnough, likeOpenAi, planAnswer, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const day = (n: number, time: string) => Date.parse(`2026-12-${String(n).padStart(2, "0")}T${time}:00Z`);

/** Puts a post online without the publisher. */
function online(ctx: Ctx, account: number, at: number, likes: number | null, more: { text?: string; network?: string; status?: string; media?: number[] } = {}): number {
  const post = run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at) VALUES (?, ?, 'finished', ?, ?, ?)", more.text ?? "Hello", JSON.stringify(more.media ?? []), at, at, at).id;
  const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, sent_at) VALUES (?, ?, ?, 0, ?, ?, ?)", post, more.network ?? "discord", account, more.status ?? "sent", `m${post}`, more.status ? null : at).id;
  if (likes !== null) run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, ?, ?, ?, 0)", target, JSON.stringify({ likes }), ctx.now(), ctx.now() + 400 * DAY);
  return post;
}

type Change = (plan: ReturnType<typeof planAnswer>) => unknown;
/** An app with a business, one channel and a pretend AI. `asked` keeps what the AI was told. */
async function setup(o: { ai?: boolean; pictures?: boolean; change?: Change; writer?: (asked: string) => { status: number } | object | null; wait?: () => Promise<void> } = {}) {
  const asked: { system: string; text: string }[] = [];
  const orders: Order[] = [];
  const draw = openAiPictures(orders);
  const clever = cleverEnough();
  const state = { down: 0 };
  const answer = likeOpenAi(async (req, res) => {
    if (state.down) return reply(res, state.down, { error: { message: "no" } });
    const system = String(req.json?.messages?.[0]?.content ?? "");
    const text = String(req.json?.messages?.at(-1)?.content ?? "");
    asked.push({ system, text });
    await o.wait?.();
    if (o.change && system.startsWith("You plan the marketing")) return streamAnswer(res, { text: JSON.stringify(o.change(planAnswer(text))) });
    const own = system.includes("You are the marketing writer") ? o.writer?.(text) : null;
    if (own && "status" in own) return reply(res, own.status as number, { error: { message: "no" } });
    if (own) return streamAnswer(res, { text: JSON.stringify(own) });
    return clever(req, res);
  });
  const server = await serve(async (req, res) => { if (!(await draw(req, res))) await answer(req, res); });
  later(server.close);
  const net = fakeFetch(() => ({ name: "Shop", guild_id: "g", reactions: [] }));
  const ctx = testApp({ fetch: net.fetch });
  const llm = new Llm(ctx);
  const studio = new Studio(ctx, llm);
  if (o.ai !== false) llm.create({ provider: o.pictures ? "openai" : "custom", baseUrl: `${server.url}/v1`, ...(o.pictures && { apiKey: "sk-test-0123456789" }), model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", summary: "A soup shop.", facts: ["Open 10:00 to 16:00"] });
  const account = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  const planner = new Planner(ctx, llm, new Results(ctx));
  later(() => planner.stop());
  const material = (n = 0) => JSON.parse(/<material>\n([\s\S]*)\n<\/material>/.exec(asked.filter((a) => a.system.startsWith("You plan"))[n]!.text)![1]!);
  return { ctx, llm, studio, planner, account, asked, orders, material, state, plans: () => one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM plans")!.n };
}

test("looking back: with nothing online, the app says nothing instead of guessing", async () => {
  const { ctx } = await setup();
  expect(lookBack(ctx)).toEqual({ findings: [], week: { posts: 0, before: 0, responses: null, views: null }, thin: true });
});

test("looking back: times, single posts, silence and broken posts, with the right numbers", async () => {
  const { ctx, account } = await setup();
  run(ctx.db, "UPDATE accounts SET created_at = ?", ctx.now() - 60 * DAY);
  // Mornings bring 10, evenings 2.
  for (const n of [2, 4, 6, 8]) online(ctx, account, day(n, "09:00"), 10, { text: `Morning ${n}` });
  for (const n of [3, 5, 7, 9]) online(ctx, account, day(n, "19:00"), 2, { text: `Evening ${n}` });
  const star = online(ctx, account, day(18, "09:00"), 30, { text: "The kitchen at six" });
  const flop = online(ctx, account, day(17, "19:00"), 1, { text: "Buy now" });
  online(ctx, account, day(22, "09:00"), null, { status: "failed", text: "Never out" });
  const quiet = (await connectAccount(ctx, "discord", { webhook: HOOK.replace("/1/", "/2/") })).id;
  run(ctx.db, "UPDATE accounts SET created_at = ? WHERE id = ?", ctx.now() - 60 * DAY, quiet);
  const { findings, week, thin } = lookBack(ctx);
  expect(thin).toBe(false);
  // 9 December, 19:00 is within the seven days before.
  expect(week).toEqual({ posts: 2, before: 1, responses: 31, views: null });
  const texts = findings.map((f) => `${f.id} ${f.text}`);
  expect(texts).toEqual(expect.arrayContaining([
    expect.stringMatching(/^g\d Posts in the morning \(5 to 11\) got \d+% more responses than usual \(5 posts\)\.$/),
    expect.stringMatching(/^b\d Posts in the evening \(18 to 22\) got \d+% fewer responses than usual \(5 posts\)\.$/),
    expect.stringMatching(/^g\d “The kitchen at six” on Discord got [\d.]+ times the usual responses of that channel: 30 likes\.$/),
    expect.stringMatching(/^b\d “Buy now” on Discord got only \d+% of the usual responses of that channel\.$/),
    expect.stringMatching(/^b\d “Never out” did not go out as planned\.$/),
  ]));
  expect(findings.find((f) => f.text.includes("kitchen"))!.postId).toBe(star);
  expect(findings.find((f) => f.text.includes("Buy now"))!.postId).toBe(flop);
  expect(findings.filter((f) => f.good).length).toBeLessThanOrEqual(4);
  expect(findings.filter((f) => !f.good).length).toBeLessThanOrEqual(4);
});

test("looking back: a new channel is not judged, only told what is certain", async () => {
  const { ctx, account } = await setup();
  online(ctx, account, day(19, "09:00"), 1, { text: "First" });
  online(ctx, account, day(20, "09:00"), 0, { text: "Second" });
  online(ctx, account, day(23, "09:00"), 0, { text: "Three hours old" });
  const { findings, thin } = lookBack(ctx);
  expect(thin).toBe(true);
  expect(findings.map((f) => f.text)).toEqual(["“First” on Discord has 1 like so far.", "“Second” on Discord got no response at all."]);
});

test("a figure that the AI made up does not reach the owner", () => {
  const material = "Posts in the morning got 40% more responses than usual (5 posts). Open 10:00 to 16:00.";
  expect(honest("Mornings work well. They bring 40% more. Kitchens bring 300% more! Open from 10:00.", material)).toBe("Mornings work well. They bring 40% more. Open from 10:00.");
  expect(honest("  No figures here.  ", "")).toBe("No figures here.");
  expect(honest("You doubled it 7 times.", "")).toBe("");
});

test("times: only in the coming week, in the future, and never two on one day", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  expect(spread(["2026-12-24T09:30", "2026-12-26T18:00", "2026-12-28T11:00"], now, "UTC")).toEqual(["2026-12-24T09:30", "2026-12-26T18:00", "2026-12-28T11:00"]);
  // Yesterday, the same day twice, a year off, nonsense, too soon today.
  expect(spread(["2026-12-22T09:30", "2026-12-24T18:00", "2027-12-24T08:00"], now, "UTC")).toEqual(["2026-12-24T09:30", "2026-12-25T18:00", "2026-12-26T08:00"]);
  expect(spread(["tomorrow", "2026-12-23T12:30", "2026-12-23T25:00"], now, "UTC")).toEqual(["2026-12-24T10:00", "2026-12-25T12:30", "2026-12-26T10:00"]);
  expect(spread(["2026-12-23T16:00"], now, "UTC")).toEqual(["2026-12-23T16:00"]);
  // An approved post is planned close by: the nearest quiet day. If every day is taken, the wish counts.
  const at = (d: number, time: string) => day(d, time);
  expect(spread(["2026-12-26T09:00", "2026-12-28T18:00"], now, "UTC", [at(26, "10:30"), at(28, "12:00")])).toEqual(["2026-12-27T09:00", "2026-12-28T18:00"]);
  expect(spread(["2026-12-26T09:00"], now, "UTC", [23, 24, 25, 26, 27, 28, 29, 30, 31].map((d) => at(d, "09:00")))).toEqual(["2026-12-26T09:00"]);
  // 12:00 in London is 21:00 in Tokyo, so 20:00 there is over.
  expect(spread(["2026-12-23T20:00"], now, "Asia/Tokyo")).toEqual(["2026-12-24T20:00"]);
});

test("a plan is three drafts that wait for the owner, with reasons that point to real findings", async () => {
  const { ctx, planner, account, asked, material, plans } = await setup({ change: (p) => ({ ...p, summary: `${p.summary} You will get 900 new customers.`, ideas: p.ideas.map((i, n) => (n === 0 ? { ...i, based_on: ["g1", "g99"], channels: ["discord/1", "tiktok/", "nowhere/7"] } : n === 2 ? { ...i, channels: ["nowhere/7"] } : i)) }) });
  const star = online(ctx, account, day(20, "09:00"), 7, { text: "Our kitchen" });
  const waiting = createPost(ctx, { title: "", campaign: "", text: "Christmas hours", mediaIds: [], targets: [{ network: "discord", accountId: account, text: null }], scheduledLocal: "2026-12-24T10:00" }, "user", true);
  approvePost(ctx, waiting.id);
  await planner.make("user");
  const { plan, problem, making, earlier } = planner.view();
  expect({ problem, making, earlier }).toEqual({ problem: null, making: null, earlier: [] });
  expect(plan!.summary).toMatch(/kitchen/i);
  expect(plan!.summary).not.toContain("900");
  expect(plan!.findings).toEqual([{ id: "g1", good: true, text: "“Our kitchen” on Discord has 7 likes so far.", postId: star }]);
  expect(plan!.ideas.map((i) => i.basis)).toEqual([["g1"], [], []]);
  expect(plan!.ideas.map((i) => i.post!.scheduledLocal)).toEqual(["2026-12-25T11:30", "2026-12-27T18:00", "2026-12-29T09:00"]);
  for (const { post } of plan!.ideas) {
    expect(post).toMatchObject({ status: "review", author: "agent", media: [] });
    expect(post!.targets).toMatchObject([{ network: "discord", accountId: account, status: "idle" }]);
    expect(one(ctx.db, "SELECT approved_at a FROM posts WHERE id = ?", post!.id)).toEqual({ a: null });
  }
  expect(new Set(plan!.ideas.map((i) => i.post!.text)).size).toBe(3);
  // One question for the plan and one for each draft, and their cost.
  expect(asked).toHaveLength(4);
  expect(plan!.cost).toBeCloseTo(4 * (120 * 2 + 40 * 10) / 1e6, 8);
  expect(plans()).toBe(1);
  expect(asked[0]!.system).toContain("Lunch Corner");
  expect(asked[0]!.text).toMatch(/^It is Wednesday 2026-12-23T12:00/);
  expect(material()).toMatchObject({ findings: [{ id: "g1", worked: expect.stringContaining("Our kitchen") }], channels: [{ id: "discord/1", name: "Discord" }], posts_of_the_last_weeks: [{ text: "Our kitchen", channels: ["Discord"] }], planned_already: [{ when: "2026-12-24T10:00", text: "Christmas hours" }], earlier_ideas: [] });
  // Asking the AI is all it does: no post left the app.
  expect(listPosts(ctx, { status: "approved" }).map((p) => p.id)).toEqual([waiting.id]);
});

test("the next plan knows what became of the last one, and does not pile up drafts", async () => {
  const { ctx, planner, account, material } = await setup();
  await planner.make("user");
  const [one1, two, three] = planner.view().plan!.ideas;
  planner.drop(one1!.id);
  expect(() => getPost(ctx, one1!.post!.id)).toThrow();
  expect(planner.view().plan!.ideas[0]).toMatchObject({ post: null, dropped: true });
  expect(() => planner.drop(one1!.id)).toThrow(/no longer exists/);
  approvePost(ctx, two!.post!.id);
  expect(() => planner.drop(two!.id)).toThrow(/approved already/);
  // The second one goes online and does well.
  run(ctx.db, "UPDATE posts SET status = 'finished' WHERE id = ?", two!.post!.id);
  run(ctx.db, "UPDATE post_targets SET status = 'sent', remote_id = 'x', sent_at = ? WHERE post_id = ?", ctx.now() + 4 * DAY, two!.post!.id);
  run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, '{\"likes\":12}', ?, ?, 0)", getPost(ctx, two!.post!.id).targets[0]!.id, ctx.now(), ctx.now() + 400 * DAY);
  ctx.clock.now += 7 * DAY;
  await planner.make("user");
  const { earlier, plan } = planner.view();
  expect(earlier.map((e) => [e.title, e.fate, e.responses])).toEqual([["Show how the soup is made", "dropped", null], ["Ask which soup should come back", "online", 12], ["Remind office workers of the opening hours", "unused", null]]);
  expect(material(1).earlier_ideas).toEqual([
    { idea: "Remind office workers of the opening hours", what_became_of_it: "the owner has not used it" },
    { idea: "Ask which soup should come back", what_became_of_it: "it went online", likes_comments_shares_saves: 12 },
    { idea: "Show how the soup is made", what_became_of_it: "the owner threw it away" },
  ]);
  // Nobody touched the third one, so it no longer asks for a yes, but it is still there.
  expect(getPost(ctx, three!.post!.id).status).toBe("draft");
  expect(plan!.ideas.map((i) => i.post!.status)).toEqual(["review", "review", "review"]);
  // A draft that the owner worked on keeps waiting.
  const mine = plan!.ideas[0]!.post!;
  ctx.clock.now += HOUR;
  updatePost(ctx, mine.id, { title: "Mine", campaign: "", text: "My own words", mediaIds: [], targets: [{ network: "discord", accountId: account, text: null }], scheduledLocal: "2027-01-08T10:00" }, "user", true);
  deletePost(ctx, plan!.ideas[1]!.post!.id);
  await planner.make("user");
  expect(getPost(ctx, mine.id)).toMatchObject({ status: "review", text: "My own words" });
  expect(planner.view().earlier.map((e) => e.fate)).toEqual(["unused", "deleted", "unused"]);
  expect(planner.view().plan!.ideas).toHaveLength(3);
});

test("every week by itself: off at first, then once each Monday, also when the app was closed", async () => {
  const { ctx, planner, plans, asked } = await setup();
  await planner.tick();
  ctx.clock.now += 14 * DAY;
  await planner.tick();
  expect([plans(), asked.length, planner.view().weekly]).toEqual([0, 0, { on: false, weekday: 1, at: "08:00", videos: true, next: null }]);
  // Wednesday, 6 January. Switching it on brings no plan for a Monday that is over.
  planner.setWeekly({ on: true, weekday: 1, at: "08:00" });
  await planner.tick();
  expect(plans()).toBe(0);
  expect(planner.view().weekly.next).toBe("2027-01-11T08:00");
  ctx.clock.now = Date.parse("2027-01-11T07:59:00Z");
  await planner.tick();
  expect(plans()).toBe(0);
  ctx.clock.now += 60_000;
  await planner.tick();
  await planner.tick();
  expect(plans()).toBe(1);
  expect(planner.view().weekly.next).toBe("2027-01-18T08:00");
  // Closed for two Mondays: one plan, not two, and the next Monday is the usual one.
  ctx.clock.now = Date.parse("2027-01-27T15:00:00Z");
  await planner.tick();
  await planner.tick();
  expect(plans()).toBe(2);
  expect(planner.view().weekly.next).toBe("2027-02-01T08:00");
  // Made by hand early on Monday: that is the plan of the week.
  ctx.clock.now = Date.parse("2027-02-01T06:00:00Z");
  await planner.make("user");
  expect(planner.view().weekly.next).toBe("2027-02-08T08:00");
  ctx.clock.now += 5 * HOUR;
  await planner.tick();
  expect(plans()).toBe(3);
  // Made by hand on a Thursday: Monday still brings one.
  ctx.clock.now = Date.parse("2027-02-04T06:00:00Z");
  await planner.make("user");
  expect(planner.view().weekly.next).toBe("2027-02-08T08:00");
  planner.setWeekly({ on: false, weekday: 1, at: "08:00" });
  ctx.clock.now += 30 * DAY;
  await planner.tick();
  expect(plans()).toBe(4);
});

test("a provider that is down is asked again an hour later, three times at most, and a wrong key never", async () => {
  const { ctx, planner, plans, state } = await setup();
  planner.setWeekly({ on: true, weekday: 4, at: "08:00" });
  state.down = 503;
  ctx.clock.now = Date.parse("2026-12-24T08:00:00Z");
  await planner.tick();
  expect(planner.view()).toMatchObject({ plan: null, problem: expect.stringMatching(/problem on its side.*again in an hour/), weekly: { next: "2026-12-24T09:00" } });
  await planner.tick();
  ctx.clock.now += HOUR;
  await planner.tick();
  expect(planner.view().weekly.next).toBe("2026-12-24T10:00");
  ctx.clock.now += HOUR;
  await planner.tick();
  expect(planner.view()).toMatchObject({ problem: expect.not.stringContaining("again in an hour"), weekly: { next: "2026-12-31T08:00" } });
  ctx.clock.now += 5 * HOUR;
  state.down = 0;
  await planner.tick();
  expect(plans()).toBe(0);
  ctx.clock.now = Date.parse("2026-12-31T08:00:00Z");
  state.down = 401;
  await planner.tick();
  expect(planner.view()).toMatchObject({ problem: expect.stringContaining("key was not accepted"), weekly: { next: "2027-01-07T08:00" } });
  state.down = 0;
  await planner.make("user");
  expect(planner.view()).toMatchObject({ problem: null, plan: { ideas: [{}, {}, {}] } });
}, 30_000);

test("without an AI, a business or a channel there is a hint instead of a bill", async () => {
  const { ctx, planner, account, asked } = await setup({ ai: false });
  expect(planner.view().needs).toEqual(["ai"]);
  expect(() => planner.make("user")).toThrow(/AI model/);
  removeAccount(ctx, account);
  saveBrain(ctx, EMPTY_BRAIN);
  expect(planner.view().needs).toEqual(["ai", "business", "channel"]);
  planner.setWeekly({ on: true, weekday: 1, at: "08:00" });
  ctx.clock.now += 7 * DAY;
  await planner.tick();
  expect(planner.view()).toMatchObject({ problem: expect.stringContaining("AI model"), weekly: { next: "2027-01-04T08:00" } });
  expect(asked).toHaveLength(0);
  expect(getBrain(ctx).name).toBe("");
});

test("one draft that fails does not spoil the others, and three that fail say why", async () => {
  let bad = /QUESTION/;
  const { ctx, planner, plans } = await setup({ writer: (text) => (bad.test(text) ? { status: 401 } : null) });
  await planner.make("user");
  expect(planner.view().plan).toMatchObject({ note: expect.stringMatching(/^One draft is missing\. The API key/), ideas: [{}, {}] });
  bad = /./;
  await planner.make("user");
  expect(plans()).toBe(1);
  expect(planner.view().problem).toMatch(/key was not accepted/);
  expect(all(ctx.db, "SELECT id FROM posts")).toHaveLength(2);
});

test("cancel: nothing is saved, and a second plan at the same time is refused", async () => {
  let go = () => {};
  const { ctx, planner, plans } = await setup({ wait: () => new Promise<void>((r) => (go = r)) });
  later(() => go());
  const done = planner.make("user");
  expect(() => planner.make("user")).toThrow(/already/);
  expect(planner.view().making).toMatch(/results|three/);
  await expect.poll(() => planner.view().making).toMatch(/three things/);
  planner.cancel();
  await done;
  expect(planner.view()).toMatchObject({ making: null, problem: null, plan: null });
  expect(plans()).toBe(0);
  // The app closes in the middle: the owner is told.
  const again = planner.make("user");
  await planner.stop();
  await again;
  expect(planner.view().problem).toMatch(/closed before/);
  expect(all(ctx.db, "SELECT id FROM posts")).toHaveLength(0);
});

test("a picture is made only on a click, and goes into the draft", async () => {
  const { ctx, planner, orders } = await setup({ pictures: true });
  await planner.make("user");
  expect(orders).toHaveLength(0);
  const [kitchen, question] = planner.view().plan!.ideas;
  const { post, problem } = await planner.paint(kitchen!.id);
  expect(problem).toBeNull();
  expect(orders).toHaveLength(1);
  expect(orders[0]!.prompt).toContain("pot of tomato soup");
  // The networks get what can be seen, not the order for the picture.
  expect(post.media[0]).toMatchObject({ alt: "Steam rises from a big pot of tomato soup in a small kitchen.", name: expect.stringMatching(/^Steam rises from a big pot /) });
  expect(post).toMatchObject({ id: kitchen!.post!.id, status: "review", media: [{ id: expect.any(Number) }], text: kitchen!.post!.text, scheduledLocal: kitchen!.post!.scheduledLocal });
  await expect(planner.paint(question!.id)).rejects.toThrow(/no picture/);
  // Approved while the picture is on its way: what was approved stays as it is.
  const hours = planner.view().plan!.ideas[2]!;
  const painting = planner.paint(hours.id);
  expect(planner.view().plan!.ideas[2]!.painting).toBe(true);
  expect(() => planner.drop(hours.id)).toThrow(/being made/);
  approvePost(ctx, hours.post!.id);
  await expect(painting).rejects.toThrow(/approved before the picture/);
  expect(getPost(ctx, hours.post!.id)).toMatchObject({ status: "approved", media: [] });
  expect(planner.view().plan!.ideas[2]!.painting).toBe(false);
});

test("Facebook, Instagram and Threads: Instagram waits for its picture, and is left out where there is none", async () => {
  const { ctx, planner, account, material } = await setup({ pictures: true, change: (p) => ({ ...p, ideas: p.ideas.map((i) => ({ ...i, channels: ["facebook/11", "instagram/12", "threads/13"] })) }) });
  removeAccount(ctx, account);
  for (const [id, network] of [[11, "facebook"], [12, "instagram"], [13, "threads"], [14, "youtube"], [15, "tiktok"]] as const) run(ctx.db, "INSERT INTO accounts (id, network, label, credentials, meta, created_at) VALUES (?, ?, 'Shop', ?, '{}', ?)", id, network, ctx.vault.encryptJson({}), ctx.now());
  await planner.make("user");
  expect(material().channels.map((c: { name: string; needs_a_picture: boolean }) => [c.name, c.needs_a_picture])).toEqual([["Facebook Pages", false], ["Instagram", true], ["Threads", false]]);
  const [kitchen, question] = planner.view().plan!.ideas;
  expect(kitchen!.post!.targets.map((t) => [t.network, t.problems.length])).toEqual([["facebook", 0], ["instagram", 1], ["threads", 0]]);
  expect(() => approvePost(ctx, kitchen!.post!.id)).toThrow(/picture/i);
  expect(question!.post!.targets.map((t) => t.network)).toEqual(["facebook", "threads"]);
  approvePost(ctx, question!.post!.id);
  const { post: { id } } = await planner.paint(kitchen!.id);
  // The real service sends the JPG that the app asks for. The stand-in can only draw PNG.
  run(ctx.db, "UPDATE media SET mime = 'image/jpeg'");
  expect(getPost(ctx, id).targets.map((t) => [t.network, ...t.problems])).toEqual([["facebook"], ["instagram"], ["threads"]]);
  approvePost(ctx, id);
  expect(getPost(ctx, id).status).toBe("approved");
});

test("channels that take only videos are not offered to the AI", async () => {
  const { ctx, planner, account } = await setup();
  removeAccount(ctx, account);
  expect(planner.view().needs).toEqual(["channel"]);
  // A network where the owner posts by hand counts, once they really do.
  const post = run(ctx.db, "INSERT INTO posts (text, status, created_at, updated_at) VALUES ('Hi', 'finished', ?, ?)", ctx.now(), ctx.now()).id;
  run(ctx.db, "INSERT INTO post_targets (post_id, network, assisted, status, sent_at) VALUES (?, 'reddit', 1, 'done', ?)", post, ctx.now());
  expect(planner.view().needs).toEqual([]);
  await planner.make("user");
  expect(planner.view().plan!.ideas[0]!.post!.targets).toMatchObject([{ network: "reddit", accountId: null }]);
});

test("over the web: the page starts a plan and does not wait for it", async () => {
  const server = await serve(cleverEnough());
  later(server.close);
  const s = site({}, fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch);
  await s.login();
  expect((await s.call("GET", "/api/plan")).json).toMatchObject({ plan: null, needs: ["ai", "business", "channel"], weekly: { on: false } });
  expect((await s.call("POST", "/api/plan")).status).toBe(409);
  s.llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto" });
  saveBrain(s.ctx, { ...EMPTY_BRAIN, name: "Lunch Corner" });
  await connectAccount(s.ctx, "discord", { webhook: HOOK });
  const started = await s.call("POST", "/api/plan");
  expect([started.status, started.json.plan]).toEqual([200, null]);
  expect(started.json.making).toBeTruthy();
  await expect.poll(async () => (await s.call("GET", "/api/plan")).json.plan?.ideas.length, { timeout: 5000 }).toBe(3);
  const { plan } = (await s.call("GET", "/api/plan")).json;
  // The price of this model is not known, so no price is claimed.
  expect(plan.cost).toBeNull();
  expect((await s.call("DELETE", `/api/plan/ideas/${plan.ideas[0].id}`)).json.plan.ideas[0]).toMatchObject({ post: null, dropped: true });
  expect((await s.call("DELETE", "/api/plan/ideas/999")).status).toBe(404);
  expect((await s.call("PUT", "/api/plan/weekly", { on: true, weekday: 9, at: "08:00" })).status).toBe(400);
  expect((await s.call("PUT", "/api/plan/weekly", { on: true, weekday: 1, at: "8" })).status).toBe(400);
  expect((await s.call("PUT", "/api/plan/weekly", { on: true, weekday: 1, at: "07:30" })).json.weekly).toMatchObject({ on: true, weekday: 1, at: "07:30", next: expect.stringMatching(/T07:30$/) });
});

test("what the owner chose on the page Competitors comes first in the plan, and is done after it", async () => {
  const { ctx, llm, planner, asked, material, state } = await setup();
  const c = (ctx.competitors = new Competitors(ctx, llm));
  later(() => c.stop());
  const id = await c.add({ name: "Soup House", site: "", about: "", places: [{ address: "https://www.facebook.com/souphouse" }] });
  const wish = (n: number, state = "planned") => run(ctx.db, "INSERT INTO competitor_events (competitor_id, kind, stamp, at, title, weight, why, move, state, topic, brief) VALUES (?, 'price', ?, ?, 'Soup House is cheaper', 2, '', '', ?, ?, ?)", id, `s${n}`, ctx.now() + n, state, `Topic ${n}`, `Show number ${n}.`).id;
  const ids = [wish(1), wish(2), wish(3), wish(4)];
  wish(5, "ignored");
  expect(planner.view().wishes.map((w) => w.topic)).toEqual(["Topic 1", "Topic 2", "Topic 3", "Topic 4"]);
  // A plan that fails uses nothing up.
  state.down = 401;
  await planner.make("user");
  expect(planner.view().wishes).toHaveLength(4);
  state.down = 0;
  asked.length = 0;
  await planner.make("user");
  expect(material().wanted_by_the_owner).toEqual([1, 2, 3].map((n) => ({ topic: `Topic ${n}`, order: `Show number ${n}.` })));
  const system = asked.find((a) => a.system.startsWith("You plan"))!.system;
  expect(system).toMatch(/Make the first ideas from them/);
  // The competitor itself stays out of it.
  expect(asked.map((a) => a.system + a.text).join("\n")).not.toContain("Soup House");
  expect(planner.view().wishes).toEqual([{ id: `e${ids[3]}`, topic: "Topic 4", why: "Soup House is cheaper" }]);
  // Without a wish, the AI hears nothing about it.
  c.events.mark(ids[3]!, "new");
  asked.length = 0;
  await planner.make("user");
  expect(material().wanted_by_the_owner).toBeUndefined();
  expect(asked.find((a) => a.system.startsWith("You plan"))!.system).not.toMatch(/wanted_by_the_owner/);
});

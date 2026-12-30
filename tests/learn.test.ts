import { expect, test } from "vitest";
import { connectAccount, removeAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import type { Ctx } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { Learn, nameless } from "../src/server/learn.ts";
import { Llm } from "../src/server/llm/service.ts";
import { playbook } from "../src/server/playbook.ts";
import { deletePost, getPost } from "../src/server/posts.ts";
import { resultsForAi } from "../src/server/results.ts";
import { writePost } from "../src/server/write.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { likeOpenAi, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";

function online(ctx: Ctx, account: number, daysAgo: number, likes: number, text: string, status = "sent"): number {
  const at = ctx.now() - daysAgo * DAY;
  const post = run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at) VALUES (?, '[]', 'finished', ?, ?, ?)", text, at, at, at).id;
  const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, sent_at) VALUES (?, 'discord', ?, 0, ?, ?, ?)", post, account, status, `m${post}`, at).id;
  run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, ?, ?, ?, 0)", target, JSON.stringify({ likes }), at + 80 * DAY, ctx.now() + 400 * DAY);
  return post;
}
function comment(ctx: Ctx, account: number, author: string, text: string, more: { kind?: string; daysAgo?: number; own?: boolean } = {}): number {
  const at = ctx.now() - (more.daysAgo ?? 1) * DAY;
  const post = one<{ id: number }>(ctx.db, "SELECT id FROM comment_posts")?.id ?? run(ctx.db, "INSERT INTO comment_posts (account_id, remote_id, text, at) VALUES (?, 'p', 'Soup', ?)", account, at).id;
  const talk = run(ctx.db, "INSERT INTO talks (post_id, top, last_at, kind) VALUES (?, ?, ?, ?)", post, `${author}${text}${at}`, at, more.kind ?? null).id;
  return run(ctx.db, "INSERT INTO comments (post_id, talk_id, remote_id, author, own, text, at, media) VALUES (?, ?, ?, ?, ?, ?, ?, 0)", post, talk, `r${talk}`, author, more.own ? 1 : 0, text, at).id;
}

type Answers = { write?: string; lessons?: object; questions?: object };
async function setup(o: { ai?: boolean; answers?: Answers } = {}) {
  const asked: { system: string; text: string }[] = [];
  const answers: Answers = o.answers ?? {};
  const state = { down: 0 };
  const server = await serve(likeOpenAi(async (req, res) => {
    const system = String(req.json?.messages?.[0]?.content ?? ""), text = String(req.json?.messages?.at(-1)?.content ?? "");
    asked.push({ system, text });
    if (state.down) return reply(res, state.down, { error: { message: "no" } });
    const body = system.startsWith("You are the marketing writer") ? { title: "", text: answers.write ?? "A kitchen wakes up, told anew.", versions: [{ network: "discord", text: answers.write ?? "Told anew for Discord.", title: "", settings: [] }] }
      : system.startsWith("You help the business") ? answers.lessons : answers.questions;
    return streamAnswer(res, { text: JSON.stringify(body) });
  }));
  later(server.close);
  const ctx = testApp({ fetch: fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch });
  const llm = new Llm(ctx);
  if (o.ai !== false) llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", summary: "A soup shop.", facts: ["Open 10:00 to 16:00"] });
  const account = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  const learn = new Learn(ctx, llm);
  later(() => learn.stop());
  return { ctx, llm, learn, account, asked, answers, state };
}
/** Five ordinary posts and one that did far better, all of them old. */
function oldPosts(ctx: Ctx, account: number, text = "At six the kitchen is still dark.") {
  for (let i = 0; i < 5; i++) online(ctx, account, 100 + i, 4, `Ordinary ${i}`);
  return online(ctx, account, 120, 30, text);
}

test("good old posts: only strong ones that are old enough, and what names a date comes last", async () => {
  const { ctx, learn, account } = await setup();
  const star = oldPosts(ctx, account);
  const offer = online(ctx, account, 130, 40, "20% off until 24 December!");
  online(ctx, account, 20, 50, "Strong, but young");
  online(ctx, account, 140, 45, "Strong, but the owner deleted it", "removed");
  const { list, from } = learn.view().again;
  expect(list.map((p) => [p.postId, p.dated])).toEqual([[star, false], [offer, true]]);
  expect(from).toBeNull();
  learn.hide(offer);
  expect(learn.view().again.list.map((p) => p.postId)).toEqual([star]);
});

test("good old posts: a young business learns when the first one is old enough", async () => {
  const { ctx, learn, account } = await setup();
  expect(learn.view().again).toEqual({ list: [], more: 0, from: null });
  online(ctx, account, 30, 9, "First");
  expect(learn.view().again.from!.slice(0, 10)).toBe(new Date(ctx.now() + 60 * DAY).toISOString().slice(0, 10));
});

test("an old post becomes a draft in new words, waits for the owner and is not suggested again", async () => {
  const { ctx, learn, account, asked } = await setup();
  const star = oldPosts(ctx, account);
  const post = await learn.again(star);
  expect(post).toMatchObject({ status: "review", author: "agent", text: "A kitchen wakes up, told anew.", targets: [{ network: "discord", accountId: account, status: "idle" }] });
  expect(Date.parse(`${post.scheduledLocal}:00Z`)).toBeGreaterThan(ctx.now());
  expect(asked[0]!.text).toContain("<old_post>\nAt six the kitchen is still dark.\n</old_post>");
  expect(asked[0]!.text).toMatch(/Leave out everything that belonged to that time/);
  expect(getPost(ctx, star).text).toBe("At six the kitchen is still dark.");
  expect(learn.view().again.list).toEqual([]);
  // Whoever deletes the draft gets the old post back on the list.
  deletePost(ctx, post.id);
  expect(learn.view().again.list.map((p) => p.postId)).toEqual([star]);
});

test("an old post: the same words, a second press and a missing channel", async () => {
  const { ctx, learn, account, answers } = await setup();
  const star = oldPosts(ctx, account);
  answers.write = "At six, the kitchen is still dark!";
  const first = learn.again(star);
  expect(learn.view().again.list[0]!.writing).toBe(true);
  expect(() => learn.again(star)).toThrow(/being written already/);
  await expect(first).rejects.toThrow(/old words/);
  expect(all(ctx.db, "SELECT 1 FROM posts WHERE author = 'agent'")).toHaveLength(0);
  expect(learn.view().again.list[0]!.writing).toBe(false);
  removeAccount(ctx, account);
  await expect(learn.again(star)).rejects.toThrow(/Connect one first/);
  const next = (await connectAccount(ctx, "discord", { webhook: HOOK.replace("/1/", "/2/") })).id;
  answers.write = "Something new";
  expect((await learn.again(star)).targets.map((t) => t.accountId)).toEqual([next]);
  expect(() => learn.again(999)).toThrow(/no longer on the list/);
});

test("why it worked: explained once, without invented numbers, and used by the writer", async () => {
  const { ctx, llm, learn, account, asked, answers } = await setup();
  for (let i = 0; i < 5; i++) online(ctx, account, 10 + i, 4, `Ordinary ${i}`);
  const star = online(ctx, account, 9, 30, "The kitchen at six. Call Ana on +44 7700 900123.");
  expect(learn.view().strong.map((s) => s.postId)).toEqual([star]);
  answers.lessons = { posts: [{ id: "p1", why: "It probably opens with a real moment. It got 900% more views.", again: "Open with one moment from the day." }] };
  await learn.explain();
  const { lessons, strong, cost } = learn.view();
  expect(strong).toEqual([]);
  expect(cost.lessons).toBeGreaterThan(0);
  expect(lessons).toMatchObject([{ postId: star, why: "It probably opens with a real moment.", rule: "Open with one moment from the day.", own: false }]);
  expect(asked[0]!.text).toContain("Ordinary 1");
  expect(asked[0]!.text).not.toContain("900123");
  expect(() => learn.explain()).toThrow(/no new post/);

  learn.addLesson("Photos with our team do well");
  expect(playbook(ctx)).toEqual(["Photos with our team do well", "Open with one moment from the day."]);
  await writePost(ctx, llm, { brief: "New soup", targets: [{ network: "discord", accountId: account }], hasMedia: false });
  expect(asked.at(-1)!.system).toContain("- Photos with our team do well\n- Open with one moment from the day.");
  expect(resultsForAi(ctx, 30)).toMatchObject({ learned_from_strong_posts: ["Photos with our team do well", "Open with one moment from the day."] });

  // Removed is removed, and its post is not paid for again.
  learn.changeLesson(lessons[0]!.id, "Open with one moment");
  expect(learn.view().lessons.find((l) => l.id === lessons[0]!.id)).toMatchObject({ rule: "Open with one moment", own: true });
  learn.removeLesson(lessons[0]!.id);
  expect(learn.view()).toMatchObject({ strong: [], lessons: [{ rule: "Photos with our team do well" }] });
  expect(() => learn.changeLesson(lessons[0]!.id, "Something")).toThrow(/no longer there/);
});

test("why it worked: a post that the AI could not explain leaves no note and is not asked about twice", async () => {
  const { ctx, learn, account, answers } = await setup();
  for (let i = 0; i < 5; i++) online(ctx, account, 10 + i, 4, `Ordinary ${i}`);
  online(ctx, account, 9, 30, "Luck");
  answers.lessons = { posts: [] };
  await learn.explain();
  expect(learn.view()).toMatchObject({ strong: [], lessons: [], problem: null });
});

test("names, addresses and phone numbers stay in the app", () => {
  expect(nameless("@ana.b ask ana@corner.example or +44 (0)7700 900123, open 10:00")).toBe("(name) ask (email) or (number), open 10:00");
  expect(nameless("Soup for 6,50 € in 2026")).toBe("Soup for 6,50 € in 2026");
});

test("what people ask: the app counts people, not comments, and believes no invented id", async () => {
  const { ctx, learn, account, asked, answers } = await setup();
  const comp = new Competitors(ctx, new Llm(ctx));
  ctx.competitors = comp;
  later(() => comp.stop());
  comment(ctx, account, "Ana", "Is it vegan?");
  expect(() => learn.ask()).toThrow(/too few/);
  comment(ctx, account, "ana", "And the pumpkin one, vegan?");
  comment(ctx, account, "Ben", "@ana vegan would be great");
  comment(ctx, account, "Cem", "Why so cold yesterday?");
  comment(ctx, account, "Dora", "Lovely!", { kind: "praise" });
  comment(ctx, account, "Shop", "Thank you", { own: true });
  comment(ctx, account, "Old", "Too old", { daysAgo: 95 });
  expect(learn.view().questions).toMatchObject({ comments: 4, fresh: 4, local: null });
  answers.questions = { topics: [
    { topic: "Cold soup", kind: "problem", comments: ["c1", "c77", "x"], answered: false, brief: "Say how the soup stays hot. 95 of 100 people like it." },
    { topic: "Which soups are vegan", kind: "question", comments: ["c1", "c2", "c3", "c4"], answered: true, brief: "Name the vegan soups." },
    { topic: "Nobody said this", kind: "wish", comments: ["c50"], answered: false, brief: "Invented" },
  ] };
  await learn.ask();
  const { list, fresh } = learn.view().questions;
  expect(list).toMatchObject([
    { topic: "Which soups are vegan", people: 2, known: true, planned: false },
    { topic: "Cold soup", people: 1, known: false, brief: "Say how the soup stays hot." },
  ]);
  expect(list[0]!.examples).toHaveLength(2);
  expect(fresh).toBe(0);
  expect(asked[0]!.text).not.toMatch(/ana|ben|lovely|thank you|too old/i);

  learn.plan(list[0]!.id);
  expect(learn.view().questions.list[0]!.planned).toBe(true);
  expect(comp.wishes()).toMatchObject([{ topic: "Which soups are vegan", why: "2 people wrote about it in the last 90 days." }]);
  expect(() => learn.plan(list[0]!.id)).toThrow(/already/);

  // What is not useful does not come back.
  learn.dropQuestion(list[1]!.id);
  await learn.ask();
  expect(asked.at(-1)!.text).toContain("Cold soup");
  expect(learn.view().questions.list.map((q) => q.topic)).toEqual(["Which soups are vegan"]);
});

test("by itself: off at first, once a week, and only when there is something new", async () => {
  const { ctx, learn, account, asked, answers, state } = await setup();
  for (const n of ["a", "b", "c"]) comment(ctx, account, n, `Question ${n}?`);
  answers.questions = { topics: [{ topic: "Questions", kind: "question", comments: ["c1", "c2", "c3"], answered: false, brief: "Answer them." }] };
  await learn.tick();
  expect(asked).toHaveLength(0);
  learn.setAuto(true);
  await learn.idle();
  expect(asked).toHaveLength(1);
  ctx.clock.now += 8 * DAY;
  await learn.tick();
  expect(asked).toHaveLength(1); // Nothing new.
  comment(ctx, account, "d", "Question d?", { daysAgo: 0 });
  await learn.tick();
  expect(asked).toHaveLength(1); // It looks again a day later.
  ctx.clock.now += DAY;
  state.down = 401;
  await learn.tick();
  const tried = asked.length;
  expect(learn.view().problem).toBeTruthy();
  expect(learn.view().questions.list).toHaveLength(1);
  await learn.tick();
  expect(asked).toHaveLength(tried);
  state.down = 0;
  ctx.clock.now += DAY + 1;
  await learn.tick();
  expect(learn.view()).toMatchObject({ problem: null, busy: null, questions: { fresh: 0 } });
  await learn.tick();
  expect(asked).toHaveLength(tried + 1);
});

test("the page over the web, without an AI", async () => {
  const s = site();
  await s.login();
  const got = await s.call("GET", "/api/learn");
  expect(got.json).toMatchObject({ again: { list: [] }, lessons: [], auto: false, hasAi: false });
  expect((await s.call("POST", "/api/learn/ask")).status).toBe(409);
  expect((await s.call("POST", "/api/learn/explain")).status).toBe(409);
  expect((await s.call("POST", "/api/learn/posts/1")).status).toBe(409);
  expect((await s.call("POST", "/api/learn/lessons", { rule: " " })).status).toBe(400);
  const { json } = await s.call("POST", "/api/learn/lessons", { rule: "Short first line" });
  expect(json.lessons).toMatchObject([{ rule: "Short first line", own: true }]);
  expect((await s.call("DELETE", `/api/learn/lessons/${json.lessons[0].id}`)).json.lessons).toEqual([]);
});

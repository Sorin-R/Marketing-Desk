import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { all, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { deletePost, listPosts } from "../src/server/posts.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { likeOpenAi, mailServer, reply, serve, streamAnswer } from "./helpers/fake-services.ts";

const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const LETTER = "Good morning,\n\nour soups cook for six hours, and you can taste that in every bowl we serve.\n\nSoup House does it too. Save 40% this week.\n\nCome in and try one today.";

async function setup(mail = false) {
  const asked: { system: string; text: string }[] = [], state = { fail: 0, wrote: 0, hold: Promise.resolve() as Promise<unknown>, brief: (n: number) => `Show how the soup is made, part ${["one", "two", "three", "four"][n]}, and invite people to come in.` };
  const server = await serve(likeOpenAi(async (req, res) => {
    const system = String(req.json.messages[0].content), text = String(req.json.messages.at(-1).content);
    asked.push({ system, text });
    if (system.startsWith("Something happened at a competitor")) return streamAnswer(res, { text: JSON.stringify({ topic: "Slow cooking", brief: "Tell why a soup needs six hours." }) });
    if (system.startsWith("You plan a small campaign")) {
      await state.hold;
      const n = Number(/Make exactly (\d)/.exec(system)![1]);
      const channels = (JSON.parse(/<order>\n([\s\S]*)\n<\/order>/.exec(text)![1]!) as { channels: { id: string }[] }).channels;
      return streamAnswer(res, { text: JSON.stringify({ title: "Six hours for one soup", posts: Array.from({ length: n }, (_, i) => ({ title: `Part ${i}`, why: "It shows the work.", brief: state.brief(i), channels: [channels[0]!.id, "unknown:9"], when: `2026-12-${24 + i * 3}T10:00`, picture: "" })), letter: { subject: "Our soups take their time", text: LETTER } }) });
    }
    if (++state.wrote === state.fail) return reply(res, 401, { error: { message: "no" } }, { "x-should-retry": "false" });
    return streamAnswer(res, { text: JSON.stringify({ title: `Soup ${state.wrote}`, text: "Our soup cooks for six hours.", versions: [] }) });
  }));
  later(server.close);
  const ctx = testApp({ fetch: fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch }), llm = new Llm(ctx), c = new Competitors(ctx, llm);
  later(() => c.stop());
  const ready = async () => {
    llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1 });
    saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "Soups in Leith, cooked for six hours." });
    await connectAccount(ctx, "discord", { webhook: HOOK });
    if (mail) {
      const post = await mailServer([], Infinity);
      later(post.close);
      await connectAccount(ctx, "email", { host: "localhost", port: String(post.port), from: "a@corner.example", fromName: "Corner Kitchen", address: "1 Street", recipients: "b@example.com", consent: true });
    }
  };
  const id = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('Soup House', '', '', 1)").id;
  const event = run(ctx.db, "INSERT INTO competitor_events (competitor_id, kind, stamp, at, title, after, weight, why, move) VALUES (?, 'offer', 's', ?, 'Soup House gives 40% off', 'Get forty percent off every soup this week only', 3, '', '')", id, ctx.now()).id;
  return { ctx, c, a: c.answers, asked, state, ready, event, id };
}

test("an event becomes several posts and a letter, all waiting for the owner, without a word of the competitor", async () => {
  const s = await setup();
  expect(s.a.view()).toMatchObject({ needs: ["ai", "business", "channel"], list: [], working: null, mail: false });
  expect(() => s.a.make(s.event, { posts: 3, days: 14, letter: true })).toThrow("Add an AI model first");
  await s.ready();
  const done = s.a.make(s.event, { posts: 3, days: 14, letter: true });
  expect(s.a.view().working).toMatchObject({ event: s.event, title: "Soup House gives 40% off" });
  expect(() => s.a.make(s.event, { posts: 2, days: 7, letter: false })).toThrow("Another answer is being written");
  await done;
  const v = s.a.view();
  expect(v).toMatchObject({ working: null, problem: null });
  const [made] = v.list;
  expect(made).toMatchObject({ title: "Six hours for one soup", event: { id: s.event, competitor: "Soup House" }, cost: expect.any(Number), note: null });
  expect(made!.posts.map((p) => [p.status, p.channels])).toEqual([["review", ["Discord"]], ["review", ["Discord"]], ["review", ["Discord"]]]);
  // Three different days, all of them in the next two weeks.
  const days = made!.posts.map((p) => new Date(p.at!).toISOString().slice(0, 10));
  expect(new Set(days).size).toBe(3);
  expect(days.every((d) => d > "2026-12-23" && d <= "2027-01-06")).toBe(true);
  // Its name and an invented discount are gone from the letter, and its paragraphs are still there. Nothing sends it.
  expect(made!.letter).toEqual({ subject: "Our soups take their time", text: "Good morning,\n\nour soups cook for six hours, and you can taste that in every bowl we serve.\n\nCome in and try one today.", postId: null });
  expect(listPosts(s.ctx, {}).every((p) => p.campaign === "Six hours for one soup" && p.author === "agent" && p.status === "review")).toBe(true);
  // Only the first question knows what the competitor did.
  expect(s.asked.slice(1).map((x) => x.system + x.text).join()).not.toMatch(/Soup House|40%|forty/);
  expect(all(s.ctx.db, "SELECT state FROM competitor_events")).toEqual([{ state: "used" }]);
  // Deleted posts leave the list, and the campaign can go without its posts.
  deletePost(s.ctx, made!.posts[0]!.id);
  expect(s.a.view().list[0]!.posts).toHaveLength(2);
  s.a.remove(made!.id);
  expect([s.a.view().list, listPosts(s.ctx, {}).length]).toEqual([[], 2]);
});

test("with a mailing list the letter waits as a post, and what fails is said", async () => {
  const s = await setup(true);
  await s.ready();
  s.state.fail = 2;
  await s.a.make(s.event, { posts: 3, days: 7, letter: true });
  const [made] = s.a.view().list;
  expect(s.a.view().mail).toBe(true);
  expect(made!.posts).toHaveLength(2);
  expect(made!.note).toContain("One post is missing.");
  const letter = listPosts(s.ctx, {}).find((p) => p.targets.some((t) => t.network === "email"))!;
  expect(made!.letter!.postId).toBe(letter.id);
  expect(letter).toMatchObject({ status: "review", title: "Our soups take their time" });
  // Removing the competitor leaves the campaign.
  s.c.remove(s.id);
  expect(s.a.view().list[0]).toMatchObject({ event: null, posts: [{}, {}] });
});

test("nothing is made when the AI repeats the competitor, or when the owner stops it", async () => {
  const s = await setup();
  await s.ready();
  s.state.brief = () => "Get forty percent off every soup this week only.";
  await s.a.make(s.event, { posts: 2, days: 7, letter: false });
  expect(s.a.view()).toMatchObject({ list: [], problem: expect.stringContaining("too close to the words") });
  let go = () => {};
  s.state.hold = new Promise<void>((r) => { go = r; });
  const done = s.a.make(s.event, { posts: 2, days: 7, letter: false });
  await expect.poll(() => s.a.view().working?.stage).toBe("Choosing the posts");
  s.a.cancel();
  go();
  await done;
  expect(s.a.view()).toMatchObject({ list: [], problem: null, working: null });
  expect(listPosts(s.ctx, {})).toEqual([]);
  expect(all(s.ctx.db, "SELECT state FROM competitor_events")).toEqual([{ state: "new" }]);
});

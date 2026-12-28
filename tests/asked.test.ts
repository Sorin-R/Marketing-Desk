import { expect, test } from "vitest";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { all, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";
import { likeOpenAi, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;
const Q = "Where can I get soup in Leith?", Q2 = "Who bakes sourdough in Leith?";

async function setup() {
  const state = { asked: [] as string[], systems: [] as string[], fail: 0, answer: (_q: string, _n: number) => "Try **Soup House** or Miller’s Bowls. See www.corner.example too.", others: ["Miller’s Bowls", "Invented Place", "soup house"], hold: null as Promise<unknown> | null };
  const server = await serve(likeOpenAi(async (req, res) => {
    const system = String(req.json.messages[0].content), text = String(req.json.messages.at(-1).content);
    if (system.startsWith("The answers below")) return streamAnswer(res, { text: JSON.stringify({ names: state.others }) });
    if (system.startsWith("Write eight questions")) return streamAnswer(res, { text: JSON.stringify({ questions: [Q, "Is Corner Kitchen good?", "Soup House or another one?", Q2] }) });
    state.asked.push(text);
    state.systems.push(system);
    await state.hold;
    if (state.fail && state.asked.length > state.fail) return reply(res, 401, { error: { message: "no" } }, { "x-should-retry": "false" });
    return streamAnswer(res, { text: state.answer(text, state.asked.length), searches: [["https://guide.example/soup?utm_source=openai", "https://guide.example/other", "https://soup-house.example/menu"]] });
  }));
  later(server.close);
  const ctx = testApp({ fetch: fakeNetworks().fetch }), llm = new Llm(ctx);
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "Soups in Leith.", website: "https://www.corner.example", countries: ["Scotland"] });
  const c = new Competitors(ctx, llm);
  later(() => c.stop());
  const add = (label = "OpenAI") => llm.create({ provider: "openai", label, baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1 }).id;
  const rival = (name: string, address = "") => run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES (?, ?, '', 1)", name, address).id;
  return { ctx, llm, c, a: c.asked, state, add, rival };
}

test("the questions name nobody, and the AI does not hear who wants to know", async () => {
  const s = await setup();
  s.rival("Soup House", "https://soup-house.example");
  expect(s.a.view()).toMatchObject({ models: [], hasAi: false, run: null, rough: null });
  expect(() => s.a.ask()).toThrow("Choose at least one question");
  s.add();
  expect(() => s.a.save({ questions: ["Is corner kitchen good?"], times: 1, models: [], monthly: false })).toThrow("Leave the name “Corner Kitchen” out");
  expect(() => s.a.save({ questions: ["Is Soup House good?"], times: 1, models: [], monthly: false })).toThrow("Soup House");
  // The app leaves out suggestions that name somebody.
  expect(await s.a.suggest()).toEqual([Q, Q2]);
  s.a.save({ questions: [`  ${Q} `, Q.toUpperCase(), Q2, ""], times: 2, models: [99], monthly: false });
  expect(s.a.setup()).toEqual({ questions: [Q.toUpperCase(), Q2], times: 2, models: [], monthly: false });
  await s.a.ask();
  expect(s.state.asked).toHaveLength(4);
  expect(s.state.systems.join() + s.state.asked.join()).not.toMatch(/Corner|Soup House|marketing/i);
});

test("the app counts who is named, by the name or the website, and drops invented names", async () => {
  const s = await setup();
  s.add();
  const id = s.rival("Soup House", "https://soup-house.example");
  s.state.answer = (_q, n) => (n % 2 ? "Try **Soup House** or Miller’s Bowls. See www.corner.example too." : "I would go to the Soup House.");
  s.a.save({ questions: [Q], times: 4, models: [], monthly: false });
  await s.a.ask();
  const r = s.a.view().run!;
  expect(r).toMatchObject({ answers: 4, planned: 4, problem: null, cost: expect.any(Number) });
  expect(r.who).toEqual([
    { key: `c${id}`, name: "Soup House", competitorId: id, own: false, named: 4 }, { key: "own", name: "Corner Kitchen", competitorId: null, own: true, named: 2 }, { key: "nmiller’s bowls", name: "Miller’s Bowls", competitorId: null, own: false, named: 2 },
  ]);
  expect(r.sources).toEqual([{ host: "guide.example", url: expect.any(String), answers: 4, whose: null }, { host: "soup-house.example", url: "https://soup-house.example/menu", answers: 4, whose: "Soup House" }]);
  expect(r.questions[0]).toMatchObject({ of: 4, own: 2 });
  // Whoever comes onto the list later is found in older answers too, and stands there once.
  const miller = s.rival("Miller’s Bowls");
  expect(s.a.view().run!.who.filter((w) => w.name === "Miller’s Bowls")).toEqual([expect.objectContaining({ competitorId: miller, named: 2 })]);
  // The question becomes an idea for the weekly plan.
  s.a.plan(Q);
  expect(s.c.wishes()).toEqual([expect.objectContaining({ topic: Q, why: "AI assistants named you in 2 of 4 answers to this question." })]);
  expect(s.a.view().rough).toEqual([expect.any(Number), expect.any(Number)]);
});

test("a run that stops keeps its answers and asks only the rest later", async () => {
  const s = await setup();
  s.add();
  s.a.save({ questions: [Q, Q2], times: 3, models: [], monthly: false });
  s.state.fail = 2;
  await s.a.ask();
  const r = s.a.view().run!;
  expect(r).toMatchObject({ planned: 6, problem: expect.stringMatching(/key/i) });
  expect(r.answers).toBe(2);
  const before = s.state.asked.length;
  s.state.fail = 0;
  await s.a.goOn(r.id);
  expect(s.a.view().run).toMatchObject({ id: r.id, answers: 6, problem: null });
  expect(s.state.asked.length - before).toBe(4);
  s.a.remove(r.id);
  expect(all(s.ctx.db, "SELECT * FROM asked_answers")).toEqual([]);
  // Cancelling.
  let go = () => {};
  s.state.hold = new Promise<void>((ok) => (go = ok));
  const done = s.a.ask();
  expect(s.a.view().working).toEqual({ done: 0, of: 6 });
  expect(() => s.a.ask()).toThrow("still asking");
  s.a.cancel();
  go();
  await done;
  expect(s.a.view().run).toMatchObject({ answers: 0, problem: "You stopped it." });
});

test("every month by itself, but only within the limit and after a first time", async () => {
  const s = await setup();
  s.add();
  const base = s.ctx.now();
  s.a.save({ questions: [Q], times: 1, models: [], monthly: true });
  expect(s.a.view()).toMatchObject({ next: null, waits: expect.stringContaining("Start it once yourself") });
  await s.a.tick();
  expect(s.state.asked).toHaveLength(0);
  await s.a.ask();
  expect(s.a.view().next).toBe(s.a.view().run!.at + 30 * DAY);
  await s.a.tick();
  expect(s.state.asked).toHaveLength(1);
  s.ctx.now = () => base + 31 * DAY;
  run(s.ctx.db, "UPDATE asked_runs SET cost = 500");
  expect(s.a.view().waits).toContain("monthly limit");
  await s.a.tick();
  expect(s.state.asked).toHaveLength(1);
  run(s.ctx.db, "UPDATE asked_runs SET cost = 0.001");
  await s.a.tick();
  expect(s.state.asked).toHaveLength(2);
  expect(s.a.view().history).toHaveLength(2);
  expect(s.c.events.view().spent.dollars).toBeGreaterThan(0);
});

test("several AIs are asked, and the routes work", async () => {
  const s = await setup();
  const { call, desk } = site({}, fakeNetworks().fetch);
  await call("POST", "/api/auth/setup", { name: "Owner", password: "a long password 1", place: "local" });
  const { llm, competitors, ctx } = desk.first();
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "Soups." });
  const { baseUrl } = s.llm.get(s.add());
  const [first, second] = ["First", "Second"].map((label) => llm.create({ provider: "openai", label, baseUrl, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1 }).id);
  expect((await call("PUT", "/api/competitors/asked", { questions: [Q], times: 9, models: [], monthly: false })).status).toBe(400);
  const saved = await call("PUT", "/api/competitors/asked", { questions: [Q], times: 1, models: [first, second], monthly: false });
  expect(saved.json.models.map((m: any) => m.on)).toEqual([true, true]);
  expect((await call("POST", "/api/competitors/asked")).json.working).toMatchObject({ of: 2 });
  await competitors.asked.idle();
  const { json } = await call("GET", "/api/competitors/asked");
  expect(json.run.models).toEqual(["First", "Second"]);
  expect(json.run.questions[0].answers.map((x: any) => x.model)).toEqual(["First", "Second"]);
  expect((await call("DELETE", `/api/competitors/asked/${json.run.id}`)).json.run).toBeNull();
});

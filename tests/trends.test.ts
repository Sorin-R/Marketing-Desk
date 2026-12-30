import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { all, one, run } from "../src/server/db.ts";
import type { News } from "../src/server/feeds.ts";
import { Llm } from "../src/server/llm/service.ts";
import { NotRead } from "../src/server/sources.ts";
import { Trends } from "../src/server/trends.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { likeOpenAi, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Found = { topic: string; news: string[]; works: string; why: string; brief: string };

async function setup(o: { ai?: boolean } = {}) {
  const ctx = testApp({ fetch: fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch });
  const asked: { system: string; text: string }[] = [], state = { down: 0, trends: [] as Found[] };
  const server = await serve(likeOpenAi((req, res) => {
    asked.push({ system: String(req.json?.messages?.[0]?.content ?? ""), text: String(req.json?.messages?.at(-1)?.content ?? "") });
    return state.down ? reply(res, state.down, { error: { message: "no" } }) : streamAnswer(res, { text: JSON.stringify({ trends: state.trends }) });
  }));
  later(server.close);
  const llm = new Llm(ctx);
  if (o.ai !== false) llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", summary: "A soup shop.", facts: ["Open from 10:00"] });
  const competitors = new Competitors(ctx, llm);
  ctx.competitors = competitors;
  const trends = new Trends(ctx, llm);
  later(async () => { await trends.stop(); await competitors.stop(); });
  const web: { lists: Record<string, News[]>; problem: Error | null; read: number } = { lists: {}, problem: null, read: 0 };
  trends.visitor.open = (async (url: string) => ({ url, status: 200, text: `<title>Paper</title><link rel='alternate' type='application/rss+xml' href='/feed.xml'>`, type: "text/html" })) as never;
  trends.visitor.feed = async (url) => { web.read++; if (web.problem) throw web.problem; return web.lists[new URL(url).hostname] ?? null; };
  const news = (id: string, title: string, ago = 1, text = "First words."): News => ({ id, title, text, url: `https://news.example/${id}`, at: ctx.now() - ago * DAY });
  web.lists["trade.example"] = [news("a", "Lentils become popular"), news("b", "New rules for ovens"), news("c", "Old story", 30)];
  web.lists["town.example"] = [news("d", "Why everybody cooks lentils now"), news("e", "The market moves on Friday")];
  return { ctx, llm, trends, asked, state, web, news, competitors };
}
const both = async (t: Trends) => { await t.add("trade.example"); await t.add("https://town.example"); };
const lentils: Found = { topic: "Lentils are popular", news: ["n1", "n2", "n9"], works: "", why: "Your guests like lentils. Sales grew by 80 percent.", brief: "Show how the shop cooks its lentil soup. It costs 99 euros." };

test("only websites that the owner chose are read, and old news stays outside", async () => {
  const { trends, web, asked } = await setup();
  expect(trends.view()).toMatchObject({ sources: [], news: 0, local: null, busy: false });
  await both(trends);
  expect(trends.view()).toMatchObject({ sources: [{ name: "trade.example", address: "https://trade.example/feed.xml", problem: null }, { name: "town.example" }], news: 4, fresh: 4 });
  await expect(trends.add("trade.example")).rejects.toThrow(/on the list already/);
  await expect(trends.add("nothing")).rejects.toThrow(/Type the address/);
  // They were read a moment ago, so nothing is asked again so soon.
  const { read } = web;
  await trends.tick();
  expect([web.read, asked.length]).toEqual([read, 0]);
  trends.remove(trends.view().sources[0]!.id);
  expect(trends.view()).toMatchObject({ sources: [{ name: "town.example" }], news: 2 });
});

test("the AI chooses, but numbers and websites are counted by the app", async () => {
  const { ctx, trends, state, asked } = await setup();
  const account = (await connectAccount(ctx, "discord", { webhook: "https://discord.com/api/webhooks/1/secret-hook" })).id;
  for (let i = 0; i < 6; i++) {
    const at = ctx.now() - (10 + i) * DAY, text = i ? `Ordinary ${i}` : "Our lentils simmer for hours";
    const post = run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at) VALUES (?, '[]', 'finished', ?, ?, ?)", text, at, at, at).id;
    const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, sent_at) VALUES (?, 'discord', ?, 0, 'sent', ?, ?)", post, account, `m${i}`, at).id;
    run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, ?, ?, ?, 0)", target, JSON.stringify({ likes: i ? 4 : 40 }), ctx.now(), ctx.now() + 400 * DAY);
  }
  await both(trends);
  state.trends = [{ ...lentils, news: ["n1", "n2", "n9"], works: "w1" }, { topic: "Same headline again", news: ["n1"], works: "", why: "x", brief: "y" }];
  trends.look();
  expect(() => trends.look()).toThrow(/already/);
  await trends.idle();
  const v = trends.view();
  expect(v).toMatchObject({ fresh: 0, news: 4, problem: null, cost: expect.any(Number), local: "2026-12-23T12:00" });
  // An invented number is gone, and one headline belongs to one topic.
  expect(v.list).toHaveLength(1);
  expect(v.list[0]).toMatchObject({ topic: "Lentils are popular", papers: 2, why: "Your guests like lentils.", fits: expect.stringMatching(/^Your post “Our lentils.*” got [\d.]+ times the usual responses\.$/), planned: false });
  expect(v.list[0]!.brief).toMatch(/^Show how the shop cooks its lentil soup\.\nThe news behind it: “.*” \((trade|town)\.example\)\.\n.*claim nothing else/);
  expect(asked).toHaveLength(1);
  expect(asked[0]!.text).toContain("Our lentils simmer");
  expect(asked[0]!.text).not.toContain("Old story");
});

test("a topic goes into the weekly plan, and an unwanted one does not come back", async () => {
  const { ctx, trends, state, competitors } = await setup();
  await both(trends);
  state.trends = [lentils];
  trends.look();
  await trends.idle();
  const [t] = trends.view().list;
  trends.plan(t!.id);
  expect(competitors.wishes()).toMatchObject([{ topic: "Lentils are popular", why: "It is in the news on 2 of your websites." }]);
  expect(trends.view().list[0]!.planned).toBe(true);
  expect(() => trends.plan(t!.id)).toThrow(/in the next plan already/);
  trends.hide(t!.id);
  trends.look();
  await trends.idle();
  expect(trends.view().list).toEqual([]);
  expect(one(ctx.db, "SELECT news FROM trends WHERE hidden = 1")).toEqual({ news: "[]" });
  expect(() => trends.plan(t!.id)).toThrow(/no longer on the list/);
});

test("by itself it asks only when the owner allowed it and something is new", async () => {
  const { ctx, trends, state, asked, web, news } = await setup();
  await both(trends);
  state.trends = [lentils];
  trends.setAuto(true);
  await trends.idle(); await trends.tick(); await trends.idle();
  expect(asked).toHaveLength(1);
  ctx.clock.now += 3 * DAY + 1;
  await trends.tick(); await trends.idle();
  expect(asked).toHaveLength(1);
  web.lists["town.example"] = ["f", "g", "h"].map((id) => news(id, `New ${id}`, 0.1));
  ctx.clock.now += 6 * HOUR + 1;
  state.down = 400;
  await trends.tick(); await trends.idle();
  const after = asked.length;
  expect(after).toBeGreaterThan(1);
  expect(trends.view()).toMatchObject({ problem: expect.any(String), list: [{ topic: "Lentils are popular" }] });
  // A failure does not cost money again and again.
  await trends.tick(); await trends.idle();
  expect(asked).toHaveLength(after);
  ctx.clock.now += 20 * DAY;
  trends.setAuto(false);
  await trends.tick(); await trends.idle();
  expect(trends.view()).toMatchObject({ list: [], news: 0 });
});

test("a website that cannot be read says so, and the rest goes on", async () => {
  const { ctx, trends, web } = await setup({ ai: false });
  await both(trends);
  expect(() => trends.look()).toThrow(/Add an AI model/);
  web.problem = new NotRead("trade.example turns programs away.");
  await trends.read();
  expect(trends.view().sources.map((s) => s.problem)).toEqual(["trade.example turns programs away.", "trade.example turns programs away."]);
  web.problem = null;
  ctx.clock.now += 7 * HOUR;
  await trends.tick();
  expect(trends.view().sources.map((s) => s.problem)).toEqual([null, null]);
  // Stopped by a move or a closed business.
  ctx.closed = true;
  const read = web.read;
  ctx.clock.now += DAY;
  await trends.tick();
  expect(web.read).toBe(read);
  expect(all(ctx.db, "SELECT DISTINCT seen FROM trend_news")).toEqual([{ seen: 0 }]);
});

test("the addresses for the page", async () => {
  const { call, login, desk } = site();
  expect((await call("GET", "/api/trends")).status).toBe(401);
  await login();
  run(desk.first().ctx.db, "INSERT INTO talk_feeds (url, name) VALUES ('https://town.example/feed', 'town.example')");
  expect((await call("GET", "/api/trends")).json).toMatchObject({ sources: [], known: [{ name: "town.example", address: "https://town.example/feed" }], list: [], hasAi: false });
  expect((await call("POST", "/api/trends/look")).status).toBe(409);
  expect((await call("PUT", "/api/trends/auto", { on: true })).json.auto).toBe(true);
});

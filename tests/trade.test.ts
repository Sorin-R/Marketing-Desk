import { expect, test } from "vitest";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { all, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { judge, tagsOf, type TradePost } from "../src/shared/trade.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";

const DAY = 86_400_000;
const post = (n: number, likes: number, more: Partial<TradePost> = {}): TradePost => ({ id: `t${n}`, who: 1, name: "Soup House", kind: "instagram", place: "p1", at: n * DAY, readAt: 100 * DAY, local: "2026-12-01T10:00", text: "", form: "video", numbers: { likes }, url: null, topic: null, ...more });

test("hashtags are found in any language, and numbers and addresses are none", () => {
  expect(tagsOf("#Soup #soup, #Bäckerei! #1 https://a.b/c#top x#no #スープ")).toEqual(["soup", "bäckerei", "スープ"]);
});

test("a post is compared only with its own channel, and many views without likes look paid for", () => {
  const usual = Array.from({ length: 6 }, (_, i) => post(i, 10, { numbers: { likes: 10, views: 200 } }));
  const [paid, liked, fresh] = judge([...usual, post(10, 11, { numbers: { likes: 11, views: 9_000 } }), post(11, 90, { numbers: { likes: 90, views: 9_000 } }), post(99, 90)]).slice(6);
  expect(paid).toMatchObject({ times: 1.1, paid: { views: 9_000, usual: 200 } });
  expect(liked).toMatchObject({ times: 9, paid: null });
  // Too new to say anything.
  expect(fresh!.times).toBeNull();
  expect(judge([post(1, 10), post(2, 20)]).every((p) => p.times === null)).toBe(true);
});

test("topics: the AI sorts, the owner decides, and the weekly plan hears no names", async () => {
  const asked: string[] = [];
  const server = await serve(likeOpenAi((req, res) => {
    asked.push(JSON.stringify(req.json.messages));
    const ids = [...String(req.json.messages.at(-1).content).matchAll(/^(t\d+): (.*)$/gm)];
    return streamAnswer(res, { text: JSON.stringify({ topics: [{ name: "How it is made", posts: ids.filter((m) => m[2]!.includes("pot")).map((m) => m[1]) }, { name: "Offers", posts: [...ids.filter((m) => m[2]!.includes("price")).map((m) => m[1]), "t999"] }] }) });
  }));
  later(server.close);
  const ctx = testApp({ fetch: fakeNetworks().fetch });
  const llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1 });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "Soups." });
  const c = new Competitors(ctx, llm);
  later(() => c.stop());
  const now = ctx.now(), id = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('Soup House', '', '', 1)").id;
  const place = (kind: string) => run(ctx.db, "INSERT INTO competitor_places (competitor_id, kind, handle, url, read_at, next_at) VALUES (?, ?, 'x', 'https://x.example', ?, ?)", id, kind, now, now + 900 * DAY).id;
  const add = (p: number, n: number, text: string, likes: number) => run(ctx.db, "INSERT INTO competitor_posts (place_id, remote_id, at, text, url, form, numbers, read_at) VALUES (?, ?, ?, ?, NULL, 'picture', ?, ?)", p, `r${n}`, now - (n + 3) * DAY, text, JSON.stringify({ likes }), now);
  const insta = place("instagram");
  for (let n = 0; n < 4; n++) add(insta, n, `Look into the pot ${n} #soup`, 40);
  for (let n = 4; n < 10; n++) add(insta, n, `Half price today ${n}`, 10);
  add(place("youtube"), 20, "A film about the pot", 5);

  await c.trade.sort();
  expect(c.trade.view(90).topics).toMatchObject({ unsorted: 0, problem: null, list: [{ name: "How it is made", theirs: { posts: 4, times: 4 }, mine: { posts: 0 }, who: ["Soup House"] }, { name: "Offers", theirs: { posts: 6, times: 1 } }] });
  // YouTube allows neither calculations nor an AI.
  expect(asked.join()).not.toContain("A film about the pot");
  expect(c.trade.view(90).tags).toEqual([expect.objectContaining({ tag: "soup", theirs: { posts: 4, times: 4 } })]);
  const [made, offers] = c.trade.view(90).topics.list;
  expect(c.trade.findings()[0]).toMatchObject({ id: "t1", trade: true, text: expect.stringContaining("1 competitor (4 posts)") });
  expect(JSON.stringify(c.trade.findings())).not.toContain("Soup House");
  c.trade.plan(made!.id);
  expect(() => c.trade.plan(made!.id)).toThrow("in the next plan already");
  expect(c.wishes()).toEqual([expect.objectContaining({ topic: "How it is made", brief: expect.not.stringContaining("Soup House") })]);
  c.endWish(c.wishes()[0]!.id, "used");
  expect(c.wishes()).toEqual([]);
  // The name of another topic joins the two.
  c.trade.renameTopic(offers!.id, "how it is made");
  expect(c.trade.view(90).topics.list).toEqual([expect.objectContaining({ theirs: expect.objectContaining({ posts: 10 }) })]);
  c.trade.removeTopic(made!.id);
  expect(c.trade.view(90).topics.unsorted).toBe(10);
  expect(all(ctx.db, "SELECT * FROM trade_topics")).toEqual([]);
  expect(c.trade.report(90, null).body.length).toBeGreaterThan(1_000);
});

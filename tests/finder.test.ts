import { expect, test } from "vitest";
import { z } from "zod";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { saveSettings } from "../src/server/context.ts";
import { one } from "../src/server/db.ts";
import { countryCode, hostOf, siteOf } from "../src/server/finder.ts";
import { Llm } from "../src/server/llm/service.ts";
import type { Turn } from "../src/server/llm/types.ts";
import type { Page } from "../src/server/page.ts";
import { NotRead } from "../src/server/sources.ts";
import { MOST_COMPETITORS, type Suggestion } from "../src/shared/competitors.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";
import { likeOpenAi, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

type Found = { name: string; site: string; what: string; why: string; source: string };
const found = (name: string, address: string, more: Partial<Found> = {}): Found => ({ name, site: address, what: `${name} sells soup.`, why: "Office workers eat there at lunch.", source: "https://list.example/soups", ...more });
const page = (url: string, title: string, more: Partial<Page> = {}): Page => ({ url: `${url}/`, title, description: `${title} cooks lunch.`, text: `${title} cooks lunch for the old town.`, links: [], feeds: [], ...more }) as Page;

/** An app that knows its business, an AI that can search, and a small internet. */
async function setup(o: { answer?: () => Found[]; hold?: Promise<unknown> } = {}) {
  const ctx = testApp({ fetch: fakeNetworks().fetch, allowPrivatePages: true });
  const llm = new Llm(ctx);
  const state = { answer: o.answer ?? (() => [] as Found[]), hold: o.hold, status: 0, searches: [["https://list.example/soups?utm_source=openai", "https://ladle.example/"]], bodies: [] as any[] };
  const server = await serve(likeOpenAi(async (req, res) => {
    state.bodies.push(JSON.parse(req.body));
    await state.hold;
    if (state.status) return reply(res, state.status, { error: { message: "no" } }, { "x-should-retry": "false" });
    return streamAnswer(res, { text: JSON.stringify({ businesses: state.answer() }), searches: state.searches });
  }));
  later(server.close);
  const add = () => llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-x", model: "fake-1", effort: "auto", priceIn: 1, priceOut: 1 });
  const c = new Competitors(ctx, llm);
  c.visitor.gap = 0;
  later(() => c.stop());
  const web: Record<string, Page | NotRead> = {};
  const opened: string[] = [];
  c.visitor.page = async (address) => {
    opened.push(address);
    const p = web[hostOf(address)];
    if (p instanceof NotRead) throw p;
    if (!p) throw new NotRead("This website does not answer.");
    return p;
  };
  const describe = (more: object = {}) => saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", website: "https://corner.example", summary: "A soup shop in the old town of Bath.", countries: ["United Kingdom"], ...more });
  const search = async (wish = "") => { c.finder.search(wish); await c.finder.idle(); return c.finder.view(); };
  return { ctx, llm, c, add, web, opened, state, describe, search };
}

test("it says what is missing before it costs anything", async () => {
  const s = await setup();
  expect(s.c.finder.view()).toMatchObject({ needs: ["ai", "business"], by: null, found: null, working: null });
  expect(() => s.c.finder.search("")).toThrow(/Add an AI model first/);
  s.llm.create({ provider: "ollama", model: "llama", effort: "auto" });
  s.describe();
  expect(s.c.finder.view().needs).toEqual(["search"]);
  expect(() => s.c.finder.search("")).toThrow(/OpenAI, Claude or OpenRouter/);
  s.add();
  // The model for writing cannot search, so the one that can does it.
  expect(s.c.finder.view()).toMatchObject({ needs: [], room: MOST_COMPETITORS, by: { label: "OpenAI", model: "fake-1", plan: false, most: 8, rough: [expect.any(Number), expect.any(Number)] } });
  expect(s.state.bodies).toHaveLength(0);
});

test("the AI suggests, the app opens every website itself, and only real ones are shown", async () => {
  const s = await setup();
  s.add();
  s.describe();
  s.state.answer = () => [
    found("The Ladle", "https://ladle.example/menu?utm_source=openai", { what: "Soup, since 1950 ([list](https://list.example)).", why: "The same office workers, and it has 900 guests a day. It is around the corner." }),
    found("Invented Kitchen", "https://invented.example"),
    found("Lunch Corner", "https://www.corner.example"),
    found("On Facebook", "https://www.facebook.com/souphouse"),
    found("A list", "https://www.tripadvisor.co.uk/Restaurants-Bath"),
    found("Old Pot", "http://oldpot.example"),
    found("Shy Soups", "shy.example", { source: "https://nobody-searched.example/" }),
    found("Wrong Name Ltd", "https://green.example"),
    found("The Ladle again", "https://www.ladle.example"),
    found("Not an address", "javascript:alert(1)"),
  ];
  s.web["ladle.example"] = page("https://www.ladle.example", "The Ladle | Soups in Bath");
  s.web["oldpot.example"] = page("https://oldpot.example", "oldpot.example", { description: "", text: "This domain is for sale. Buy this domain today." });
  s.web["shy.example"] = new NotRead("It turns programs away.", 1, true);
  s.web["green.example"] = page("https://green.example", "Green Bowl | Salads and soups");
  const v = await s.search("no big chains");
  expect(v).toMatchObject({ working: null, problem: null });
  expect(v.found).toMatchObject({ dropped: 2, wish: "no big chains", plan: false });
  expect(v.found!.list).toEqual([
    // An invented number is gone, and so is the link inside the sentence.
    { site: "https://www.ladle.example", name: "The Ladle", about: "The Ladle | Soups in Bath cooks lunch.", why: "It is around the corner.", source: "https://list.example/soups", unread: false },
    { site: "https://shy.example", name: "Shy Soups", about: "Shy Soups sells soup.", why: "Office workers eat there at lunch.", source: null, unread: true },
    { site: "https://green.example", name: "Green Bowl", about: "Green Bowl | Salads and soups cooks lunch.", why: "Office workers eat there at lunch.", source: "https://list.example/soups", unread: false },
  ] satisfies Suggestion[]);
  // 120 and 40 tokens at a dollar a million, and one search for a cent.
  expect(v.found!.cost).toBeCloseTo(0.01016, 6);
  expect(one<{ cost: number }>(s.ctx.hub.db, "SELECT cost FROM llm_usage")!.cost).toBeCloseTo(0.01016, 6);
  expect(s.opened.sort()).toEqual(["http://oldpot.example", "https://green.example", "https://invented.example", "https://ladle.example", "https://shy.example"]);

  const [body] = s.state.bodies;
  expect(body.tools).toEqual([{ type: "web_search", search_context_size: "low", user_location: { type: "approximate", country: "GB", timezone: "UTC" } }]);
  expect(body).toMatchObject({ max_tool_calls: 8, include: ["web_search_call.action.sources"], store: false, text: { format: { type: "json_schema" } } });
  const asked = JSON.stringify(body.input);
  for (const word of ["A soup shop in the old town of Bath", "The owner adds: no big chains", "corner.example"]) expect(asked).toContain(word);
});

test("the owner chooses: the right ones are added with their channels, the others do not come back", async () => {
  const s = await setup();
  s.add();
  s.describe();
  s.state.answer = () => [found("The Ladle", "https://ladle.example"), found("Green Bowl", "https://green.example"), found("Old Pot", "https://oldpot.example")];
  for (const [h, n] of [["ladle.example", "The Ladle"], ["green.example", "Green Bowl"], ["oldpot.example", "Old Pot"]] as const) s.web[h] = page(`https://${h}`, n, { links: [{ url: `https://www.instagram.com/${h.split(".")[0]}/`, label: "Instagram" }, { url: `https://${h}/menu`, label: "Menu" }] as Page["links"] });
  await s.search();
  expect(() => s.c.finder.choose(["https://not-in-the-list.example"])).toThrow(/at least one/);
  s.c.finder.choose(["https://ladle.example"]);
  expect(() => s.c.finder.search("")).toThrow(/still busy/);
  await s.c.idle();
  const [ladle] = s.c.view().competitors;
  expect(ladle).toMatchObject({ name: "The Ladle", site: "https://ladle.example" });
  expect(ladle!.places.map((p) => p.kind).sort()).toEqual(["instagram", "page"]);
  expect(s.c.finder.view().found!.list.map((x) => x.name)).toEqual(["Green Bowl", "Old Pot"]);

  s.c.finder.dismiss(["https://oldpot.example"]);
  s.state.answer = () => [found("The Ladle", "https://ladle.example"), found("Old Pot", "https://www.oldpot.example"), found("Green Bowl", "https://green.example")];
  const v = await s.search();
  expect(v.found!.list.map((x) => x.name)).toEqual(["Green Bowl"]);
  expect(JSON.stringify(s.state.bodies.at(-1).input)).toMatch(/Leave them out: [^"]*ladle\.example[^"]*oldpot\.example/);
  // Everything is still there after the app was closed, because it was paid for.
  expect(new Competitors(s.ctx, s.llm).finder.view().found!.list).toEqual(v.found!.list);
});

test("ten are the most, and it says how many fit", async () => {
  const s = await setup();
  s.add();
  s.describe();
  const names = Array.from({ length: 12 }, (_, i) => `shop${i}`);
  for (const n of names) s.web[`${n}.example`] = page(`https://${n}.example`, n);
  s.state.answer = () => names.map((n) => found(n, `https://${n}.example`));
  await s.search();
  for (const n of names.slice(0, 9)) await s.c.add({ name: n, site: `https://${n}.example`, about: "", places: [] });
  expect(() => s.c.finder.choose(["https://shop9.example", "https://shop10.example"])).toThrow(/room for 1 more/);
  s.c.finder.choose(["https://shop9.example"]);
  await s.c.idle();
  expect(s.c.finder.view()).toMatchObject({ room: 0, problem: null });
  expect(() => s.c.finder.search("")).toThrow(/10 competitors are the most/);
});

test("a problem is said, Cancel costs nothing more, and closing the app in the middle is noticed", async () => {
  const s = await setup();
  s.add();
  s.describe();
  s.state.status = 401;
  expect((await s.search()).problem).toMatch(/API key was not accepted/);
  s.state.status = 0;
  s.state.answer = () => [];
  expect(await s.search()).toMatchObject({ problem: null, found: { list: [], dropped: 0 } });

  let free = () => {};
  s.state.hold = new Promise<void>((r) => (free = r));
  s.c.finder.search("");
  expect(s.c.finder.view().working).toBe("Your AI is searching the web");
  // Whoever looks into the database now sees what a sudden end would leave behind.
  expect(new Competitors(s.ctx, s.llm).finder.view().problem).toMatch(/closed before/);
  s.c.finder.cancel();
  await s.c.finder.idle();
  expect(s.c.finder.view()).toMatchObject({ working: null, problem: null });
  s.c.finder.search("");
  await s.c.stop();
  expect(s.c.finder.view().problem).toMatch(/closed before/);
  free();
});

test("over the web address: only signed in, and with sensible input", async () => {
  const s = site();
  await s.login();
  expect((await s.call("GET", "/api/competitors")).json.finder).toMatchObject({ needs: ["ai", "business"], room: 10 });
  expect((await s.call("POST", "/api/competitors/search", {})).status).toBe(409);
  expect((await s.call("POST", "/api/competitors/search", { wish: "x".repeat(301) })).status).toBe(400);
  expect((await s.call("POST", "/api/competitors/search/add", { sites: [] })).status).toBe(400);
  expect((await s.call("POST", "/api/competitors/search/stop")).status).toBe(200);
  expect((await s.call("POST", "/api/competitors/search/dismiss", { sites: ["https://a.example"] })).status).toBe(200);
  s.forget();
  expect((await s.call("POST", "/api/competitors/search", {})).status).toBe(401);
});

test("addresses and countries: what counts as a website of its own, and which country the search gets", () => {
  for (const [address, wanted] of [
    ["https://www.ladle.example/menu?x=1", "https://www.ladle.example"], ["ladle.example", "https://ladle.example"], ["[ladle.example](https://ladle.example)", "https://ladle.example"], ["https://www.instagram.com/ladle", null], ["https://www.facebook.com/", null],
    ["https://www.yelp.com/biz/ladle", null], ["https://ladle.just-eat.co.uk/menu", null], ["https://www.yelp.com/", "https://www.yelp.com"], ["mailto:a@b.example", null], ["localhost", null], ["", null], ["no website", null],
  ] as const) expect(siteOf(address), address).toBe(wanted);
  expect(countryCode(["United Kingdom"])).toBe("GB");
  expect(countryCode(["UK", "Great Britain"])).toBe("GB");
  expect(countryCode(["România"])).toBe("RO");
  expect(countryCode(["Deutschland"])).toBe("DE");
  // Old codes stand before today's in the alphabet.
  expect(["Germany", "Vietnam", "Yemen", "Serbia", "Zimbabwe", "Vanuatu", "Myanmar (Burma)"].map((c) => countryCode([c]))).toEqual(["DE", "VN", "YE", "RS", "ZW", "VU", "MM"]);
  // Several countries, or a word that is none: no country is better than a wrong one.
  for (const c of [["Romania", "Germany"], ["Europe"], [], [""]]) expect(countryCode(c), c.join()).toBeUndefined();
});

const hello: Turn[] = [{ role: "user", text: "Who else sells soup?" }];
const shape = z.object({ names: z.array(z.string()) });

test("Claude: searches without a fixed format, goes on after a pause, and counts every search once", async () => {
  const text = (t: string) => ({ start: { type: "text", text: "" }, delta: { type: "text_delta", text: t } });
  const use = (id: string) => ({ start: { type: "server_tool_use", id, name: "web_search", input: {} }, delta: { type: "input_json_delta", partial_json: `{"query":"soup"}` } });
  const result = (id: string, url: string) => ({ start: { type: "web_search_tool_result", tool_use_id: id, content: [{ type: "web_search_result", url, title: "t", encrypted_content: "e", page_age: null }] } });
  const script = [
    { stop: "pause_turn", searches: 1, blocks: [text("I will look {here}."), use("s1"), result("s1", "https://a.example/")] },
    { stop: "end_turn", searches: 2, blocks: [use("s2"), result("s2", "https://b.example/"), text(`{"names":["The`), text(` Ladle"]}`)] },
  ];
  const bodies: any[] = [];
  let refuse = true;
  const server = await serve((req, res) => {
    bodies.push(req.json);
    // It does not know every country.
    if (refuse) { refuse = false; return reply(res, 400, { type: "error", error: { type: "invalid_request_error", message: "country is not supported" } }); }
    const step = script.shift()!;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (e: { type: string }) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    send({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } } as never);
    step.blocks.forEach((b, index) => {
      send({ type: "content_block_start", index, content_block: b.start } as never);
      if ("delta" in b) send({ type: "content_block_delta", index, delta: b.delta } as never);
      send({ type: "content_block_stop", index } as never);
    });
    send({ type: "message_delta", delta: { stop_reason: step.stop, stop_sequence: null }, usage: { output_tokens: 20, server_tool_use: { web_search_requests: step.searches, web_fetch_requests: 0 } } } as never);
    send({ type: "message_stop" });
    res.end();
  });
  later(server.close);
  const ctx = testApp(), llm = new Llm(ctx);
  llm.create({ provider: "anthropic", baseUrl: server.url, apiKey: "sk-ant-x", model: "claude-opus-5-6", effort: "auto", priceIn: 0, priceOut: 0 });
  const replies: { searches?: number; sources?: string[] }[] = [];
  expect(await llm.json("writing", shape, { system: "s", turns: hello, search: { most: 5, country: "XX", timezone: "UTC" } }, (r) => void replies.push(r))).toEqual({ names: ["The Ladle"] });
  expect(replies).toMatchObject([{ searches: 3, sources: ["https://a.example/", "https://b.example/"], tokensIn: 200, tokensOut: 40 }]);
  expect(one<{ cost: number }>(ctx.hub.db, "SELECT cost FROM llm_usage")!.cost).toBeCloseTo(0.03, 6);
  expect(bodies.map((b) => b.tools)).toEqual([
    [{ type: "web_search_20250305", name: "web_search", max_uses: 5, user_location: { type: "approximate", country: "XX", timezone: "UTC" } }],
    ...Array(2).fill([{ type: "web_search_20250305", name: "web_search", max_uses: 5, user_location: { type: "approximate", timezone: "UTC" } }]),
  ]);
  for (const b of bodies) expect(b.output_config?.format).toBeUndefined();
  // The paused part goes back unchanged.
  expect(bodies[2].messages.at(-1)).toMatchObject({ role: "assistant", content: [{ type: "text", text: "I will look {here}." }, { type: "server_tool_use", id: "s1", input: { query: "soup" } }, { type: "web_search_tool_result", tool_use_id: "s1" }] });
});

test("OpenRouter: its own search, never the one of Google, and the newer format only for that", async () => {
  const bodies: { path: string; body: any }[] = [];
  const answers = ["sorry", `{"names":["The Ladle"]}`];
  const server = await serve(likeOpenAi((req, res) => {
    bodies.push({ path: req.path, body: JSON.parse(req.body) });
    return streamAnswer(res, { text: answers.shift()! });
  }));
  later(server.close);
  const llm = new Llm(testApp());
  llm.create({ provider: "openrouter", baseUrl: `${server.url}/v1`, apiKey: "sk-or-x", model: "a/b", effort: "auto" });
  expect(await llm.json("writing", shape, { system: "s", turns: hello, search: { most: 4 } })).toEqual({ names: ["The Ladle"] });
  expect(bodies[0]).toMatchObject({ path: "/v1/responses", body: { tools: [{ type: "openrouter:web_search", parameters: { engine: "exa", max_uses: 4 } }] } });
  expect(bodies[0]!.body).not.toHaveProperty("text");
  // The correction does not search, and so does not cost, a second time.
  expect(bodies[1]!.path).toBe("/v1/chat/completions");
  expect(bodies[1]!.body).not.toHaveProperty("tools");
});

test("a search never goes to a model that cannot do it, not even as a backup", async () => {
  const server = await serve(likeOpenAi((_, res) => reply(res, 500, { error: { message: "down" } }, { "x-should-retry": "false" })));
  later(server.close);
  const ctx = testApp(), llm = new Llm(ctx);
  const local = llm.create({ provider: "ollama", baseUrl: `${server.url}/v1`, model: "llama", effort: "auto" });
  await expect(llm.chat("writing", { system: "s", turns: hello, search: { most: 1 } })).rejects.toThrow(/can search the web/);
  const able = llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-x", model: "fake-1", effort: "auto", backupId: local.id });
  saveSettings(ctx, { roles: { default: local.id } });
  expect(llm.searcher("writing")!.id).toBe(able.id);
  await expect(llm.chat("writing", { system: "s", turns: hello, search: { most: 1 } })).rejects.toMatchObject({ kind: "server" });
  expect(server.requests.filter((r) => JSON.parse(r.body).model === "llama")).toHaveLength(0);
});

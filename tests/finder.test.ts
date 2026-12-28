import { expect, test } from "vitest";
import { z } from "zod";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, one } from "../src/server/db.ts";
import { countryCode, hostOf, siteOf } from "../src/server/finder.ts";
import { Llm } from "../src/server/llm/service.ts";
import type { Turn } from "../src/server/llm/types.ts";
import type { Page } from "../src/server/page.ts";
import { NotRead } from "../src/server/sources.ts";
import { MOST_COMPETITORS, spotFrom, type Suggestion } from "../src/shared/competitors.ts";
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
  expect(ladle!.places.map((p) => p.kind).sort()).toEqual(["instagram", "page", "site"]);
  expect(s.c.finder.view().found!.list.map((x) => x.name)).toEqual(["Green Bowl", "Old Pot"]);

  s.c.finder.dismiss(["https://oldpot.example"]);
  s.state.answer = () => [found("The Ladle", "https://ladle.example"), found("Old Pot", "https://www.oldpot.example"), found("Green Bowl", "https://green.example")];
  const v = await s.search();
  expect(v.found!.list.map((x) => x.name)).toEqual(["Green Bowl"]);
  expect(JSON.stringify(s.state.bodies.at(-1).input)).toMatch(/Leave them out: [^"]*ladle\.example[^"]*oldpot\.example/);
  // Everything is still there after the app was closed, because it was paid for.
  expect(new Competitors(s.ctx, s.llm).finder.view().found!.list).toEqual(v.found!.list);
});

test("profiles: only those that the search showed or the own website links to, and also without a website", async () => {
  const s = await setup();
  s.add();
  s.describe();
  const one = (name: string, profiles: string[], more: object = {}) => ({ name, profiles, site: "", what: `${name} sells soup.`, why: "The same guests.", source: "", ...more });
  s.state.searches = [["https://www.instagram.com/theladle/?utm_source=openai", "https://www.tiktok.com/@soupvan/video/123", "https://list.example/soups"]];
  s.state.answer = () => [
    one("The Ladle", ["https://instagram.com/TheLadle", "https://www.facebook.com/guessed-ladle"]),
    one("Soup Van", ["https://www.tiktok.com/@soupvan", "https://www.youtube.com/@soupvan"], { site: "https://linktr.ee/soupvan" }),
    one("Pot", ["https://www.snapchat.com/add/potsoup"], { site: "https://pot.example" }),
    one("Named in a list", ["https://x.com/namedsoup"], { source: "https://list.example/soups" }),
    one("Invented", ["https://www.instagram.com/invented.soup/"], { source: "https://nowhere.example/" }),
    one("No profile", ["https://www.instagram.com/p/abc/"]),
  ] as any;
  s.web["pot.example"] = page("https://pot.example", "Pot", { links: [{ url: "https://www.snapchat.com/add/potsoup", label: "Snapchat" }] });
  s.c.finder.search("", "soup. Place: Bath", ["instagram", "tiktok", "x", "snapchat", "facebook"]);
  await s.c.finder.idle();
  const v = s.c.finder.view();
  expect(v.problem).toBeNull();
  expect(v.found).toMatchObject({ wish: "soup. Place: Bath", on: ["instagram", "tiktok", "x", "snapchat", "facebook"], dropped: 2 });
  expect(v.found!.list.map((x) => [x.name, x.site, x.spots!.map((p) => p.kind).join(), x.unread])).toEqual([
    ["The Ladle", "https://www.instagram.com/theladle/", "instagram", false],
    ["Soup Van", "https://www.tiktok.com/@soupvan", "tiktok", false],
    ["Pot", "https://pot.example", "snapchat", false],
    ["Named in a list", "https://x.com/namedsoup", "x", true],
  ]);
  // The app never opened a social network, nor the page of links.
  expect(s.opened).toEqual(["https://pot.example"]);
  expect(JSON.stringify(s.state.bodies[0])).toContain("Instagram, TikTok, X, Snapchat, Facebook");

  s.c.finder.choose(["https://www.tiktok.com/@soupvan", "https://pot.example"]);
  await s.c.finder.idle();
  await s.c.idle();
  expect(s.c.finder.view().problem).toBeNull();
  const place = (name: string) => all<{ kind: string }>(s.ctx.db, "SELECT p.kind FROM competitor_places p JOIN competitors c ON c.id = p.competitor_id WHERE c.name = ?", name).map((p) => p.kind);
  expect(place("Soup Van")).toEqual(["tiktok"]);
  expect(place("Pot").filter((k) => k === "snapchat")).toHaveLength(1);
  // Whoever was sent away or is on the list does not come back.
  s.c.finder.dismiss(["https://www.instagram.com/theladle/"]);
  s.c.finder.search("", "soup", ["instagram", "tiktok", "snapchat"]);
  await s.c.finder.idle();
  expect(s.c.finder.view().found!.list.map((x) => x.name)).toEqual(["Named in a list"]);
  // A search for websites afterwards is not told about profiles.
  await s.search();
  const asked = JSON.stringify(s.state.bodies.at(-1));
  expect(asked).toContain("pot.example");
  expect(asked).not.toMatch(/instagram:|tiktok:|snapchat:/);
});

test("Snapchat, and Facebook pages without a name of their own, are known by their addresses", () => {
  for (const [address, wanted] of [
    ["https://www.snapchat.com/add/The.Ladle", "snapchat the.ladle"], ["https://www.snapchat.com/@ladle?x=1", "snapchat ladle"], ["https://story.snapchat.com/@ladle", "snapchat ladle"], ["https://www.snapchat.com/", null], ["https://www.snapchat.com/spotlight/abc", null], ["https://www.snapchat.com/discover", null],
    ["https://www.facebook.com/p/The-Ladle-61550123456789/", "facebook 61550123456789"], ["https://www.facebook.com/p/nothing", null],
  ] as const) { const x = spotFrom(address); expect(x && `${x.kind} ${x.handle}`, address).toBe(wanted); }
});

test("there is a most, and it says how many fit", async () => {
  const s = await setup();
  s.add();
  s.describe();
  const names = Array.from({ length: 12 }, (_, i) => `shop${i}`);
  for (const n of names) s.web[`${n}.example`] = page(`https://${n}.example`, n);
  s.state.answer = () => names.map((n) => found(n, `https://${n}.example`));
  await s.search();
  for (let i = 1; i < MOST_COMPETITORS; i++) await s.c.add({ name: `old${i}`, site: `https://old${i}.example`, about: "", places: [] });
  expect(() => s.c.finder.choose(["https://shop1.example", "https://shop2.example"])).toThrow(/room for 1 more/);
  s.c.finder.choose(["https://shop1.example"]);
  await s.c.idle();
  expect(s.c.finder.view()).toMatchObject({ room: 0, problem: null });
  expect(() => s.c.finder.search("")).toThrow(`${MOST_COMPETITORS} competitors are the most`);
});

test("an answer without a list is never taken for \"nobody found\"", async () => {
  const ctx = testApp({ fetch: fakeNetworks().fetch, allowPrivatePages: true }), llm = new Llm(ctx), bodies: any[] = [];
  const said = ["I am done.", 'Here it is: {"list":[{"name":"The Ladle"}]}'];
  const server = await serve(likeOpenAi((req, res) => { bodies.push(JSON.parse(req.body)); return streamAnswer(res, { text: said[bodies.length - 1] ?? "Nothing.", searches: [["https://ladle.example/"]] }); }));
  later(server.close);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-x", model: "fake-1", effort: "auto" });
  const ask = () => llm.json("writing", z.object({ list: z.array(z.object({ name: z.string() })) }), { system: "s", turns: [{ role: "user", text: "Look" }], search: { most: 3 } });
  expect(await ask()).toEqual({ list: [{ name: "The Ladle" }] });
  // It searched again, and without the fixed format.
  expect(bodies.map((b) => [b.tools?.length ?? 0, b.text !== undefined])).toEqual([[1, true], [1, false]]);
  said.length = 0;
  await expect(ask()).rejects.toThrow("It said: “Nothing.”");
  expect(bodies).toHaveLength(5);
  // Whole sentences become a list without a second search.
  bodies.length = 0;
  said.push("I found one business that sells soup to the same people in the same part of the town, and its name is The Ladle. It is open every day.", '{"list":[{"name":"The Ladle"}]}');
  expect(await ask()).toEqual({ list: [{ name: "The Ladle" }] });
  expect(bodies.map((b) => b.tools?.length ?? 0)).toEqual([1, 0]);
});

test("the answer is read from its pieces when the last event does not hold it", async () => {
  const llm = new Llm(testApp()), answer = '{"names":["The Ladle"]}';
  let whole = true;
  const server = await serve((_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, body: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: 0, ...body })}\n\n`);
    send("response.output_text.delta", { item_id: "m", output_index: 1, content_index: 0, delta: answer, logprobs: [] });
    if (whole) send("response.output_item.done", { output_index: 1, item: { type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text: answer, annotations: [] }] } });
    send("response.completed", { response: { id: "r", object: "response", status: "completed", model: "fake-1", output: [], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
    res.end();
  });
  later(server.close);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-x", model: "fake-1", effort: "auto" });
  for (whole of [true, false]) expect(await llm.json("writing", shape, { system: "s", turns: hello, search: { most: 1 } })).toEqual({ names: ["The Ladle"] });
  expect(server.requests).toHaveLength(2);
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
  expect((await s.call("GET", "/api/competitors")).json.finder).toMatchObject({ needs: ["ai", "business"], room: MOST_COMPETITORS });
  expect((await s.call("POST", "/api/competitors/search", {})).status).toBe(409);
  expect((await s.call("POST", "/api/competitors/search", { wish: "x".repeat(301) })).status).toBe(400);
  expect((await s.call("POST", "/api/competitors/search", { words: "soup", networks: ["myspace"] })).status).toBe(400);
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
  const answers = [`These are the names that I found for you: {"names": ["The Ladle", which is a small soup kitchen beside the station, open since 1950, and the closest of all}`, `{"names":["The Ladle"]}`];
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

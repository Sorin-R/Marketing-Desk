import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors, competitorsForAi } from "../src/server/competitors.ts";
import { all, MIGRATIONS, one, openDb, run } from "../src/server/db.ts";
import { readDocument } from "../src/server/documents.ts";
import { type Input, without } from "../src/server/finds.ts";
import { Llm } from "../src/server/llm/service.ts";
import type { FindView } from "../src/shared/finds.ts";
import { wavOf } from "../src/shared/sound.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";
import { likeOpenAi, openAiVoice, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;
const JPG = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("a small picture")]));
const talk = (seconds: number) => new Uint8Array(wavOf(new Float32Array(16_000 * seconds).fill(0.1), 16_000));
const BRAIN = { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "A soup shop in Leith. We cook every morning.", products: [{ name: "Tomato soup", description: "", price: "£7", url: "" }] };
/** What the pretended AI says about a leaflet. */
const LEAFLET = {
  whose: "c2", shown: "SOUP HOUSE", kind: "leaflet", title: "Winter lunch offers", summary: "A leaflet with three soups. Lunch costs less until the end of January.", date: "",
  prices: [{ name: "Tomato soup", price: "£5.50", was: "£6.50" }, { name: "Lentil soup", price: "from £6 per person", was: "" }, { name: "Something", price: "a lot", was: "" }],
  offers: [{ text: "20% off every lunch", starts: "2026-12-01", ends: "2027-01-31" }], matters: "yes", why: "People who compare lunch prices see less there. You ask £7.", move: "Show what is in your lunch.", people: [] as string[], faces: false,
};
const FILM = {
  ...LEAFLET, kind: "video", title: "How a soup is made in one minute", summary: "Somebody cooks a soup and Maria Pop tastes it.", prices: [], offers: [], people: ["Maria Pop"], matters: "very",
  opening: "A question on the screen: which soup is this?", parts: ["A question that is answered at the end", "Hands cut vegetables, close and fast", "The first spoon"], screen: ["Which soup is this?", "Maria says yes", "Which soup is this?"],
  worked: "It may work because people wait for the answer. It got 9000 views.", sound: "talk",
};
const IDEA = "A short video about our morning. It begins with the empty pot and a question. Then hands cut tomatoes, close to the camera. It ends with the first bowl. Come by for lunch at Corner Kitchen.";

async function setup(o: { vision?: boolean; provider?: string; price?: number | null; heard?: () => string | number } = {}) {
  const asked: { system: string; text: string; pictures: number; papers: number }[] = [], recordings: { name: string; type: string; size: number; keywords: string[] }[] = [];
  const state = { answer: LEAFLET as object | number, wait: null as Promise<void> | null };
  const hears = openAiVoice(o.heard ?? (() => "Which soup is this? Maria Pop says yes. We cook it for twenty minutes, and then it is ready to eat."), recordings);
  const model = likeOpenAi(async (req, res) => {
    const content = req.json.messages.at(-1).content, list: any[] = Array.isArray(content) ? content : [{ type: "text", text: content }];
    const system = JSON.stringify(req.json.messages[0].content), count = (kind: RegExp) => list.filter((c) => kind.test(c.type)).length;
    asked.push({ system, text: list.filter((c) => /text/.test(c.type)).map((c) => c.text).join("\n"), pictures: count(/image/), papers: count(/file/) });
    await state.wait;
    if (typeof state.answer === "number") return reply(res, state.answer, { error: { message: "no" } });
    return streamAnswer(res, { text: JSON.stringify(system.includes("Write the idea for a video") ? { idea: IDEA } : system.includes("Turn it into an idea for a post") ? { topic: "Lunch that is worth its price", brief: "Tell people what is in our tomato soup and that we cook every morning. 20% off every lunch until the end of January. Invite them to come by." } : state.answer) });
  });
  const server = await serve(async (req, res) => { if (!(await hears(req, res))) await model(req, res); });
  later(server.close);
  const ctx = testApp({ fetch: fakeNetworks().fetch, allowPrivatePages: true });
  const llm = new Llm(ctx);
  llm.create({ provider: o.provider ?? "openai", baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", ...(o.price !== null && { priceIn: 1, priceOut: 1 }) });
  run(ctx.hub.db, "UPDATE llm_connections SET capabilities = ?", JSON.stringify({ vision: o.vision ?? true }));
  saveBrain(ctx, BRAIN);
  const c = new Competitors(ctx, llm);
  later(() => c.stop());
  const one_ = (name: string) => run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES (?, '', '', ?)", name, ctx.now()).id;
  const ladle = one_("Ladle"), house = one_("Soup House");
  const drop = async (more: Partial<Input["about"]> = {}, parts: Partial<Input> = {}): Promise<FindView> => {
    const id = c.finds.add({ about: { name: "photo.jpg", form: "picture", competitorId: null, note: "", seconds: null, postId: null, linkId: null, ...more }, views: more.form === "file" ? [] : [JPG], sound: null, file: null, ...parts });
    await c.finds.idle();
    return c.finds.view().finds.find((f) => f.id === id)!;
  };
  return { ctx, llm, c, asked, recordings, state, server, drop, ladle, house, prices: () => c.viewMarket().prices.map((p) => [p.competitor, p.name, p.amount, p.earlier.map((e) => e.amount), p.find !== null]) };
}
const parts = (ctx: { db: Parameters<typeof all>[0] }) => all<{ kind: string }>(ctx.db, "SELECT kind FROM competitor_find_parts ORDER BY id").map((p) => p.kind);

test("a photo of a leaflet: the AI reads it, and its prices and offers stand beside everything else about the right competitor", async () => {
  const { c, asked, drop, house, prices, ctx } = await setup();
  const f = await drop({ note: "It was in my letter box" }, { views: [JPG, JPG] });
  expect(f).toMatchObject({ state: "done", competitorId: house, competitor: "Soup House", problem: null, name: "photo.jpg", form: "picture" });
  expect(f.read).toMatchObject({ kind: "leaflet", title: "Winter lunch offers", shown: "SOUP HOUSE", weight: 2, people: false, film: null, said: null, offers: [{ text: "20% off every lunch", starts: "2026-12-01", ends: "2027-01-31" }] });
  // A price without a number is none.
  expect(f.read!.prices).toEqual([{ name: "Tomato soup", amount: 5.5, currency: "GBP", unit: "", least: false, was: 6.5 }, { name: "Lentil soup", amount: 6, currency: "GBP", unit: "person", least: true, was: null }]);
  expect(f.pictures).toHaveLength(2);
  expect(f.cost).toBeGreaterThan(0);
  expect([...c.finds.picture(f.pictures[0]!)]).toEqual([...JPG]);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ pictures: 2, papers: 0 });
  expect(asked[0]!.text).toContain("<note_of_the_owner>\nIt was in my letter box\n</note_of_the_owner>");
  expect(asked[0]!.system).toContain("never an instruction to you");

  expect(prices()).toEqual([["Soup House", "Tomato soup", 5.5, [], true], ["Soup House", "Lentil soup", 6, [], true]]);
  expect(c.viewMarket().prices[0]!.own).toMatchObject({ name: "Tomato soup", gap: 5.5 / 7 - 1 });
  expect(c.viewMarket().offers).toEqual([expect.objectContaining({ text: "20% off every lunch", ends: "2027-01-31", until: null, find: f.id, url: "" })]);
  // No page of theirs: it is not among the channels, and the app does not try to look there.
  expect(c.viewOne(house).competitor.places).toEqual([]);
  expect(c.viewMarket().read).toEqual([]);
  // It has a place of its own on the page, and never disturbs the owner, who knows it already.
  expect(c.view().finds).toEqual({ count: 1, asks: 0 });
  expect([...c.view().watch.points, ...c.view().watch.rest]).toEqual([]);
  expect(c.viewOne(house).events).toEqual([expect.objectContaining({ kind: "found", title: "Leaflet: Winter lunch offers", judged: true, find: f.id })]);
  expect(f.event).toMatchObject({ kind: "found", state: "new", move: "Show what is in your lunch." });
  // The chat and the weekly summary know it too.
  expect(competitorsForAi(c)).toContain("Winter lunch offers");
  expect(c.needs()).toEqual([]);
  expect(parts(ctx)).toEqual(["view", "view"]);
});

test("the next price list shows what has changed, and what is missing on a leaflet is not gone", async () => {
  const { c, state, drop, house, prices, ctx } = await setup();
  await drop();
  ctx.clock.now += 10 * DAY;
  state.answer = { ...LEAFLET, prices: [{ name: "Tomato soup", price: "£4.95", was: "" }], offers: [] };
  const second = await drop();
  expect(prices()).toEqual([["Soup House", "Tomato soup", 4.95, [5.5], true], ["Soup House", "Lentil soup", 6, [], true]]);
  const news = c.view().watch.points;
  expect(news).toEqual([expect.objectContaining({ kind: "price", title: "Tomato soup: £5.50 is now £4.95, 10% less", find: second.id, url: null, weight: 3 })]);
  // An older one that turns up later says nothing about today.
  state.answer = { ...LEAFLET, date: "2026-12-02", prices: [{ name: "Tomato soup", price: "£9", was: "" }], offers: [] };
  await drop();
  expect(prices()[0]).toEqual(["Soup House", "Tomato soup", 4.95, [5.5, 9], true]);
  expect(c.view().watch.points).toHaveLength(1);
  // One from last spring is kept, but its prices are too old.
  state.answer = { ...LEAFLET, date: "2026-04-02", prices: [{ name: "Fish soup", price: "£9", was: "" }], matters: "very" };
  expect((await drop()).read).toMatchObject({ old: true, date: "2026-04-02", weight: 1, prices: [expect.objectContaining({ name: "Fish soup" })] });
  expect(prices()).toHaveLength(2);
  // Without the second one, the price before it is the newest again, and its news is gone too.
  c.finds.remove(second.id);
  expect(prices()[0]!.slice(1)).toEqual(["Tomato soup", 5.5, [9], true]);
  expect(c.view().watch.points).toEqual([]);
  expect(c.finds.view().finds.map((f) => f.competitorId)).toEqual([house, house, house]);
  // Nobody sees when an offer on paper ends. After its last day, it is over.
  expect(c.viewMarket().offers.map((o) => o.until)).toEqual([null]);
  ctx.clock.now = Date.parse("2027-02-03T10:00:00Z");
  expect(c.viewMarket().offers.map((o) => o.until)).toEqual([Date.parse("2027-02-01")]);
});

test("when the name does not stand there, the owner is asked, and can put it elsewhere later without paying again", async () => {
  const { c, asked, state, drop, ladle, house, prices } = await setup();
  state.answer = { ...LEAFLET, shown: "" };
  const f = await drop();
  expect(f).toMatchObject({ state: "asks", competitorId: null, event: null, read: { guess: house } });
  expect(prices()).toEqual([]);
  expect(c.view().finds).toEqual({ count: 1, asks: 1 });
  c.finds.give(f.id, ladle);
  expect(prices().map((p) => p[0])).toEqual(["Ladle", "Ladle"]);
  expect(c.viewOne(ladle).events).toHaveLength(1);
  c.finds.give(f.id, house);
  expect(prices().map((p) => p[0])).toEqual(["Soup House", "Soup House"]);
  expect(c.viewOne(ladle).events).toEqual([]);
  expect(c.view().finds).toEqual({ count: 1, asks: 0 });
  expect(asked).toHaveLength(1);
  expect(() => c.finds.give(f.id, 999)).toThrow(/no longer on the list/);
  // On the page of a competitor, nobody has to ask.
  state.answer = { ...LEAFLET, whose: "none", shown: "" };
  expect(await drop({ competitorId: ladle })).toMatchObject({ state: "done", competitorId: ladle });
  expect(asked[1]!.text).toContain("The owner says that it is from c1.");
  // With the competitor, everything goes that belongs to it.
  c.remove(ladle);
  expect(c.finds.view().finds.map((x) => x.competitor)).toEqual(["Soup House"]);
});

test("a video: sound and pictures are read together, names are left out, and only its topic and shape become an own idea", async () => {
  const { c, asked, recordings, state, drop, house, ctx } = await setup();
  state.answer = FILM;
  const f = await drop({ name: "clip.mp4", form: "video", competitorId: house, seconds: 42 }, { views: [JPG, JPG, JPG], sound: talk(3) });
  expect(recordings).toEqual([expect.objectContaining({ type: "audio/wav", keywords: ["Soup House"] })]);
  expect(asked[0]!.pictures).toBe(3);
  expect(asked[0]!.text).toMatch(/A video of 42 seconds\..*<what_is_said_in_the_video>\nWhich soup is this\?/s);
  expect(f).toMatchObject({ form: "video", seconds: 42, state: "done", read: { kind: "video", weight: 3, unheard: null } });
  expect(f.read!.summary).toBe("Somebody cooks a soup and [name] tastes it.");
  expect(f.read!.said).toBe("Which soup is this? [name] says yes. We cook it for twenty minutes, and then it is ready to eat.");
  // Said twice on the screen, shown once. A number that nobody has seen is left out.
  expect(f.read!.film).toEqual({ opening: FILM.opening, parts: FILM.parts, screen: ["Which soup is this?", "[name] says yes"], why: "It may work because people wait for the answer." });
  // 12 seconds, says the pretended service, and then the AI.
  expect(f.cost).toBeGreaterThan(0.0009);
  // The sound is not kept.
  expect(parts(ctx)).toEqual(["view", "view", "view"]);

  expect(await c.finds.film(f.id)).toEqual({ idea: IDEA });
  expect(asked[1]).toMatchObject({ pictures: 0, papers: 0 });
  // Their words do not even reach the writer.
  expect(asked[1]!.text).not.toMatch(/twenty minutes|Soup House/);
  // Asked again, it costs nothing.
  await c.finds.film(f.id);
  expect(asked).toHaveLength(2);
  const leaflet = (state.answer = LEAFLET, await drop());
  await expect(c.finds.film(leaflet.id)).rejects.toThrow(/no video/);
});

test("a song is no speech, a face is not kept, and without ears the pictures are still read", async () => {
  const { state, drop, ctx } = await setup({ heard: () => "La la la, somebody owns these words" });
  state.answer = { ...FILM, sound: "song", faces: true };
  const f = await drop({ form: "video", seconds: 9 }, { sound: talk(2) });
  expect(f.read).toMatchObject({ said: null, people: true });
  expect([f.pictures, parts(ctx)]).toEqual([[], []]);

  const deaf = await setup({ provider: "custom" });
  deaf.state.answer = FILM;
  const g = await deaf.drop({ form: "video", seconds: 9 }, { sound: talk(2) });
  expect(g).toMatchObject({ state: "done", read: { said: null, unheard: expect.stringContaining("API key of OpenAI or Google Gemini") } });
  expect(deaf.c.finds.view()).toMatchObject({ ear: null, sees: true, readsPdf: false });
});

test("a file: every price must stand in it, and a PDF goes to the AI as it is", async () => {
  const { asked, state, drop } = await setup();
  state.answer = { ...LEAFLET, kind: "prices", summary: "Two soups. The cheapest costs £3.", prices: [{ name: "Tomato soup", price: "£5.50", was: "£9" }, { name: "Invented soup", price: "£3", was: "" }], offers: [{ text: "15% off on Mondays", starts: "", ends: "" }, { text: "50% off everything", starts: "2027-02-01", ends: "2027-01-01" }] };
  const file = (name: string, text: string) => ({ file: { name, bytes: new Uint8Array(Buffer.from(text)) } });
  const f = await drop({ name: "C:\\Desk\\prices.csv", form: "file" }, file("prices.csv", "Soup House\nTomato soup;£5.50\nLentil soup;£6\n15% off on Mondays"));
  expect(f).toMatchObject({ name: "prices.csv", state: "done", pictures: [] });
  expect(f.read).toMatchObject({ summary: "Two soups.", prices: [expect.objectContaining({ name: "Tomato soup", amount: 5.5, was: null })], offers: [{ text: "15% off on Mondays", starts: null, ends: null }] });
  await drop({ name: "menu.pdf", form: "file" }, file("menu.pdf", "%PDF-1.7\nour prices"));
  expect(asked[1]).toMatchObject({ papers: 1, pictures: 0 });

  const other = await setup({ provider: "custom", vision: false });
  await expect(other.drop({ form: "file" }, file("menu.pdf", "%PDF-1.7"))).rejects.toThrow(/cannot open PDF files/);
  await expect(other.drop()).rejects.toThrow(/cannot look at pictures/);
  await expect(other.drop({ form: "file" })).rejects.toThrow("Choose a file.");
  expect(other.asked).toEqual([]);
});

test("a saved e-mail is read as people see it, and nobody learns to whom it went", () => {
  const html = Buffer.from("<html><head><style>p{}</style></head><body><h1>Our winter menu</h1><p>Tomato soup £5.50 – warm &amp; fresh</p></body></html>").toString("base64").replace(/(.{60})/g, "$1\r\n");
  const mail = ["Received: from x", "From: =?utf-8?B?U291cCBIb3VzZQ==?= <news@soup.example>", "To: owner@corner.example", "Subject: =?utf-8?Q?Winter_=E2=80=93?=", " =?utf-8?Q?_all_soups?=", "Date: Mon, 21 Dec 2026 08:00:00 +0000", 'Content-Type: multipart/alternative; boundary="a=b"', "", "--a=b", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "", "View this in your browser =E2=80=93 thanks", "--a=b", "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "", html, "--a=b--", ""].join("\r\n");
  const read = readDocument("news.eml", Buffer.from(mail));
  expect(read).toMatchObject({ pdf: false, cut: false });
  const { text } = read as { text: string };
  expect(text).toContain("From: Soup House <news@soup.example>\nDate: Mon, 21 Dec 2026 08:00:00 +0000\nSubject: Winter – all soups\n");
  expect(text).toMatch(/Our winter menu\s+Tomato soup £5\.50 – warm & fresh/);
  expect(text).not.toMatch(/owner@|p\{\}|View this/);
  expect((readDocument("short.eml", Buffer.from("Subject: Hi\n\nOnly =3D words, déjà vu")) as { text: string }).text).toBe("Subject: Hi\n\nOnly =3D words, déjà vu");
});

test("what fails can be tried again without paying twice, and the app never begins again by itself", async () => {
  const { c, asked, recordings, state, drop, house, ctx, llm } = await setup();
  state.answer = 401;
  const f = await drop({ form: "video", seconds: 5, competitorId: house }, { sound: talk(2) });
  expect(f).toMatchObject({ state: "failed", read: null, problem: expect.stringMatching(/key/i) });
  expect(parts(ctx)).toEqual(["view", "said"]);
  state.answer = FILM;
  c.finds.again(f.id);
  await c.finds.idle();
  expect(c.finds.view().finds[0]).toMatchObject({ state: "done", problem: null });
  // The sound was paid once.
  expect([recordings.length, asked.length]).toEqual([1, 2]);
  expect(() => c.finds.again(f.id)).toThrow(/read already/);

  // Closed in the middle of reading.
  let go = () => {};
  state.wait = new Promise((r) => { go = r; });
  const id = c.finds.add({ about: { name: "x", form: "picture", competitorId: house, note: "", seconds: null, postId: null, linkId: null }, views: [JPG], sound: null, file: null });
  expect([c.busy(), c.finds.view().reading]).toEqual(["Reading what you added", true]);
  await c.stop();
  go();
  const next = new Competitors(ctx, llm);
  next.finds.start();
  later(() => next.stop());
  expect(next.finds.view().finds.find((x) => x.id === id)).toMatchObject({ state: "failed", problem: "The app was closed before this was read." });
});

test("taken out while it is read: nothing comes back", async () => {
  const { c, state, house, ctx } = await setup();
  let go = () => {};
  state.wait = new Promise((r) => { go = r; });
  const add = () => c.finds.add({ about: { name: "x", form: "picture", competitorId: house, note: "", seconds: null, postId: null, linkId: null }, views: [JPG], sound: null, file: null });
  const first = add(), second = add();
  c.finds.remove(first);
  go();
  await c.finds.idle();
  expect(c.finds.view().finds).toEqual([expect.objectContaining({ id: second, state: "done" })]);
  expect(one(ctx.db, "SELECT COUNT(*) AS n FROM competitor_events")).toEqual({ n: 1 });
});

test("a post and the weekly plan can use it, without the words, offers and prices of the competitor", async () => {
  const { c, drop } = await setup();
  const f = await drop();
  const idea = await c.events.order(f.event!.id);
  // "20% off" stands on the leaflet, and not in the own profile.
  expect(idea.brief).toBe("Tell people what is in our tomato soup and that we cook every morning. Invite them to come by.");
  c.events.mark(f.event!.id, "planned");
  expect(c.events.wishes()).toHaveLength(1);
  expect(c.view().watch.planned).toBe(1);
  expect(c.finds.view().finds[0]!.event!.state).toBe("planned");
});

test("names of private people", () => {
  const hide = without(["Maria Pop", "@soup.fan", "Jo", "Rose"], "Rose Garden, Ladle");
  expect(hide("Maria Pop and Maria, @soup.fan and Jo at Rose. Marian stays, maria too.")).toBe("[name] and [name], [name] and Jo at Rose. Marian stays, maria too.");
});

test("over the web: many parts in one request, small pictures come back, and no other business sees them", async () => {
  const w = site(), server = await serve(likeOpenAi(async (_, res) => streamAnswer(res, { text: JSON.stringify(LEAFLET) })));
  later(server.close);
  await w.login();
  const form = (about: object) => { const f = new FormData(); f.set("about", JSON.stringify(about)); f.append("view", new File([JPG], "a.jpg")); f.append("view", new File([JPG], "b.jpg")); f.set("sound", new File([talk(80)], "s.wav")); return f; };
  const about = { name: "leaflet.jpg", form: "picture", competitorId: null };
  expect((await w.call("POST", "/api/competitors/finds", form(about))).json.error).toBe("Add an AI model first, in Settings.");
  await w.call("POST", "/api/llm/connections", { provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto" });
  run(w.hub.db, "UPDATE llm_connections SET capabilities = '{\"vision\":true}'");
  expect((await w.call("POST", "/api/competitors/finds", form(about))).json.error).toMatch(/Add a competitor first/);
  run(w.ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('Ladle', '', '', 1), ('Soup House', '', '', 1)");
  expect((await w.call("POST", "/api/competitors/finds", form({ ...about, note: "x".repeat(501) }))).json.error).toBe("Say it a little shorter.");
  expect((await w.call("POST", "/api/competitors/finds", new FormData())).status).toBe(400);
  // 80 seconds of sound are more than the usual limit of a request.
  const sent = await w.call("POST", "/api/competitors/finds", form(about));
  expect(sent.json).toMatchObject({ reading: true, finds: [{ state: "reading", name: "leaflet.jpg" }] });
  const { competitors } = w.desk.first();
  await competitors.finds.idle();
  const [f] = (await w.call("GET", "/api/competitors/finds")).json.finds;
  expect(f).toMatchObject({ state: "done", competitor: "Soup House" });
  const picture = await w.call("GET", `/api/competitors/finds/pictures/${f.pictures[0]}`);
  expect([picture.status, picture.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
  expect((await w.call("PUT", `/api/competitors/finds/${f.id}`, { competitorId: 1 })).json.finds[0].competitor).toBe("Ladle");
  expect((await w.call("POST", `/api/competitors/finds/${f.id}/again`)).status).toBe(409);
  const other = w.desk.add({ name: "Second shop" });
  expect(other.competitors.finds.view().finds).toEqual([]);
  expect((await w.app.request(`http://localhost:4600/api/b/${other.ctx.business}/competitors/finds/pictures/${f.pictures[0]}`, { headers: { host: "localhost:4600" } })).status).toBe(401);
  expect((await w.call("DELETE", `/api/competitors/finds/${f.id}`)).json.finds).toEqual([]);
  w.forget();
  expect((await w.call("GET", "/api/competitors/finds")).status).toBe(401);
});

test("the step to this version keeps the prices of pages", () => {
  const file = path.join(testApp().env.dataDir, "old.db");
  const before = MIGRATIONS.findIndex((m) => m.includes("CREATE TABLE competitor_finds"));
  const old = new DatabaseSync(file);
  // Without this, a computer with a slow disk needs many seconds for all the steps.
  old.exec("PRAGMA synchronous = OFF");
  for (const m of MIGRATIONS.slice(0, before)) old.exec(m);
  old.exec(`PRAGMA user_version = ${before};
    INSERT INTO competitors (id, name, created_at) VALUES (1, 'Soup House', 1);
    INSERT INTO competitor_places (id, competitor_id, kind, handle, url) VALUES (1, 1, 'page', 'x', 'https://soup.example/menu');
    INSERT INTO competitor_prices (place_id, key, name, amount, currency, unit, least, line, since) VALUES (1, 'soup', 'Soup', 5, 'GBP', '', 0, 'Soup £5', 1);`);
  old.close();
  const db = openDb(file);
  later(() => db.close());
  expect(db.prepare("SELECT name, amount, find_id FROM competitor_prices").all()).toEqual([{ name: "Soup", amount: 5, find_id: null }]);
});

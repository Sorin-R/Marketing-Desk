import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { saveAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors, competitorsForAi } from "../src/server/competitors.ts";
import { connector } from "../src/server/connectors/index.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, MIGRATIONS, one, openDb, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { kindOf, nameFromAddress } from "../src/server/sitemap.ts";
import type { EventKind } from "../src/shared/events.ts";
import { WATCH_START } from "../src/shared/events.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { type FakePublic, fakeNetworks, fakeWebsite } from "./helpers/fake-competitors.ts";
import { likeOpenAi, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";
import { FakeTelegram, OWNER, TOKEN } from "./helpers/telegram.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Wednesday. */
const NOW = Date.parse("2026-12-23T12:00:00Z");
const steady = (likes: number[]): FakePublic[] => likes.map((l, i) => ({ id: `p${i}`, at: NOW - (likes.length - i) * 3 * DAY, text: `Post number ${i} about soup`, likes: l }));
const list = (...lines: string[]) => lines.map((l) => `<p>${l}</p>`).join("");

/** An app that watches one competitor, whose website and channels a test can change. */
async function setup(o: { ai?: (system: string, asked: string) => unknown; price?: number | null } = {}) {
  const net = fakeNetworks();
  const web = await fakeWebsite();
  later(web.close);
  const ctx = testApp({ fetch: net.fetch, allowPrivatePages: true });
  const llm = new Llm(ctx);
  const asked: { system: string; text: string }[] = [];
  const state = { down: 0 };
  if (o.ai) {
    const server = await serve(likeOpenAi(async (req, res) => {
      if (state.down) return reply(res, state.down, { error: { message: "no" } });
      const system = String(req.json.messages[0].content), text = String(req.json.messages.at(-1).content);
      asked.push({ system, text });
      return streamAnswer(res, { text: JSON.stringify(o.ai!(system, text)) });
    }));
    later(server.close);
    llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", ...(o.price !== null && { priceIn: o.price ?? 1, priceOut: o.price ?? 1 }) });
  }
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "A soup shop in Leith.", products: [{ name: "Tomato soup", description: "", price: "£7", url: "" }, { name: "Bread", description: "", price: "2.50", url: "" }] });
  await saveAccount(ctx, connector(ctx, "instagram")!, { account: "1", page: "2", token: "EAAinvented" });
  const c = new Competitors(ctx, llm);
  c.visitor.gap = 0;
  later(() => c.stop());
  const add = async (...places: { address: string; as?: "page" | "site" }[]) => { const id = await c.add({ name: "Soup House", site: "", about: "", places }); await c.idle(); return id; };
  /** So much later, and everything that is due is read. */
  const wait = async (ms: number) => { ctx.clock.now += ms; await c.tick(); await c.idle(); };
  const events = (kind?: EventKind) => { const w = c.view().watch; return [...w.points, ...w.rest].filter((e) => !kind || e.kind === kind); };
  return { ctx, llm, net, web, c, add, asked, state, wait, events };
}

test("prices: the first look is only the beginning, then a lower price is news with its proof", async () => {
  const { web, c, add, wait, events } = await setup();
  web.pages["/menu"] = list("Our menu", "Tomato soup £6.50", "Lentil soup £7", "Fresh bread £2", "We cook every morning from half past six.");
  await add({ address: `${web.url}/menu`, as: "page" });
  expect(events()).toEqual([]);
  let m = c.viewMarket();
  expect(m.prices.map((p) => [p.name, p.amount, p.first, p.own?.name ?? null, p.own?.gap ?? null])).toEqual([["Fresh bread", 2, true, "Bread", 2 / 2.5 - 1], ["Tomato soup", 6.5, true, "Tomato soup", 6.5 / 7 - 1], ["Lentil soup", 7, true, null, null]]);
  expect(m.read).toEqual([expect.objectContaining({ prices: 3, note: null })]);

  // Nothing has changed, so nothing is told.
  await wait(25 * HOUR);
  expect(events()).toEqual([]);

  web.pages["/menu"] = list("Our menu", "Tomato soup £5.50", "Lentil soup £7.20", "Fresh bread £2", "Pumpkin soup £8", "We cook every morning from half past six.");
  await wait(25 * HOUR);
  expect(events("price")).toEqual([
    expect.objectContaining({ title: "Tomato soup: £6.50 is now £5.50, 15% less", before: "Tomato soup £6.50", after: "Tomato soup £5.50", url: `${web.url}/menu`, weight: 3, state: "new", why: "People who compare see a lower price there now. You ask £7 for “Tomato soup”." }),
    expect.objectContaining({ title: "Lentil soup: £7 is now £7.20, 2.9% more", weight: 2 }),
  ]);
  expect(events("product")).toEqual([expect.objectContaining({ title: "New: Pumpkin soup, £8", weight: 2 })]);
  // The most important comes first.
  expect(c.view().watch.points.map((e) => e.weight)).toEqual([3, 2, 2]);
  m = c.viewMarket();
  expect(m.prices.find((p) => p.name === "Tomato soup")).toMatchObject({ amount: 5.5, first: false, earlier: [{ amount: 6.5, first: true }] });

  // Sold out for one day is no news in both directions.
  web.pages["/menu"] = web.pages["/menu"]!.replace("<p>Lentil soup £7.20</p>", "");
  await wait(25 * HOUR);
  expect(events("product").filter((e) => e.title.startsWith("No longer"))).toEqual([expect.objectContaining({ weight: 1 })]);
  web.pages["/menu"] += list("Lentil soup £7.20");
  await wait(25 * HOUR);
  expect(events("product").filter((e) => e.title.startsWith("New"))).toHaveLength(1);
  expect(c.viewMarket().prices.find((p) => p.name === "Lentil soup")!.earlier).toHaveLength(1);
  // The assistant sees the same table.
  expect(competitorsForAi(c)).toContain('"product":"Tomato soup","price":"£5.50","before":"£6.50"');
});

test("prices: many at once are one event, and an empty or rebuilt page is no price war", async () => {
  const { web, c, add, wait, events, ctx } = await setup();
  const menu = (add_: number) => list(...["Tomato", "Lentil", "Pea", "Pumpkin", "Fish", "Onion"].map((s, i) => `${s} soup £${(5 + i + add_).toFixed(2)}`));
  web.pages["/menu"] = menu(0);
  await add({ address: `${web.url}/menu`, as: "page" });
  web.pages["/menu"] = menu(1);
  await wait(25 * HOUR);
  expect(events()).toEqual([expect.objectContaining({ kind: "price", title: "6 prices went up, by 14% on average", before: expect.stringContaining("Tomato soup: £5\nLentil soup: £6"), weight: 2 })]);

  web.pages["/menu"] = list("Our kitchen is closed for a short holiday, we are back soon.");
  await wait(25 * HOUR);
  expect(c.viewMarket().prices).toHaveLength(6);
  expect(c.viewMarket().read[0]!.note).toMatch(/found no prices on this page today/);

  web.pages["/menu"] = list(...["Bowls", "Plates", "Drinks", "Cakes", "Salads"].map((s, i) => `${s} box ${i}: £${10 + i}`));
  await wait(25 * HOUR);
  expect(events("price")).toHaveLength(1);
  expect(events("product")).toEqual([expect.objectContaining({ title: "The prices on “/menu” are listed in a new way", weight: 1 })]);
  expect(c.viewMarket().prices.every((p) => p.first)).toBe(true);

  // One year is kept, and not more.
  ctx.clock.now += 400 * DAY;
  await wait(0);
  expect(one<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM competitor_prices WHERE until IS NOT NULL")!.n).toBe(0);
});

test("an app that was updated tells nothing about prices that it sees for the first time", async () => {
  const { web, ctx, add, wait, events } = await setup();
  web.pages["/menu"] = list("Our menu", "Tomato soup £6.50", "Lentil soup £7", "20% off everything until 31 January");
  await add({ address: `${web.url}/menu`, as: "page" });
  // As if an older version had read the page.
  run(ctx.db, "UPDATE competitor_places SET priced = 0");
  ctx.db.exec("DELETE FROM competitor_prices; DELETE FROM competitor_offers;");
  await wait(25 * HOUR);
  expect(events()).toEqual([]);
});

test("the owner says which own product belongs beside theirs, or that none does", async () => {
  const { web, c, add } = await setup();
  web.pages["/menu"] = list("Our menu", "Soup of the day £6", "Tomato soup from £5");
  await add({ address: `${web.url}/menu`, as: "page" });
  const row = (name: string) => c.viewMarket().prices.find((p) => p.name === name)!;
  // "from" and a fixed price cannot be compared.
  expect(row("Tomato soup").own).toEqual({ name: "Tomato soup", price: "£7", gap: null });
  expect(row("Soup of the day")).toMatchObject({ own: null, chosen: false });
  c.market.pair(row("Soup of the day").placeId, row("Soup of the day").key, "Tomato soup");
  expect(row("Soup of the day")).toMatchObject({ own: { name: "Tomato soup", gap: 6 / 7 - 1 }, chosen: true });
  c.market.pair(row("Tomato soup").placeId, row("Tomato soup").key, "");
  expect(row("Tomato soup")).toMatchObject({ own: null, chosen: true });
  c.market.pair(row("Tomato soup").placeId, row("Tomato soup").key, null);
  expect(row("Tomato soup").own).not.toBeNull();
  expect(() => c.market.pair(row("Tomato soup").placeId, row("Tomato soup").key, "Car")).toThrow(/no longer in your business profile/);
  expect(() => c.market.pair(1, "nothing", "")).toThrow(/no longer on the list/);
});

test("offers have a beginning and an end, a countdown is the same offer, and other words wait for a reader", async () => {
  const { web, c, add, wait, events } = await setup();
  const about = "We cook every morning from half past six with vegetables from the market.";
  web.pages["/"] = list("Welcome to the Soup House", "Second bowl half price every Monday", about);
  await add({ address: `${web.url}/`, as: "page" });
  expect(c.viewMarket().offers).toEqual([expect.objectContaining({ text: "Second bowl half price every Monday", first: true, until: null })]);
  web.pages["/"] = list("Welcome to the Soup House", "20% off all soups until 31 January, only 9 days left", about);
  await wait(25 * HOUR);
  expect(events("offer")).toEqual([expect.objectContaining({ title: "New offer: 20% off all soups until 31 January, only 9 days left", weight: 3, why: expect.stringContaining("runs until 31 January") })]);
  web.pages["/"] = list("Welcome to the Soup House", "20% off all soups until 31 January, only 8 days left", about);
  await wait(25 * HOUR);
  expect(events("offer")).toHaveLength(1);
  expect(c.viewMarket().offers.map((o) => [o.text.slice(-11), o.ends, o.until === null])).toEqual([["8 days left", "2027-01-31", true], ["very Monday", null, false]]);
  expect(events("words")).toEqual([]);
  web.pages["/"] = list("Welcome to the Soup House", "20% off all soups until 31 January, only 8 days left", "From March we also cook for weddings and for parties of any size.");
  await wait(25 * HOUR);
  expect(events("words")).toEqual([expect.objectContaining({ before: about, after: "From March we also cook for weddings and for parties of any size.", weight: 1 })]);
});

test("new pages: the list of the website tells them, by their kind, and the first look tells none", async () => {
  expect(["/services/garden-lighting/", "/areas-we-cover/leith", "/shop/oak-bench", "/careers/chef", "/blog/ten-tips", "/2026/12/hello", "/about-us", "/privacy-policy"].map((p) => kindOf(`https://a.example${p}`))).toEqual(["service", "town", "product", "job", "news", "news", "other", "other"]);
  expect(nameFromAddress("https://a.example/services/garden-lighting.html")).toBe("Garden lighting");

  const { web, c, add, wait, events, ctx } = await setup();
  const map = (...paths: string[]) => `<?xml version="1.0"?><urlset>${paths.map((p) => `<url><loc>{me}${p}</loc></url>`).join("")}<url><loc>https://else.example/services/x</loc></url></urlset>`;
  web.robots = `User-agent: *\nDisallow: /secret\nSitemap: ${web.url}/lists.xml`;
  web.pages["/lists.xml"] = "<sitemapindex><sitemap><loc>{me}/pages.xml</loc></sitemap><sitemap><loc><![CDATA[{me}/image-sitemap.xml]]></loc></sitemap></sitemapindex>";
  web.pages["/pages.xml"] = map("/", "/menu", "/about");
  await add({ address: web.url, as: "site" });
  expect(events()).toEqual([]);
  expect(web.visits()).not.toContain("/image-sitemap.xml");
  web.pages["/pages.xml"] = map("/", "/menu/", "/about", "/areas/leith", "/blog/hello", "/services/catering", "/secret/services/new-thing");
  web.pages["/areas/leith"] = "<title>Soup in Leith | Soup House</title><p>We are in Leith now</p>";
  await wait(25 * HOUR);
  expect(events("page").map((e) => [e.title, e.weight, e.url])).toEqual([
    // A page that programs may not open is named by its address, and is not opened.
    ["New service page: New thing", 2, `${web.url}/secret/services/new-thing`], ["New service page: Catering", 2, `${web.url}/services/catering`], ["New town page: Soup in Leith", 2, `${web.url}/areas/leith`],
  ]);
  expect(web.visits()).not.toContain("/secret/services/new-thing");
  expect(web.visits()).not.toContain("/blog/hello");
  expect(c.viewMarket().pages).toHaveLength(3);
  await wait(25 * HOUR);
  expect(events("page")).toHaveLength(3);
  // The website moved to other addresses. That is one event and no visits.
  const before = web.visits().length;
  web.pages["/pages.xml"] = map(...Array.from({ length: 40 }, (_, i) => `/new/${i}`));
  await wait(25 * HOUR);
  expect(events("page")).toContainEqual(expect.objectContaining({ title: "40 new pages at once", weight: 1 }));
  expect(web.visits().length - before).toBeLessThanOrEqual(3);

  web.robots = null;
  web.pages = { "/": "<p>hi</p>" };
  run(ctx.db, "UPDATE competitor_places SET next_at = 0");
  ctx.clock.now += 2 * DAY;
  await wait(0);
  expect(one<{ note: string }>(ctx.db, "SELECT note FROM competitor_places")!.note).toMatch(/keeps no list of its pages/);
});

test("channels are read every six hours: a post far above usual, a changed profile, silence and new followers", async () => {
  const { net, c, add, wait, events, ctx } = await setup();
  const soup = (net.instagram.souphouse = { followers: 1_000, posts: steady([10, 12, 11, 60, 12, 11, 10]), profile: { name: "Soup House", biography: "Soups to take away", website: "https://soup.example/" } });
  await add({ address: "https://www.instagram.com/souphouse/" });
  // Post number 3 was a success before anybody looked.
  expect(events()).toEqual([]);
  soup.posts.push({ id: "star", at: ctx.clock.now + 2 * HOUR, text: "Behind the pot: how we start at six", likes: 30, comments: 1 });
  soup.profile = { name: "Soup House", biography: "Soups and catering for weddings", website: "https://soup.example/catering" };
  await wait(5 * HOUR);
  expect(events()).toEqual([]);
  await wait(2 * HOUR);
  expect(events("post").map((e) => e.after)).toEqual(expect.arrayContaining(["Behind the pot: how we start at six"]));
  expect(events("profile")).toEqual([expect.objectContaining({ title: "New text and link in their profile on Instagram", before: "Soups to take away\nhttps://soup.example/", after: "Soups and catering for weddings\nhttps://soup.example/catering" })]);
  // It climbs, and stays one event.
  soup.posts.at(-1)!.likes = 90;
  await wait(7 * HOUR);
  expect(events("post").filter((e) => e.after.startsWith("Behind"))).toEqual([expect.objectContaining({ weight: 3, title: expect.stringMatching(/^A post on Instagram got [78](\.\d)? times their usual response$/) })]);

  for (let i = 0; i < 9; i++) { soup.followers += 12; await wait(DAY); }
  expect(events("followers")).toEqual([expect.objectContaining({ title: expect.stringMatching(/^\d+ more followers on Instagram in a week$/), weight: 2 })]);
  expect(events("silence")).toEqual([]);
  for (let i = 0; i < 7; i++) await wait(DAY);
  expect(events("silence")).toEqual([expect.objectContaining({ title: expect.stringMatching(/^Quiet on Instagram for 1\d days$/), after: "Last post: 23 December", before: expect.stringMatching(/^Usual: about one post every 3 days$/) })]);

  // If Instagram keeps the words of the profile to itself, everything else still works.
  net.silent = true;
  soup.followers = 2_000;
  await wait(7 * HOUR);
  expect(c.view().competitors[0]!.places[0]).toMatchObject({ followers: 2_000, note: null });
  expect(events("profile")).toHaveLength(1);
});

/** Three things that happened, without waiting for them. */
function happened(ctx: Awaited<ReturnType<typeof setup>>["ctx"], competitor: number, ...items: Partial<{ kind: EventKind; title: string; weight: number; before: string; after: string; state: string; at: number; brief: string }>[]) {
  return items.map((x, i) => run(
    ctx.db, "INSERT INTO competitor_events (competitor_id, kind, stamp, at, title, before, after, weight, why, move, state, brief) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Because of the rule.', 'Do this.', ?, ?)",
    competitor, x.kind ?? "price", `t${Math.random()}`, x.at ?? ctx.clock.now - i * 1_000, x.title ?? `Thing ${i}`, x.before ?? "", x.after ?? "", x.weight ?? 2, x.state ?? "new", x.brief ?? null,
  ).id);
}

test("the brief has eight points at most, and “Not important” teaches the app, openly and only so far", async () => {
  const { ctx, c } = await setup();
  const id = await c.add({ name: "Soup House", site: "", about: "", places: [{ address: "https://www.facebook.com/souphouse" }] });
  const other = await c.add({ name: "The Ladle", site: "", about: "", places: [{ address: "https://www.facebook.com/ladle" }] });
  const ids = happened(ctx, id, ...Array.from({ length: 10 }, () => ({})), { kind: "offer", weight: 3, title: "New offer" }, { weight: 1 }, { at: ctx.clock.now - 20 * DAY, title: "Old" });
  let w = c.view().watch;
  expect(w.points).toHaveLength(8);
  expect(w.points[0]!.title).toBe("New offer");
  expect(w.rest).toHaveLength(5);
  expect(c.events.count()).toBe(8);

  for (const e of ids.slice(0, 2)) c.events.mark(e, "ignored");
  expect(c.view().watch.learned).toEqual([]);
  c.events.mark(ids[2]!, "ignored");
  w = c.view().watch;
  expect(w.learned).toEqual([{ competitorId: id, competitor: "Soup House", kind: "price", times: 3 }]);
  // Prices of this one are no longer in front, but nothing is lost, and the other one still counts.
  expect(w.points.map((e) => e.kind)).toEqual(["offer"]);
  happened(ctx, other, { title: "Theirs" });
  expect(c.view().watch.points.map((e) => e.title)).toEqual(["New offer", "Theirs"]);
  // A very important one still comes through.
  happened(ctx, id, { weight: 3, title: "Half price" });
  expect(c.view().watch.points.map((e) => e.title)).toContain("Half price");
  ctx.clock.now += 1_000;
  c.events.forgive("price", id);
  expect(c.view().watch.learned).toEqual([]);
  expect(c.view().watch.points).toHaveLength(8);

  c.events.set({ ...WATCH_START, quiet: ["price"] });
  expect(c.view().watch.points.map((e) => e.kind)).toEqual(["offer"]);
  c.events.mark(ids[0]!, "new");
  expect(() => c.events.mark(999, "new")).toThrow(/no longer on the list/);
});

const verdicts = (...events: object[]) => ({ events: events.map((e, i) => ({ id: `e${i + 1}`, title: "", proof: "", why: "", move: "", ...e })) });

test("the AI judges once a day at most, needs a proof for changed words, and stays below the limit", async () => {
  let answer: unknown = {};
  const { ctx, c, asked, wait, state } = await setup({ ai: () => answer, price: 1_000 });
  const id = await c.add({ name: "Soup House", site: "", about: "", places: [{ address: "https://www.facebook.com/souphouse" }] });
  happened(ctx, id, { state: "ignored", title: "New chef" }, { title: "Bread: £2 is now £1.90, 5% less", before: "Bread £2", after: "Bread £1.90" }, { kind: "words", weight: 1, title: "Changed words on “/”", before: "Closed on Monday", after: "From March we cook for weddings" }, { kind: "words", weight: 1, title: "Changed words on “/about”", after: "Our team is growing" });
  // Off until the owner wants it, because it costs money.
  await wait(HOUR);
  expect(asked).toEqual([]);
  expect(c.view().watch).toMatchObject({ ai: false, waiting: 3, hasAi: true });

  answer = verdicts({ matters: "no", why: "Bread is no part of it." }, { matters: "very", title: "They cook for weddings now", proof: "From March we cook for weddings", why: "You do that too. They have 500 orders.", move: "Show a wedding you cooked for." }, { matters: "yes", title: "They hire 20 people", proof: "Our team is growing fast", why: "x" });
  c.events.set({ ...WATCH_START, ai: true, wish: "Only things about weddings", limit: 5 });
  await wait(HOUR);
  expect(asked).toHaveLength(1);
  expect(asked[0]!.system).toContain("<the_owner_wants_to_hear_about>\nOnly things about weddings");
  expect(asked[0]!.text).toMatch(/<not_important>\n\["New chef"\]/);
  const w = c.view().watch;
  // The number that nobody knows is gone, and so is the claim that stands nowhere.
  expect(w.points).toEqual([expect.objectContaining({ title: "They cook for weddings now", why: "You do that too.", move: "Show a wedding you cooked for.", weight: 3, judged: true })]);
  expect(w.rest.filter((e) => e.state === "new").map((e) => [e.title, e.weight])).toEqual([["Bread: £2 is now £1.90, 5% less", 0], ["Changed words on “/about”", 0]]);
  expect(w.spent.dollars).toBeGreaterThan(0);

  // Not again today, also when there is something new.
  happened(ctx, id, { title: "Later" });
  await wait(HOUR);
  expect(asked).toHaveLength(1);
  answer = verdicts({ matters: "yes" });
  await wait(DAY);
  expect(asked).toHaveLength(2);
  expect(c.view().watch.rest.concat(c.view().watch.points).find((e) => e.title === "Later")).toMatchObject({ judged: true, why: "Because of the rule." });

  // The limit is used up. The rules go on for free.
  happened(ctx, id, { title: "After the limit" });
  c.events.set({ ...WATCH_START, ai: true, wish: "Only things about weddings", limit: 0.0001 });
  await wait(2 * DAY);
  expect(asked).toHaveLength(2);
  expect(c.view().watch.problem).toMatch(/limit of \$0 for this month is used up|limit of \$0\.00 for this month is used up/);
  expect(c.view().watch.points.map((e) => e.title)).toContain("After the limit");
  // A new month begins with nothing spent.
  ctx.clock.now = Date.parse("2027-01-04T12:00:00Z");
  expect(c.view().watch.spent).toEqual({ dollars: 0, unknown: false });

  // When the AI is away, the app says so and tries later, not every minute.
  happened(ctx, id, { title: "January" });
  c.events.set({ ...WATCH_START, ai: true, limit: 5 });
  state.down = 401;
  await wait(0);
  expect(c.view().watch.problem).toBeTruthy();
  const before = asked.length;
  state.down = 0;
  await wait(HOUR);
  expect(asked.length).toBe(before);
  await wait(6 * HOUR);
  expect(asked.length).toBe(before + 1);
  expect(c.view().watch.problem).toBeNull();
});

test("an own post from an event: nothing of the competitor reaches the writer, and the next plan can take it", async () => {
  let brief = "Show how our tomato soup is cooked. Soup House is cheaper. Tell people about 20% off. Invite them to Leith.";
  const { ctx, c, asked, add } = await setup({ ai: () => ({ topic: "How our soup is made", brief }) });
  const id = await add({ address: "https://www.facebook.com/souphouse" });
  const [one_, two] = happened(ctx, id, { kind: "offer", title: "New offer: 20% off all soups", after: "20% off all soups until 31 January" }, { kind: "post", after: "We love soup" }) as [number, number];
  expect(await c.events.order(one_)).toEqual({ topic: "How our soup is made", brief: "Show how our tomato soup is cooked. Invite them to Leith." });
  // Asked again, it costs nothing.
  await c.events.order(one_);
  expect(asked).toHaveLength(1);
  expect(c.events.wishes()).toEqual([]);
  c.events.mark(one_, "planned");
  expect(c.events.wishes()).toEqual([{ id: one_, topic: "How our soup is made", brief: "Show how our tomato soup is cooked. Invite them to Leith.", why: expect.any(String) }]);
  expect(c.view().watch).toMatchObject({ planned: 1, points: [expect.objectContaining({ id: two })] });
  brief = "Soup House says it.";
  await expect(c.events.order(two)).rejects.toThrow(/too close to the words/);
});

test("a mixed page: the AI says what costs what, every price must stand there, and it reads again only when prices change", async () => {
  const found = { prices: [{ name: "Tomato soup", price: "£5", line: "£5 £6 £7" }, { name: "Lentil soup", price: "£6", line: "£5 £6 £7" }, { name: "Truffle soup", price: "£7", line: "£5 £6 £7" }, { name: "Pea soup", price: "£9", line: "£5 £6 £7" }, { name: "Pea soup", price: "£7", line: "Pea soup £7" }] };
  const { web, c, add, wait, asked, events } = await setup({ ai: () => found });
  web.pages["/menu"] = `${list("Tomato soup, lentil soup and pea soup are cooked here every single morning by our two chefs, and you can take them away or eat them here with us at the long table.")}<table><tr><td>£5 £6 £7</td></tr></table><p>£8</p><hr><p>£9</p><p>£3</p><p>£4</p>`;
  await add({ address: `${web.url}/menu`, as: "page" });
  const [place] = c.viewMarket().mixed;
  expect(place).toMatchObject({ ai: false });
  expect(asked).toEqual([]);
  c.letAi(place!.placeId, true);
  await c.idle();
  // Truffle and the invented line are gone.
  expect(c.viewMarket().prices.map((p) => [p.name, p.amount])).toEqual([["Tomato soup", 5], ["Lentil soup", 6]]);
  await wait(25 * HOUR);
  expect(asked).toHaveLength(1);
  web.pages["/menu"] += list("£2");
  found.prices[0] = { name: "Tomato soup", price: "£6", line: "£5 £6 £7" };
  await wait(25 * HOUR);
  expect(asked).toHaveLength(2);
  expect(events("price").map((e) => e.title)).toEqual(["Tomato soup: £5 is now £6, 20% more"]);
  c.letAi(place!.placeId, false);
  await c.idle();
  expect(c.viewMarket()).toMatchObject({ prices: [], mixed: [expect.objectContaining({ ai: false })] });
});

test("on the phone: only from now on, very important things at once and the rest on the chosen day, and never twice", async () => {
  const tg = new FakeTelegram();
  const s = site({}, (async (input: string | URL, init?: RequestInit) => { const url = new URL(input); if (url.host === "api.telegram.org") return tg.fetch(url, init); throw new Error(url.host); }) as typeof fetch);
  await s.login();
  const { ctx, phone, call } = s;
  saveSettings(ctx, { timezone: "Europe/London" });
  const { code } = (await call("POST", "/api/phone", { token: TOKEN })).json.code;
  tg.write(`/start ${code.replace("-", "")}`);
  await phone.hear(0);
  tg.messages.length = 0;
  const id = (await call("POST", "/api/competitors", { name: "Soup House", site: "", about: "", places: [{ address: "https://www.facebook.com/souphouse" }] })).json.id;
  happened(ctx, id, { weight: 3, title: "Before", at: ctx.clock.now - HOUR });
  expect((await call("GET", "/api/competitors")).json.watch).toMatchObject({ hasPhone: true, phone: "off" });
  const set = (more: object) => call("PUT", "/api/competitors/watch", { ...WATCH_START, ...more });
  await set({ phone: "now" });
  expect((await call("PUT", "/api/competitors/watch", { ...WATCH_START, limit: -1 })).status).toBe(400);
  ctx.clock.now += HOUR;
  await phone.tick();
  expect(tg.messages).toEqual([]);
  happened(ctx, id, { weight: 3, title: "Half price" }, { weight: 2, title: "New town page" }, { weight: 1, title: "Small" });
  await phone.tick();
  await phone.tick();
  expect(tg.messages.map((m) => m.text)).toEqual([expect.stringContaining("News from a competitor\n\nSoup House\nHalf price\nDo this.")]);
  // Monday, 07:30, if the owner has chosen nothing else.
  ctx.clock.now = Date.parse("2026-12-28T07:00:00Z");
  await phone.tick();
  expect(tg.messages.map((m) => m.text)).toEqual([expect.stringContaining("Half price")]);
  ctx.clock.now = Date.parse("2026-12-28T07:31:00Z");
  await phone.tick();
  await phone.tick();
  expect(tg.messages.map((m) => m.text).slice(1)).toEqual([expect.stringMatching(/^Your competitors this week\n\n1\. Soup House\nNew town page\nDo this\.\n\nEverything with its proof/)]);
  expect(OWNER).toBeTruthy();
  // A quiet week brings no message.
  ctx.clock.now += 7 * DAY;
  await phone.tick();
  expect(tg.messages).toHaveLength(2);
});

test("the addresses for the screen: decide, take back, and an event of another business is not there", async () => {
  const s = site();
  await s.login();
  const { ctx, call } = s;
  const { id } = (await call("POST", "/api/competitors", { name: "Soup House", site: "", about: "", places: [{ address: "https://www.facebook.com/souphouse" }] })).json;
  const [e] = happened(ctx, id, { title: "Half price", weight: 3 });
  expect((await call("PUT", `/api/competitors/events/${e}`, { state: "ignored" })).json.watch.points).toEqual([]);
  expect((await call("PUT", `/api/competitors/events/${e}`, { state: "new" })).json.watch.points).toHaveLength(1);
  expect((await call("PUT", `/api/competitors/events/${e}`, { state: "used" })).status).toBe(400);
  expect((await call("POST", `/api/competitors/events/${e}/idea`, {})).status).toBe(409);
  expect((await call("POST", "/api/competitors/events/judge", {})).status).toBe(409);
  expect((await call("GET", "/api/competitors/market")).json).toMatchObject({ prices: [], offers: [], pages: [], own: [] });
  expect((await call("GET", `/api/competitors/${id}`)).json.events).toHaveLength(1);
  expect((await call("PUT", "/api/competitors/market/pair", { placeId: 1, key: "x", own: null })).status).toBe(404);
  expect((await call("PUT", "/api/competitors/places/99/ai", { on: true })).status).toBe(404);
  // With the competitor, everything about it goes.
  await call("DELETE", `/api/competitors/${id}`);
  expect(all(ctx.db, "SELECT 1 FROM competitor_events")).toEqual([]);
});

test("the step to this version keeps every competitor, and watches those with a website for new pages", () => {
  const file = path.join(testApp().env.dataDir, "old.db");
  const before = MIGRATIONS.findIndex((m) => m.includes("CREATE TABLE competitor_events"));
  const old = new DatabaseSync(file);
  // Without this, a computer with a slow disk needs many seconds for all the steps.
  old.exec("PRAGMA synchronous = OFF");
  for (const m of MIGRATIONS.slice(0, before)) old.exec(m);
  old.exec(`PRAGMA user_version = ${before};
    INSERT INTO competitors (id, name, site, about, created_at) VALUES (1, 'Soup House', 'https://soup.example', '', 1), (2, 'The Ladle', '', '', 1);
    INSERT INTO competitor_places (id, competitor_id, kind, handle, url, followers, seen) VALUES (1, 1, 'page', 'https://soup.example/menu', 'https://soup.example/menu', NULL, '["Tomato soup"]'), (2, 2, 'instagram', 'ladle', 'https://www.instagram.com/ladle/', 7, '[]');
    INSERT INTO competitor_changes (place_id, at, gone, added) VALUES (1, 5, '[]', '["Tomato soup"]');`);
  old.close();
  const db = openDb(file);
  later(() => db.close());
  expect(db.prepare("SELECT competitor_id, kind, handle, url, followers, seen, priced, ai FROM competitor_places ORDER BY id").all()).toEqual([
    { competitor_id: 1, kind: "page", handle: "https://soup.example/menu", url: "https://soup.example/menu", followers: null, seen: '["Tomato soup"]', priced: 0, ai: null },
    { competitor_id: 2, kind: "instagram", handle: "ladle", url: "https://www.instagram.com/ladle/", followers: 7, seen: "[]", priced: 0, ai: null },
    { competitor_id: 1, kind: "site", handle: "https://soup.example", url: "https://soup.example/", followers: null, seen: null, priced: 0, ai: null },
  ]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM competitor_changes").get()).toEqual({ n: 1 });
});

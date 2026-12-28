import { expect, test } from "vitest";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { searchPrices } from "../src/server/month.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";

const DAY = 86_400_000;
const at = (day: string, time = "12:00") => Date.parse(`${day}T${time}:00Z`);

function setup() {
  const ctx = testApp({ fetch: fakeNetworks().fetch }), c = new Competitors(ctx, new Llm(ctx));
  later(() => c.stop());
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "Soups.", products: [{ name: "Tomato soup", price: "£4", about: "" }] as any });
  const rival = (name: string, since: string) => run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES (?, '', '', ?)", name, at(since)).id;
  const place = (id: number, kind: string) => run(ctx.db, "INSERT INTO competitor_places (competitor_id, kind, handle, url, read_at, next_at) VALUES (?, ?, 'x', ?, ?, ?)", id, kind, `https://${kind}.example/${id}`, ctx.now(), ctx.now() + 900 * DAY).id;
  const post = (p: number, day: string, likes: number, text = "Soup") => run(ctx.db, "INSERT INTO competitor_posts (place_id, remote_id, at, text, url, form, numbers, read_at) VALUES (?, ?, ?, ?, NULL, 'picture', ?, ?)", p, `${day}${text}`, at(day), text, JSON.stringify({ likes }), at(day) + 9 * DAY);
  const event = (id: number, day: string, kind: string, title: string, weight = 2, time = "12:00") => run(ctx.db, "INSERT INTO competitor_events (competitor_id, kind, stamp, at, title, before, after, weight, why, move) VALUES (?, ?, ?, ?, ?, 'old', 'new', ?, 'why', 'move')", id, kind, title, at(day, time), title, weight);
  return { ctx, c, rival, place, post, event };
}

test("a month shows only what happened in it, next to the time before", () => {
  const s = setup();
  const soup = s.rival("Soup House", "2026-10-05"), insta = s.place(soup, "instagram"), tube = s.place(soup, "youtube");
  for (let n = 2; n < 9; n++) s.post(insta, `2026-11-0${n}`, 10);
  s.post(insta, "2026-11-20", 60, "Look into the pot");
  s.post(insta, "2026-10-30", 10);
  s.post(insta, "2026-12-01", 10);
  s.post(tube, "2026-11-10", 900, "A film");
  for (const [day, n] of [["2026-10-31", 100], ["2026-11-15", 120], ["2026-11-30", 130], ["2026-12-02", 500]] as const) run(s.ctx.db, "INSERT INTO competitor_days (place_id, day, followers) VALUES (?, ?, ?)", insta, day, n);
  s.event(soup, "2026-11-03", "price", "Tomato soup is cheaper", 3);
  s.event(soup, "2026-11-30", "words", "Not important", 0);
  s.event(soup, "2026-12-01", "offer", "In December");
  run(s.ctx.db, "INSERT INTO competitor_offers (place_id, key, text, starts, ends, since, until) VALUES (?, 'a', 'Two for one', NULL, NULL, ?, ?), (?, 'b', 'Gone before', NULL, NULL, ?, ?)", insta, at("2026-10-20"), at("2026-11-02"), insta, at("2026-10-06"), at("2026-10-08"));
  const v = s.c.months.view("2026-11");
  expect(v).toMatchObject({ months: ["2026-12", "2026-11", "2026-10"], from: "2026-11-01", to: "2026-11-30", over: true, next: [], asked: null });
  expect(v.sides[0]).toMatchObject({ id: null, name: "Corner Kitchen", posts: 0, news: [], offers: [] });
  // Eight posts on Instagram. The film on YouTube counts nowhere, because its rules allow no calculations.
  expect(v.sides[1]).toMatchObject({ name: "Soup House", posts: 8, before: 1, followers: 130, gained: 30, best: [{ text: "Look into the pot", times: 6 }], news: [{ title: "Tomato soup is cheaper" }], offers: [{ text: "Two for one" }] });
  expect(v.weeks.map((w) => [w.from, w.to, w.posts])).toEqual([["2026-11-01", "2026-11-07", [0, 6]], ["2026-11-08", "2026-11-14", [0, 1]], ["2026-11-15", "2026-11-21", [0, 1]], ["2026-11-22", "2026-11-28", [0, 0]], ["2026-11-29", "2026-11-30", [0, 0]]]);
  // This month is not over yet.
  expect(s.c.months.view(null)).toMatchObject({ month: "2026-12", to: "2026-12-23", over: false, sides: [{}, { posts: 1, before: 2, gained: 370 }] });
  expect(() => s.c.months.view("2026-09")).toThrow("knows nothing about this month");
  // On the first days of a month the last one is more useful.
  s.ctx.clock.now = at("2027-01-02");
  expect(s.c.months.view(null).month).toBe("2026-12");
});

test("the chat can ask about any days, for one competitor or all", () => {
  const s = setup();
  const soup = s.rival("Soup House", "2026-11-10"), bowls = s.rival("Miller’s Bowls", "2026-01-01"), page = s.place(soup, "page");
  s.event(soup, "2026-11-12", "price", "Tomato soup is cheaper");
  s.event(bowls, "2026-11-12", "page", "A page about catering");
  run(s.ctx.db, "INSERT INTO competitor_changes (place_id, at, gone, added) VALUES (?, ?, ?, ?)", page, at("2026-11-12"), JSON.stringify(["Soup 5"]), JSON.stringify(["Soup 4"]));
  const all = s.c.months.history("2026-11-01", "2026-11-30", null) as any;
  expect(all.sides.map((x: any) => x.name)).toEqual(["Corner Kitchen", "Miller’s Bowls", "Soup House"]);
  const one = s.c.months.history("2026-11-01", "2027-05-01", "the soup house") as any;
  expect(one).toMatchObject({ from: "2026-11-01", to: "2026-12-23", sides: [{ this_is: "the business of the owner" }, { name: "Soup House", note: expect.stringContaining("only since 2026-11-10"), what_changed: [{ day: "2026-11-12", what: "Tomato soup is cheaper", before: "old", now: "new" }], changed_lines_on_its_website: [{ new_lines: ["Soup 4"], lines_that_are_gone: ["Soup 5"] }] }] });
  expect(() => s.c.months.history("2026-11-01", "2026-11-30", "Nobody")).toThrow("The owner follows: Miller’s Bowls, Soup House.");
  expect(() => s.c.months.history("2026-12-01", "2026-11-30", null)).toThrow("comes after");
  expect(() => s.c.months.history("2020-01-01", "2020-02-01", null)).toThrow("keeps one year");
  expect(() => s.c.months.history("2027-01-01", "2027-02-01", null)).toThrow("still to come");
});

test("who is cheapest: the names that fit best come first by price, each currency for itself", () => {
  const p = (name: string, amount: number, more: object = {}) => ({ placeId: 1, key: name, competitorId: 1, competitor: "Fixit", name, url: "https://fixit.example", line: "", amount, currency: "GBP", unit: "", least: false, was: null, since: 0, first: false, earlier: [], own: null, chosen: false, find: null, ...more });
  const market = { prices: [p("Screen repair iPhone 15", 89), p("Screen repairs Galaxy", 70, { least: true, was: 80 }), p("Screen repair", 60, { currency: "EUR" }), p("Battery repair", 30), p("Phone case", 5)], own: [{ name: "Screen repair", price: "£75" }, { name: "Laptop", price: "£1" }], offers: [] };
  const found = searchPrices(market, "screen repair", () => "2026-12-01") as any;
  expect(found.prices_of_competitors_the_lowest_first.map((x: any) => [x.product, x.price])).toEqual([["Screen repair", "€60"], ["Screen repairs Galaxy", "from £70"], ["Screen repair iPhone 15", "£89"]]);
  expect(found.prices_of_competitors_the_lowest_first[1].instead_of).toBe("from £80");
  expect(found.own_prices).toEqual([{ name: "Screen repair", price: "£75" }]);
  expect(searchPrices(market, "haircut", () => "")).toMatchObject({ found: 0, note: expect.stringContaining("knows 5 prices") });
  expect(searchPrices(market, "", () => "")).toMatchObject({ found: 5 });
});

import { expect, test } from "vitest";
import { bestTimes, buckets, growth, intoBuckets, measured, scale } from "../src/shared/board.ts";
import { byAge } from "../src/shared/chats.ts";
import type { Numbers } from "../src/shared/results.ts";
import { colours, COLOURS, contrast, type Look, papers, readLook, START, TINTS } from "../src/web/look.ts";
import { WALLS } from "../src/web/walls.ts";

test("a saved look is read with care: whatever is in the browser, the app opens", () => {
  for (const broken of [null, "", "{", "7", "null", "[]", '"dark"']) expect(readLook(broken)).toEqual(START);
  expect(readLook(JSON.stringify({ mode: "dark", colour: "#7A3B8F", wall: "aurora", glass: true, tint: "#2563EB", clear: 25 }))).toEqual({ mode: "dark", colour: "#7a3b8f", wall: "aurora", glass: true, tint: "#2563eb", clear: 25 });
  // Somebody could put a style of their own there. Only colours come through.
  expect(readLook(JSON.stringify({ mode: "neon", colour: "red;background:url(https://x.example)", wall: "../x", glass: "yes", tint: 5, clear: 900 }))).toEqual({ ...START, clear: 40 });
  expect(readLook(JSON.stringify({ wall: "photo", clear: -3 }))).toMatchObject({ wall: "photo", clear: 0 });
});

test("text, links and charts can be read in every look, also in colours that people choose themselves", () => {
  const own = ["#ffff00", "#00ff66", "#ffffff", "#000000"];
  let looks = 0;
  for (const shade of ["light", "dark"] as const) for (const colour of [...COLOURS.map(([c]) => c), ...own]) for (const wall of [...WALLS.map((w) => w.id), "photo"] as Look["wall"][]) for (const tint of [...TINTS.map(([c]) => c), "#ffff00", "#000000"]) for (const clear of [0, 40]) {
    const look: Look = { ...START, colour, wall, glass: true, tint, clear }, c = colours(look, shade);
    for (const paper of papers(look, shade)) {
      for (const text of [shade === "light" ? "#1b2220" : "#ecf0ee", c.accent, c.muted, c.good, c.warn, c.bad, c.info]) if (contrast(text, paper) < 4.5) throw new Error(`${text} on ${paper} in ${JSON.stringify(look)}, ${shade}`);
      if (contrast(c.chart, paper) < 2.95) throw new Error(`chart ${c.chart} on ${paper} in ${JSON.stringify(look)}, ${shade}`);
    }
    expect(contrast(c.accentText, c.accent)).toBeGreaterThan(4.5);
    looks++;
  }
  expect(looks).toBeGreaterThan(2000);
});

test("chats stand under the day on which something was last written", () => {
  const now = new Date(2026, 11, 26, 9, 30).getTime(), at = (day: number, hour: number, month = 11) => ({ updatedAt: new Date(2026, month, day, hour).getTime() });
  const list = byAge([at(26, 9), at(26, 0), at(25, 23), at(25, 0), at(24, 23), at(19, 1), at(18, 23), at(27, 1, 10), at(3, 12, 5)], now);
  expect(list.map((g) => [g.title, g.items.length])).toEqual([["Today", 2], ["Yesterday", 2], ["The last 7 days", 2], ["The last 30 days", 2], ["Older", 1]]);
  expect(byAge([], now)).toEqual([]);
});

test("charts: days or weeks as columns, and every post in the right one", () => {
  expect(buckets("2026-12-26", 7).map((b) => b.from)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]);
  const weeks = buckets("2026-12-26", 90);
  expect(weeks).toHaveLength(13);
  expect([weeks[0], weeks.at(-1)]).toEqual([{ from: "2026-09-27", to: "2026-10-03" }, { from: "2026-12-20", to: "2026-12-26" }]);
  const row = (sentLocal: string) => ({ sentLocal });
  // The first post went out a few hours before the first column. It still counts.
  expect(intoBuckets([row("2026-12-19T22:00"), row("2026-12-20T08:00"), row("2026-12-26T09:00")], buckets("2026-12-26", 7)).map((l) => l.length)).toEqual([2, 0, 0, 0, 0, 0, 1]);
  expect(intoBuckets([row("2026-12-19T22:00"), row("2026-12-20T08:00")], weeks).map((l) => l.length).slice(-2)).toEqual([1, 1]);
});

test("charts: a number that nobody knows is no zero", () => {
  const post = (numbers: Numbers | null) => ({ result: numbers && { numbers, at: 0, byHand: false, gone: false, note: null } });
  expect(measured("views", [post(null), post({ likes: 3 })])).toBeNull();
  expect(measured("views", [post({ views: 0 }), post({ likes: 3 })])).toBe(0);
  expect(measured("responses", [post({ views: 10 })])).toBeNull();
  // Likes of a post without views do not make the rate better than it is.
  expect(measured("rate", [post({ views: 100, likes: 5 }), post({ likes: 95 })])).toBe(5);
  expect(measured("posts", [post(null)])).toBe(1);
  expect([growth(12, 10), growth(5, 0), growth(5, null), growth(null, 5), growth(0, 5)].map((x) => x && +x.toFixed(2))).toEqual([0.2, null, null, null, -1]);
});

test("charts: the scale has round steps, and a week has its best times", () => {
  expect(scale(0, 4100, true)).toEqual([0, 2000, 4000, 6000]);
  expect(scale(0, 3, true)).toEqual([0, 1, 2, 3]);
  expect(scale(0, 0, true)).toEqual([0, 1]);
  expect(scale(0, 9.3, false)).toEqual([0, 2.5, 5, 7.5, 10]);
  const cells = bestTimes([{ sentLocal: "2026-12-21T09:00", compared: 0.5 }, { sentLocal: "2026-12-21T11:59", compared: -0.1 }, { sentLocal: "2026-12-27T23:10", compared: 1 }, { sentLocal: "2026-12-22T09:00", compared: null }]);
  expect(cells).toHaveLength(42);
  expect(cells.filter((c) => c.posts)).toEqual([{ day: 0, part: 1, posts: 2, change: 0.2 }, { day: 6, part: 5, posts: 1, change: 1 }]);
});

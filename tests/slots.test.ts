import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { type Ctx, saveSettings } from "../src/server/context.ts";
import { run } from "../src/server/db.ts";
import { createPost } from "../src/server/posts.ts";
import { getSlots, nextFor, setSlots, slotsView, snap, useOf } from "../src/server/slots.ts";
import { nextFree, type Slot, tidySlots } from "../src/shared/slots.ts";
import { fakeFetch, testApp } from "./helpers/app.ts";

const DAY = 86_400_000;
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
/** Wednesday, 23 December 2026, noon in London. */
const NOW = Date.parse("2026-12-23T12:00:00Z");
const every = (at: string, ...days: number[]): Slot[] => days.map((day) => ({ day, at }));

test("the earliest fixed time that no other post has, and one for all channels if it is not far away", () => {
  const free = (slots: Record<string, Slot[]>, channels: string[], taken: { at: string; channels: string[] }[] = [], zone = "Europe/London") => nextFree(slots, channels, taken.map((t) => ({ ...t, at: Date.parse(`${t.at}:00Z`) })), NOW, zone);
  const slots = { a: every("18:00", 1, 3, 5), b: every("09:00", 4, 7).concat(every("18:00", 5)) };
  expect(free(slots, ["a"])).toEqual({ local: "2026-12-23T18:00", fits: ["a"] });
  // A time of this very hour is too close.
  expect(free({ a: every("12:05", 3) }, ["a"])).toEqual({ local: "2026-12-30T12:05", fits: ["a"] });
  expect(free(slots, ["a"], [{ at: "2026-12-23T18:30", channels: ["a"] }])).toEqual({ local: "2026-12-25T18:00", fits: ["a"] });
  expect(free(slots, ["a"], [{ at: "2026-12-23T18:30", channels: ["b"] }])?.local).toBe("2026-12-23T18:00");
  // Friday at 18:00 suits both, and that is worth two days.
  expect(free(slots, ["a", "b"])).toEqual({ local: "2026-12-25T18:00", fits: ["a", "b"] });
  // Nothing suits both, so the first one counts.
  expect(free({ a: every("18:00", 3), b: every("09:00", 4) }, ["a", "b", "c"])).toEqual({ local: "2026-12-23T18:00", fits: ["a"] });
  expect([free(slots, ["c"]), free({}, ["a"])]).toEqual([null, null]);
  // The times are those of the business, not of the computer.
  expect(free({ a: every("08:00", 3, 4) }, ["a"], [{ at: "2026-12-23T23:00", channels: ["a"] }], "Asia/Tokyo")?.local).toBe("2026-12-30T08:00");
  expect(tidySlots([{ day: 5, at: "18:00" }, { day: 1, at: "09:00" }, { day: 5, at: "18:00" }])).toEqual([{ day: 1, at: "09:00" }, { day: 5, at: "18:00" }]);
});

async function setup() {
  const ctx = testApp({ fetch: fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch });
  saveSettings(ctx, { timezone: "Europe/London" });
  const id = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  return { ctx, id, key: `discord/${id}`, targets: [{ network: "discord", accountId: id }] };
}
function online(ctx: Ctx, account: number, at: number, likes: number) {
  const post = run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at) VALUES ('Soup', '[]', 'finished', ?, ?, ?)", at, at, at).id;
  const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, sent_at) VALUES (?, 'discord', ?, 0, 'sent', ?, ?)", post, account, `m${post}`, at).id;
  run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, ?, ?, ?, 0)", target, JSON.stringify({ likes }), at + 3 * DAY, at + 400 * DAY);
}

test("posting times are kept for each channel, and drafts count as taken too", async () => {
  const { ctx, key, targets } = await setup();
  expect(nextFor(ctx, targets)).toBeNull();
  setSlots(ctx, key, every("18:00", 3, 5));
  expect(getSlots(ctx)).toEqual({ [key]: every("18:00", 3, 5) });
  const p = createPost(ctx, { title: "", campaign: "", text: "One", mediaIds: [], targets, scheduledLocal: nextFor(ctx, targets)!.local }, "agent", true);
  expect([p.scheduledLocal, nextFor(ctx, targets)?.local, nextFor(ctx, targets, p.id)?.local]).toEqual(["2026-12-23T18:00", "2026-12-25T18:00", "2026-12-23T18:00"]);
  expect(() => setSlots(ctx, "discord/99", [])).toThrow("no longer connected");
  expect(() => setSlots(ctx, key, Array.from({ length: 24 }, (_, i) => ({ day: 1, at: `${String(i).padStart(2, "0")}:00` })))).toThrow("21 times");
  setSlots(ctx, key, []);
  expect(getSlots(ctx)).toEqual({});
});

test("the own numbers suggest times only when enough posts stand behind them", async () => {
  const { ctx, id, key } = await setup();
  const thursday = Date.parse("2026-12-17T18:20:00Z"), monday = Date.parse("2026-12-14T09:30:00Z");
  for (const week of [0, 1]) { online(ctx, id, thursday - week * 7 * DAY, 30); online(ctx, id, monday - week * 7 * DAY, 4); }
  expect(slotsView(ctx).channels[0]).toMatchObject({ key, posts: 0, hints: [] });
  online(ctx, id, monday - 14 * DAY, 4);
  const [c] = slotsView(ctx).channels;
  expect(c).toMatchObject({ posts: 5, hints: [{ day: 4, at: "18:30", posts: 2 }] });
  expect(c!.hints[0]!.change).toBeGreaterThan(0.5);
  // What is set already is not suggested again.
  setSlots(ctx, key, every("19:00", 4));
  expect(slotsView(ctx).channels[0]!.hints).toEqual([]);
});

test("the weekly plan takes fixed times, a different day for each idea, and its own times without any", async () => {
  const { ctx, key, targets } = await setup();
  expect(snap(ctx, "2026-12-25T10:00", targets, [])).toBe("2026-12-25T10:00");
  setSlots(ctx, key, [...every("18:00", 5, 6), ...every("08:00", 5)]);
  const first = snap(ctx, "2026-12-25T10:00", targets, []);
  expect(first).toBe("2026-12-25T08:00");
  expect(snap(ctx, "2026-12-25T10:00", targets, [useOf(targets, Date.parse("2026-12-25T08:00:00Z"))])).toBe("2026-12-26T18:00");
});

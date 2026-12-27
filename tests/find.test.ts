import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveSettings } from "../src/server/context.ts";
import { run } from "../src/server/db.ts";
import { findPosts } from "../src/server/find.ts";
import { addMedia } from "../src/server/media.ts";
import { type PostFilter, postName, statesOf } from "../src/shared/find.ts";
import { fakeFetch, PNG, testApp } from "./helpers/app.ts";
import { site } from "./helpers/site.ts";

const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const at = (day: string, time = "10:00") => Date.parse(`2026-12-${day}T${time}:00Z`);

async function shop() {
  const ctx = testApp({ fetch: fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch });
  const account = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  interface Place { network?: string; account?: number | null; status: string; sent?: number; numbers?: Record<string, number>; gone?: boolean; text?: string }
  const post = (o: { text: string; title?: string; campaign?: string; status: string; planned?: number; changed?: number; media?: number[] }, ...places: Place[]) => {
    const id = run(ctx.db, "INSERT INTO posts (title, text, campaign, media, status, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", o.title ?? "", o.text, o.campaign ?? "", JSON.stringify(o.media ?? []), o.status, o.planned ?? null, o.changed ?? at("01"), o.changed ?? at("01")).id;
    for (const p of places) {
      const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, sent_at, text) VALUES (?, ?, ?, ?, ?, ?, ?)", id, p.network ?? "discord", p.account === undefined ? account : p.account, p.account === null ? 1 : 0, p.status, p.sent ?? null, p.text ?? null).id;
      if (p.numbers) run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, gone) VALUES (?, ?, ?, ?)", target, JSON.stringify(p.numbers), ctx.now(), p.gone ? 1 : 0);
    }
    return id;
  };
  const find = (filter: PostFilter = {}) => findPosts(ctx, filter).posts.map((p) => p.id);
  return { ctx, account, post, find };
}

test("filters: channel, date, state, kind, campaign and words, alone and together", async () => {
  const { ctx, account, post, find } = await shop();
  const png = (await addMedia(ctx, "a.png", PNG)).id;
  const mp4 = run(ctx.db, "INSERT INTO media (name, mime, size, sha256, file, created_at) VALUES ('v.mp4', 'video/mp4', 1, 'x', 'x', 1)").id;
  const soup = post({ text: "Hot Soup today", campaign: "Winter", status: "finished", media: [png] }, { status: "sent", sent: at("10") }, { network: "tiktok", account: null, status: "done", sent: at("12"), text: "Crème brûlée" });
  const cake = post({ text: "Cake", title: "Sunday cake", status: "finished", media: [mp4, png] }, { status: "sent", sent: at("14") });
  const plan = post({ text: "Plan", campaign: "Winter", status: "approved", planned: at("28") }, { status: "queued" });
  const draft = post({ text: "An idea", status: "draft", changed: at("05") });
  expect(find()).toEqual([plan, cake, soup, draft]);
  expect(find({ sort: "old" })).toEqual([draft, soup, cake, plan]);
  expect(find({ channel: `discord/${account}` })).toEqual([plan, cake, soup]);
  expect(find({ channel: "tiktok/" })).toEqual([soup]);
  // Both days belong to the time, and the chosen channel decides on which day it was.
  expect(find({ from: "2026-12-10", to: "2026-12-10" })).toEqual([soup]);
  expect(find({ channel: "tiktok/", from: "2026-12-10", to: "2026-12-11" })).toEqual([]);
  expect(find({ from: "2026-12-20" })).toEqual([plan]);
  expect(find({ to: "2026-12-05" })).toEqual([draft]);
  expect(find({ kind: "text" })).toEqual([plan, draft]);
  expect(find({ kind: "picture" })).toEqual([soup]);
  expect(find({ kind: "video" })).toEqual([cake]);
  expect(find({ campaign: "Winter" })).toEqual([plan, soup]);
  expect(find({ q: "  soup HOT " })).toEqual([soup]);
  expect(find({ q: "creme brulee" })).toEqual([soup]);
  expect(find({ q: "sunday" })).toEqual([cake]);
  expect(find({ q: "100%" })).toEqual([]);
  expect(find({ campaign: "Winter", state: "online", kind: "picture", q: "soup", from: "2026-12-01" })).toEqual([soup]);
  const all = findPosts(ctx, { campaign: "Winter", state: "planned", limit: 1 });
  expect(all).toMatchObject({ total: 1, campaigns: ["Winter"], states: { all: 2, planned: 1, online: 1, draft: 0 } });
  expect(all.channels).toEqual([{ key: `discord/${account}`, name: "Discord", label: "Shop" }, { key: "tiktok/", name: "TikTok", label: null }]);
  expect(findPosts(ctx, { limit: 2 })).toMatchObject({ total: 4, posts: [{ id: plan }, { id: cake }] });
});

test("a long text without a title is cut after a whole word", () => {
  const name = (text: string, title = "") => postName({ title, text });
  expect(name("Tomato soup is back on the menu. Come in before noon and get a slice of bread")).toBe("Tomato soup is back on the menu. Come in before noon and get a slice…");
  expect(name("Short\n  text")).toBe("Short text");
  expect(name("  ")).toBe("Untitled post");
  expect(name("x", "Title")).toBe("Title");
  // Writing without spaces, and nothing is cut in the middle of a picture sign.
  expect(name("🎉".repeat(80))).toBe(`${"🎉".repeat(70)}…`);
});

test("the day is a day on the business's clock", async () => {
  const { ctx, post, find } = await shop();
  saveSettings(ctx, { timezone: "Asia/Tokyo" });
  const id = post({ text: "Late", status: "finished" }, { status: "sent", sent: at("10", "20:00") });
  expect(find({ from: "2026-12-11", to: "2026-12-11" })).toEqual([id]);
  expect(find({ from: "2026-12-10", to: "2026-12-10" })).toEqual([]);
});

test("one post can stand in several places at once, and the chosen channel decides", async () => {
  const { ctx, account, post, find } = await shop();
  const mixed = post({ text: "Half", status: "approved", planned: at("10") }, { status: "sent", sent: at("10") }, { network: "tiktok", account: null, status: "assist" });
  const lost = post({ text: "Taken down there", status: "finished" }, { status: "sent", sent: at("11"), numbers: { likes: 9 }, gone: true });
  const removed = post({ text: "Deleted here", status: "finished" }, { status: "removed", sent: at("12"), numbers: { likes: 1 } });
  const failed = post({ text: "Stuck", status: "finished" }, { status: "failed" });
  expect(find({ state: "online" })).toEqual([mixed]);
  expect(find({ state: "needs" }).sort()).toEqual([mixed, failed].sort());
  expect(find({ state: "deleted" })).toEqual([removed, lost]);
  expect(find({ state: "needs", channel: `discord/${account}` })).toEqual([failed]);
  expect(findPosts(ctx, {}).states).toEqual({ all: 4, needs: 2, draft: 0, review: 0, planned: 0, online: 1, deleted: 2 });
  expect(statesOf("draft", [])).toEqual(["draft"]);
  expect(statesOf("review", [{ status: "sent", gone: false }])).toEqual(["review", "online"]);
});

test("order by responses and views, of the chosen channel when there is one", async () => {
  const { account, post, find } = await shop();
  const a = post({ text: "A", status: "finished" }, { status: "sent", sent: at("10"), numbers: { likes: 5, comments: 5, views: 10 } }, { network: "tiktok", account: null, status: "done", sent: at("10"), numbers: { likes: 100, views: 900 } });
  const b = post({ text: "B", status: "finished" }, { status: "sent", sent: at("11"), numbers: { likes: 20, views: 50 } });
  const none = post({ text: "C", status: "finished" }, { status: "sent", sent: at("12") });
  expect(find({ sort: "responses" })).toEqual([a, b, none]);
  expect(find({ sort: "responses", channel: `discord/${account}` })).toEqual([b, a, none]);
  expect(find({ sort: "views" })).toEqual([a, b, none]);
});

test("over the web: signed in only, and a filter that makes no sense is left out", async () => {
  const s = site({});
  expect((await s.call("GET", "/api/posts/find")).status).toBe(401);
  await s.login();
  const made = await s.call("POST", "/api/posts", { title: "", campaign: "", text: "Hello there", mediaIds: [], targets: [], scheduledLocal: null, submit: false });
  expect(made.status).toBe(200);
  const found = await s.call("GET", "/api/posts/find?state=odd&from=yesterday&sort=x&limit=-4&kind=&q=hello");
  expect(found.status).toBe(200);
  expect(found.json).toMatchObject({ total: 1, posts: [{ id: made.json.id, text: "Hello there" }], states: { all: 1, draft: 1 } });
  expect((await s.call("GET", "/api/posts/find?q=nothing")).json).toMatchObject({ total: 0, posts: [] });
});

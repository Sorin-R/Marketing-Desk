import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { run } from "../src/server/db.ts";
import { approvePost, createPost } from "../src/server/posts.ts";
import type { Job, JobId, Watch } from "../src/shared/watch.ts";
import { ago, wordsFor } from "../src/web/jobs.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const HOUR = 3_600_000;
const discord = (async (_: string | URL, init?: RequestInit) => Response.json((init?.method ?? "GET") === "GET" ? { name: "Shop", guild_id: "g" } : { id: "m1", channel_id: "c" })) as typeof fetch;

test("Home says what the app looks after, and only what is true", async () => {
  const s = site({}, discord);
  await s.login();
  const ask = async () => (await s.call("GET", "/api/watch")).json as Watch;
  const job = async (id: JobId) => (await ask()).jobs.find((j) => j.id === id)!;
  // Nothing is connected, so nothing is claimed.
  expect((await ask()).chat).toBeNull();
  expect((await ask()).jobs.map((j) => [j.id, j.busy, j.last, j.next, j.count, j.on])).toEqual(["publish", "plan", "inbox", "results", "competitors"].map((id) => [id, null, null, null, 0, false]));

  const account = await connectAccount(s.ctx, "discord", { webhook: "https://discord.com/api/webhooks/1/secret" });
  const plan = (text: string, scheduledLocal: string) => createPost(s.ctx, { title: "", campaign: "", text, mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal }, "user", true).id;
  const [late, soon] = [plan("Later", "2030-05-02T09:00"), plan("Soon", "2030-05-01T18:30")];
  expect(await job("publish"), "a post that nobody approved is not planned").toMatchObject({ next: null, count: 0, on: true });
  approvePost(s.ctx, late);
  approvePost(s.ctx, soon);
  expect(await job("publish")).toMatchObject({ busy: null, next: "2030-05-01T18:30", count: 2 });
  run(s.ctx.db, "UPDATE post_targets SET status = 'sending' WHERE post_id = ?", soon);
  expect(await job("publish")).toMatchObject({ busy: "Publishing a post", next: "2030-05-02T09:00", count: 1 });
  run(s.ctx.db, "UPDATE post_targets SET status = 'sent', sent_at = 5 WHERE post_id = ?", soon);
  expect(await job("publish")).toMatchObject({ busy: null, last: 5 });

  s.planner.setWeekly({ on: true, weekday: 1, at: "08:00" });
  expect((await job("plan")).next).toMatch(/T08:00$/);
  await s.call("POST", "/api/auth/logout");
  expect((await s.call("GET", "/api/watch")).status).toBe(401);
});

test("the app shows that the assistant is answering, also on other pages", async () => {
  let go = () => {};
  const wait = new Promise<void>((r) => (go = r));
  let asked = () => {};
  const arrived = new Promise<void>((r) => (asked = r));
  const server = await serve(likeOpenAi(async (_, res) => { asked(); await wait; await streamAnswer(res, { text: "Done." }); }));
  const s = site();
  await s.login();
  const added = await s.call("POST", "/api/llm/connections", { provider: "custom", label: "Pretend", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "medium", apiKey: "" });
  expect(added.status).toBe(200);
  const chat = (await s.call("POST", "/api/chats")).json.id as number;
  const agent = s.desk.first().agent, work = agent.send(chat, "Write a post about soup", () => undefined);
  await arrived;
  expect((await s.call("GET", "/api/watch")).json.chat).toMatchObject({ id: chat, title: expect.any(String) });
  go();
  await work;
  expect((await s.call("GET", "/api/watch")).json.chat).toBeNull();
});

test("one business never sees what another one is doing", async () => {
  const s = site({}, discord);
  await s.login();
  const a = s.desk.first();
  const { json } = await s.call("POST", "/api/businesses", { name: "Beta", timezone: "Asia/Tokyo" });
  const b = s.desk.get(json.id)!;
  const of = async (id: string) => (await s.call("GET", `/api/b/${id}/watch`)).json as Watch;
  const empty = await of(b.ctx.business);
  expect(empty.jobs.every((j) => !j.on && !j.count && !j.busy && j.last === null && j.next === null)).toBe(true);

  const account = await connectAccount(a.ctx, "discord", { webhook: "https://discord.com/api/webhooks/1/secret" });
  const post = createPost(a.ctx, { title: "", campaign: "", text: "Alpha only", mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: "2030-05-01T18:30" }, "user", true);
  approvePost(a.ctx, post.id);
  expect((await of(a.ctx.business)).jobs[0]).toMatchObject({ on: true, count: 1, next: "2030-05-01T18:30" });
  expect(await of(b.ctx.business)).toEqual(empty);
  run(a.ctx.db, "UPDATE post_targets SET status = 'sending' WHERE post_id = ?", post.id);
  expect((await of(a.ctx.business)).jobs[0]!.busy).toBe("Publishing a post");
  expect(await of(b.ctx.business)).toEqual(empty);
});

test("the words on the tiles fit the state", () => {
  const now = Date.UTC(2026, 11, 27, 12);
  const of = (id: JobId, more: Partial<Job> = {}, paused = false) => wordsFor({ id, busy: null, last: null, next: null, count: 0, on: false, ...more }, now, paused);
  expect([now, now - 119_000, now - 120_000, now - 59 * 60_000, now - HOUR, now - 23.9 * HOUR].map((at) => ago(at, now))).toEqual(["just now", "just now", "2 min ago", "59 min ago", "1 h ago", "23 h ago"]);
  expect(ago(now - 24 * HOUR, now)).toMatch(/26/);
  // A clock that is a little behind must not say "in the future".
  expect(ago(now + 5000, now)).toBe("just now");

  expect(of("publish")).toMatchObject({ state: "off", big: "No channel yet" });
  expect(of("publish", { on: true, last: now - HOUR })).toEqual({ state: "off", big: "Nothing planned", small: "Last post 1 h ago" });
  expect(of("publish", { on: true, next: "2026-12-28T10:30", count: 1 })).toMatchObject({ state: "on", small: "The next post" });
  expect(of("publish", { on: true, next: "2026-12-28T10:30", count: 2 }, true), "after Stop, no time is promised").toEqual({ state: "off", big: "Stopped", small: "2 posts wait" });
  expect(of("plan", { count: 1 })).toMatchObject({ state: "calls", big: "1 draft ready" });
  expect(of("plan")).toMatchObject({ state: "off", big: "Switched off" });
  expect(of("inbox", { on: true, last: now, count: 6 })).toEqual({ state: "calls", big: "6 waiting", small: "Looked just now" });
  expect(of("inbox", { on: true, last: now })).toMatchObject({ state: "on", big: "All answered" });
  expect(of("inbox")).toMatchObject({ state: "off" });
  expect(of("results", { on: true })).toMatchObject({ state: "off", big: "No numbers yet" });
  expect(of("competitors", { on: true, count: 3 })).toMatchObject({ state: "calls", big: "3 things to know" });
  expect(of("competitors", { on: true })).toMatchObject({ state: "on", big: "Nothing important" });
  // Work goes before everything else.
  for (const id of ["publish", "plan", "inbox", "results", "competitors"] as const) expect(of(id, { busy: "Doing it", count: 2 })).toEqual({ state: "busy", big: "Working", small: "Doing it" });
});

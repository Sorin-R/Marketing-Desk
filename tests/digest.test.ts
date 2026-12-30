import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { lastPeriod, periodBefore } from "../src/shared/digest.ts";
import { fakeFetch, later } from "./helpers/app.ts";
import { mailServer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";
import { FakeTelegram, TOKEN } from "./helpers/telegram.ts";

const DAY = 86_400_000;
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const at = (local: string) => Date.parse(`${local}:00Z`);

test("weeks go from Monday to Sunday, months follow the calendar", () => {
  expect(lastPeriod("week", "2026-12-23")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
  expect(lastPeriod("week", "2026-12-21")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
  expect(lastPeriod("week", "2026-12-20")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  expect(lastPeriod("month", "2027-01-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(periodBefore("month", "2027-03-01")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  expect(periodBefore("week", "2026-12-14")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
});

async function desk() {
  const tg = new FakeTelegram(), plain = fakeFetch(() => ({ name: "Shop", guild_id: "g" }));
  const s = site({}, (async (input: string | URL, init?: RequestInit) => (new URL(input).host === "api.telegram.org" ? tg.fetch(new URL(input), init) : plain.fetch(input, init))) as typeof fetch);
  await s.login();
  const r = s.desk.first(), { ctx, digests } = r;
  saveSettings(ctx, { timezone: "Europe/London" });
  const account = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  const online = (when: string, numbers: object, network = "discord", text = `Post of ${when}`, posts = 0) => {
    const t = at(when), post = posts || run(ctx.db, "INSERT INTO posts (title, text, media, status, scheduled_at, created_at, updated_at) VALUES (?, ?, '[]', 'finished', ?, ?, ?)", text, text, t, t, t).id;
    const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, sent_at) VALUES (?, ?, ?, ?, 'sent', ?, ?)", post, network, network === "discord" ? account : null, network === "discord" ? 0 : 1, `m${t}`, t).id;
    run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at, by_hand) VALUES (?, ?, ?, ?, 0)", target, JSON.stringify(numbers), t + 3 * DAY, t + 400 * DAY);
    return post;
  };
  return { ...s, r, ctx, clock: (ctx as unknown as { clock?: { now: number } }).clock ?? (ctx.hub as unknown as { clock: { now: number } }).clock, digests, tg, account, online };
}

test("the report counts exactly its days, compares with the days before, and leaves YouTube out of the sums", async () => {
  const { digests, online, ctx, account } = await desk();
  online("2026-12-13T23:30", { views: 100, likes: 10 });
  const first = online("2026-12-14T00:30", { views: 200, likes: 30 });
  online("2026-12-14T00:31", { views: 10, likes: 1 }, "mastodon", "", first);
  online("2026-12-20T23:30", { views: 90, likes: 4 });
  online("2026-12-19T10:00", { views: 9_000, likes: 900 }, "youtube");
  online("2026-12-21T00:10", { views: 5_000, likes: 500 });
  for (const [day, followers] of [["2026-12-13", 100], ["2026-12-16", 104], ["2026-12-21", 112], ["2026-12-23", 150]] as const) run(ctx.db, "INSERT INTO account_numbers (account_id, day, numbers, read_at) VALUES (?, ?, ?, ?)", account, day, JSON.stringify({ now: { followers }, recent: {} }), at(`${day}T12:00`));
  digests.now("week");
  const [r] = digests.view().list;
  expect(r).toMatchObject({ kind: "week", from: "2026-12-14", to: "2026-12-20", mail: null });
  expect(r!.data).toMatchObject({ posts: 3, postsBefore: 1, now: { posts: 3, views: 300, responses: 35 }, before: { posts: 1, views: 100, responses: 10 }, gained: 12 });
  expect(r!.data.channels[0]).toMatchObject({ posts: 2, views: 290, responses: 34, followers: 112, gained: 12 });
  expect(r!.data.best.map((b) => b.responses)).toEqual([30, 4]);
  expect(r!.data.next[0]).toEqual({ text: "Nothing is planned for the next 7 days.", to: "/plan" });
  // Making it again renews it and adds no second one.
  digests.now("week");
  expect(digests.view().list).toHaveLength(1);
  digests.remove(r!.id);
  expect(digests.view().list).toEqual([]);
});

test("it comes by itself on Monday morning, once, to the own phone and the own address only", async () => {
  const { digests, r, call, tg, clock, ctx, online } = await desk();
  const mail = await mailServer();
  later(mail.close);
  expect((await call("PUT", "/api/digests/settings", { every: "week", phone: true, email: "me@shop.example" })).json.error).toContain("Connect your email");
  await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(mail.port), from: "shop@shop.example", fromName: "Lunch <Corner>", address: "1 Main St" });
  expect((await call("PUT", "/api/digests/settings", { every: "week", phone: true, email: "me at shop" })).status).toBe(400);
  const { code } = (await call("POST", "/api/phone", { token: TOKEN })).json.code;
  tg.write(`/start ${code.replace("-", "")}`);
  await r.phone.hear(0);
  online("2026-12-15T10:00", { views: 50, likes: 5 }, "discord", "Soup <b>today</b>");
  // Switched on in the middle of the week: the report about the last week is there at once, so that the owner sees what it is.
  const on = await call("PUT", "/api/digests/settings", { every: "week", phone: true, email: "me@shop.example" });
  expect(on.json.nextLocal).toBe("2026-12-28T08:00");
  await digests.idle();
  expect(mail.letters.map((l) => l.to)).toEqual(["me@shop.example"]);
  expect(mail.letters[0]!.data).toContain("Your week: 14 December to 20 December");
  const html = mail.letters[0]!.data.split("text/html")[1]!;
  expect([html.includes("<b>today"), html.includes("&lt;b&gt;today")]).toEqual([false, true]);
  await r.phone.tick();
  const told = () => tg.messages.filter((m) => m.text.startsWith("Your week"));
  expect(told()).toHaveLength(1);
  expect(told()[0]!.text).toContain("1 post went online (0 the week before)");
  for (let i = 0; i < 3; i++) { clock.now += 6 * 3_600_000; await digests.tick(); await r.phone.tick(); }
  expect([digests.view().list.length, mail.letters.length, told().length]).toEqual([1, 1, 1]);
  clock.now = at("2026-12-28T07:59");
  await digests.tick();
  expect(digests.view().list).toHaveLength(1);
  clock.now = at("2026-12-28T08:00");
  await digests.tick();
  expect([digests.view().list[0]!.from, mail.letters.length]).toEqual(["2026-12-21", 2]);
  expect(() => digests.remove(digests.view().list[0]!.id)).toThrow("newest report");
  // Nobody pays for it.
  expect(one<{ n: number }>(ctx.hub.db, "SELECT COUNT(*) AS n FROM llm_usage")!.n).toBe(0);
});

test("a mail server that is away gets another chance, a letter that may have arrived does not", async () => {
  const { digests, clock, ctx } = await desk();
  const mail = await mailServer([], 0);
  await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(mail.port), from: "shop@shop.example", fromName: "Corner", address: "1 Main St" });
  digests.choose({ every: "month", phone: false, email: "me@shop.example" });
  await digests.idle();
  expect(digests.view().list[0]).toMatchObject({ kind: "month", from: "2026-11-01", to: "2026-11-30", mail: { state: "failed", note: expect.stringContaining("broke while sending") } });
  await mail.close();
  const { id } = digests.view().list[0]!;
  await digests.mail(id);
  expect(digests.view().list[0]!.mail!.state).toBe("wait");
  await digests.tick();
  expect(one<{ tries: number }>(ctx.db, "SELECT tries FROM digests")!.tries).toBe(1);
  const back = await mailServer([], Infinity, mail.port);
  later(back.close);
  clock.now += 31 * 60_000;
  await digests.tick();
  expect([digests.view().list[0]!.mail!.state, back.letters.length]).toEqual(["done", 1]);
  expect(all(ctx.db, "SELECT phone FROM digests")).toEqual([{ phone: 0 }]);
});

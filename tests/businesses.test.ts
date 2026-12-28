import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { accountCredentials, connectAccount, listAccounts } from "../src/server/accounts.ts";
import { addFile } from "../src/server/attachments.ts";
import { saveSkill } from "../src/server/skills.ts";
import { getBrain, saveBrain } from "../src/server/brain.ts";
import { DB_FILE, openBusiness, openHub, rows, SHARED_FILE } from "../src/server/businesses.ts";
import { createContact, exportContacts } from "../src/server/contacts.ts";
import { type Ctx, getSettings, saveSettings } from "../src/server/context.ts";
import { all, MIGRATIONS, ONE_BUSINESS, one, openDb, run, SHARED, versionOf } from "../src/server/db.ts";
import { Desk } from "../src/server/desk.ts";
import { loadEnv } from "../src/server/env.ts";
import { addMedia } from "../src/server/media.ts";
import { addOptOut, isOptedOut } from "../src/server/optouts.ts";
import { approvePost, createPost, getPost, listPosts } from "../src/server/posts.ts";
import { openVault } from "../src/server/vault.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, PNG } from "./helpers/app.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";
import { APP, fakeNetworks } from "./helpers/fake-signin.ts";
import { ANSWERS } from "./helpers/signin.ts";
import { site } from "./helpers/site.ts";
import { FakeTelegram, OWNER, TOKEN } from "./helpers/telegram.ts";
import { small } from "./helpers/tools.ts";

const HTTPS = { host: "desk.example.com", "x-forwarded-proto": "https" };
const PASSWORD = "long-enough-1";
const hook = (n: number) => `https://discord.com/api/webhooks/${n}/secret-hook-${n}`;
/** What Discord got, and for which channel. With a picture it is a form. */
const wordsOf = (url: URL, init?: RequestInit) => ({
  hook: /webhooks\/(\d+)/.exec(url.pathname)![1]!,
  text: (JSON.parse(String(init?.body instanceof FormData ? init.body.get("payload_json") : init?.body)) as { content: string }).content,
});
const letter = (ctx: Ctx, address: string, token: string) => {
  run(ctx.db, "INSERT INTO tools (id, created_at, updated_at) VALUES ('t', 1, 1)");
  run(ctx.db, "INSERT INTO tool_mail (tool_id, space, campaign, address, name, subject, text, token, status, created_at) VALUES ('t', 'live', 'c', ?, 'x', 's', 't', ?, 'sent', 1)", address, token);
};
const person = (email: string) => ({ name: "Zebra Person", greeting: "", email, phone: "", note: "", groups: [], agreed: true, how: "Fair", lastOrder: null });

/** The app with two businesses, a pretend Discord and a pretend Telegram. */
async function two() {
  const tg = new FakeTelegram();
  const posted: { hook: string; text: string }[] = [];
  const s = site({}, (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.host === "api.telegram.org") return tg.fetch(url, init);
    if ((init?.method ?? "GET") === "GET") return Response.json({ name: "Shop", guild_id: "g" });
    posted.push(wordsOf(url, init));
    return Response.json({ id: `m${posted.length}`, channel_id: "c" });
  }) as typeof fetch);
  await s.login();
  const a = s.desk.first();
  saveBrain(a.ctx, { ...EMPTY_BRAIN, name: "Alpha", summary: "Zebra shop" });
  s.clock.now += 1000;
  const { json } = await s.call("POST", "/api/businesses", { name: "Beta", timezone: "Asia/Tokyo" });
  const b = s.desk.get(json.id)!;
  const of = (ctx: Ctx) => (method: string, url: string, body?: unknown) => s.call(method, url.replace("/api/", `/api/b/${ctx.business}/`), body);
  const post = (ctx: Ctx, text: string, accountId: number, mediaIds: number[] = []) => {
    const p = createPost(ctx, { title: "", campaign: "", text, mediaIds, targets: [{ network: "discord", accountId }], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    return p.id;
  };
  return { ...s, desk: s.desk, tg, posted, a, b, asA: of(a.ctx), asB: of(b.ctx), post };
}

test("a new business is empty, and no address of it shows anything of another one", async () => {
  const { a, b, asA, asB, post, tg, desk, clock, hub, call } = await two();
  // The first business has something of everything, and each of it carries the same mark.
  const account = await connectAccount(a.ctx, "discord", { webhook: hook(1) });
  run(a.ctx.db, "UPDATE accounts SET label = 'Zebra channel'");
  const picture = await addMedia(a.ctx, "zebra.png", PNG, { alt: "Zebra picture" });
  const id = post(a.ctx, "Zebra soup today", account.id, [picture.id]);
  createContact(a.ctx, person("zebra@x.example"));
  addOptOut(a.ctx, "stop-zebra@x.example", "person");
  saveSettings(a.ctx, { paused: true, lateMinutes: 77, checkFacts: false, sites: ["zebra.example"], currency: "GBP" });
  saveSkill(a.ctx, null, { name: "Zebra skill", about: "Zebra", text: "Zebra" });
  addFile(a.ctx, "zebra.txt", Buffer.from("Zebra"));
  expect((await a.tools.install(small({ id: "zebra-tool" }), "Zebra note", {})).ok).toBe(true);
  const chat = (await asA("POST", "/api/chats")).json.id as number;
  run(a.ctx.db, "UPDATE chats SET title = 'Zebra chat' WHERE id = ?", chat);
  expect((await asA("POST", "/api/phone", { token: TOKEN })).status).toBe(200);
  tg.write(`/start ${(await asA("GET", "/api/phone")).json.code.code}`);
  await a.phone.hear(0);
  expect((await asA("GET", "/api/phone")).json.person).toBeTruthy();

  // Every address that can be read, with the numbers of the first business. The same question to the first business proves that the mark is there.
  const inner = (r: typeof a) => [...new Set(r.app!.routes.filter((x) => x.method === "GET" && x.path.startsWith("/api/")).map((x) => x.path))];
  await asA("GET", "/api/settings");
  await asB("GET", "/api/settings");
  const paths = inner(a).map((p) => p.replace(":tool", "zebra-tool").replace(":ticket", "x").replace("/chats/:id", `/chats/${chat}`).replace("/media/:id", `/media/${picture.id}`).replace("/posts/:id", `/posts/${id}`).replace(":id", "1"));
  expect(paths.length).toBeGreaterThan(25);
  const marked: string[] = [];
  for (const p of paths) {
    const [first, second] = [await asA("GET", p), await asB("GET", p)];
    if (/zebra/i.test(JSON.stringify(first.json))) marked.push(p);
    const answer = JSON.stringify(second.json ?? "");
    expect(answer, p).not.toMatch(/zebra|secret-hook|alpha/i);
    // Something of the other one either does not exist here, or it is an empty list.
    if (/\/(zebra-tool|\d+)(\/|$)/.test(p) && answer !== "[]") expect(second.status, p).toBe(404);
  }
  expect(marked).toEqual(expect.arrayContaining(["/api/accounts", "/api/posts", `/api/posts/${id}`, "/api/chats", "/api/brain", "/api/optouts", "/api/tools", "/api/contacts", "/api/skills"]));

  // What belongs to it from the start: its name, its time zone, and the usual settings.
  expect((await asB("GET", "/api/brain")).json).toEqual({ ...EMPTY_BRAIN, name: "Beta" });
  expect((await asB("GET", "/api/settings")).json).toMatchObject({ timezone: "Asia/Tokyo", paused: false, lateMinutes: 120, checkFacts: true });
  expect((await asB("GET", "/api/phone")).json).toMatchObject({ bot: null, person: null });
  expect((await asB("GET", "/api/activity")).json.map((x: { action: string }) => x.action)).toEqual(["business.added"]);
  for (const p of ["/api/accounts", "/api/posts", "/api/chats", "/api/optouts"]) expect((await asB("GET", p)).json, p).toEqual([]);

  // Nothing can be changed or used across the border either.
  expect((await asB("DELETE", `/api/posts/${id}`)).status).toBe(404);
  expect((await asB("POST", `/api/posts/${id}/withdraw`)).status).toBe(404);
  expect((await asB("DELETE", `/api/accounts/${account.id}`)).status).toBe(404);
  expect((await asB("POST", "/api/posts", { title: "", campaign: "", text: "Hi", mediaIds: [picture.id], targets: [], scheduledLocal: null })).status).toBeGreaterThanOrEqual(400);
  expect((await asB("POST", "/api/posts", { title: "", campaign: "", text: "Hi", mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: null })).status).toBeGreaterThanOrEqual(400);
  expect(listPosts(b.ctx)).toEqual([]);
  expect(getPost(a.ctx, id).status).toBe("approved");

  // The files on the disk: a folder of its own with nothing of the other one inside.
  expect(path.dirname(b.ctx.env.dataDir)).toBe(path.join(hub.env.dataDir, "businesses"));
  b.ctx.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  for (const f of fs.readdirSync(b.ctx.env.dataDir, { recursive: true, withFileTypes: true }).filter((x) => x.isFile())) expect(/zebra|secret-hook/i.test(fs.readFileSync(path.join(f.parentPath, f.name), "latin1")), f.name).toBe(false);
  // The shared database has no place for anything that belongs to one business.
  expect(all<{ name: string }>(hub.db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) => t.name)).toEqual(["ai_accounts", "audit", "businesses", "devices", "leftovers", "llm_connections", "llm_usage", "optouts", "sessions", "settings", "stop_links", "users"]);
  hub.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  expect(/zebra|secret-hook/i.test(fs.readFileSync(path.join(hub.env.dataDir, SHARED_FILE), "latin1"))).toBe(false);

  expect((await call("GET", "/api/state")).json.businesses).toEqual(desk.list());
  expect(desk.list().map((x) => x.name)).toEqual(["Alpha", "Beta"]);
  expect(clock.now).toBeGreaterThan(0);
}, 60_000);

test("no part of one business knows the shared database, apart from the few that need it", () => {
  // A business reaches another one only through the shared part. So every file that touches it is named here, and a new one makes this test fail.
  const root = path.resolve("src/server");
  const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => f.replaceAll("\\", "/"));
  const touching = files.filter((f) => /\bhub\.|\bdesk\./.test(fs.readFileSync(path.join(root, f), "utf8"))).sort();
  expect(touching).toEqual(["businesses.ts", "context.ts", "desk.ts", "downloader.ts", "http.ts", "llm/chatgpt-account.ts", "llm/service.ts", "llm/signin.ts", "main.ts", "move.ts", "parcel.ts", "place.ts", "tools/routes.ts", "updates.ts", "wifi.ts"]);
});

test("all businesses work at the same time, each with its own channels and its own stop button", async () => {
  const { a, b, asB, post, posted, desk } = await two();
  const one = await connectAccount(a.ctx, "discord", { webhook: hook(1) });
  const other = await connectAccount(b.ctx, "discord", { webhook: hook(2) });
  // Both count from 1, so a mix-up would show.
  expect(one.id).toBe(other.id);
  expect(accountCredentials(a.ctx, one.id)).toEqual({ webhook: hook(1) });
  expect(accountCredentials(b.ctx, other.id)).toEqual({ webhook: hook(2) });
  const tick = () => Promise.all(desk.each().map((r) => r.publisher.tick()));
  expect([post(a.ctx, "From Alpha", one.id), post(b.ctx, "From Beta", other.id)]).toEqual([1, 1]);
  await tick();
  expect(posted.toSorted((x, y) => x.hook.localeCompare(y.hook))).toEqual([{ hook: "1", text: "From Alpha" }, { hook: "2", text: "From Beta" }]);

  posted.length = 0;
  await asB("PUT", "/api/settings", { paused: true });
  expect([getSettings(a.ctx).paused, getSettings(b.ctx).paused]).toEqual([false, true]);
  post(a.ctx, "Alpha again", one.id);
  post(b.ctx, "Beta waits", other.id);
  await tick();
  expect(posted).toEqual([{ hook: "1", text: "Alpha again" }]);
});

test("AI models, their keys and their limit are for all, and the app knows what each business used", async () => {
  const { a, b, asA, asB, call, desk } = await two();
  const server = await serve(likeOpenAi(async (_, res) => streamAnswer(res, { text: "Hello" })));
  later(server.close);
  const made = await asA("POST", "/api/llm/connections", { provider: "custom", label: "Shared one", baseUrl: `${server.url}/v1`, apiKey: "sk-shared-key", model: "m", effort: "auto", priceIn: 1000, priceOut: 1000, monthlyLimit: 1 });
  expect((await asB("GET", "/api/llm/connections")).json.connections).toMatchObject([{ id: made.json.id, label: "Shared one", monthlyLimit: 1 }]);
  expect(getSettings(b.ctx).roles).toEqual({ default: made.json.id });
  const say = (r: typeof a) => r.llm.chat("chat", { system: "s", tools: [], turns: [{ role: "user", text: "Hi" }] });
  await say(a);
  const used = (await asB("GET", "/api/llm/connections")).json.used as { business: string; cost: number; tokens: number }[];
  expect(used).toHaveLength(1);
  expect(used[0]).toMatchObject({ business: a.ctx.business });
  await say(b);
  expect(b.llm.used().map((u) => u.business).sort()).toEqual([a.ctx.business, b.ctx.business].sort());
  // The limit counts both together.
  run(a.ctx.hub.db, "UPDATE llm_usage SET cost = 0.6");
  await expect(say(a)).rejects.toThrow(/limit/i);
  await expect(say(b)).rejects.toThrow(/limit/i);
  // What a deleted business has used still counts, but nobody asks for its name.
  expect((await call("POST", `/api/businesses/${b.ctx.business}/delete`, { password: PASSWORD })).status).toBe(200);
  expect(a.llm.used()).toEqual(expect.arrayContaining([expect.objectContaining({ business: a.ctx.business, cost: 0.6 }), expect.objectContaining({ business: null, cost: 0.6 })]));
  expect(desk.each()).toHaveLength(1);
});

test("adding and deleting: only with the login, and nothing else changes", async () => {
  const { a, b, asA, asB, call, desk, post, posted, hub, forget } = await two();
  expect((await call("POST", "/api/businesses", { name: " beta " })).status).toBe(409);
  expect((await call("POST", "/api/businesses", { name: " " })).status).toBe(400);
  const account = await connectAccount(b.ctx, "discord", { webhook: hook(2) });
  const kept = await connectAccount(a.ctx, "discord", { webhook: hook(1) });
  const id = post(a.ctx, "Stays", kept.id);
  createPost(b.ctx, { title: "", campaign: "", text: "Planned", mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: "2027-01-02T10:00" }, "user", true);
  approvePost(b.ctx, 1);
  expect((await call("GET", `/api/businesses/${b.ctx.business}`)).json).toMatchObject({ holds: { posts: 1, channels: 1, models: 0 }, waiting: 1 });
  const remove = (password: string, which = b.ctx.business) => call("POST", `/api/businesses/${which}/delete`, { password });
  expect((await remove("wrong-one-1")).status).toBe(403);
  expect(desk.each()).toHaveLength(2);
  run(b.ctx.db, "INSERT INTO tools (id, status, created_at, updated_at) VALUES ('away', 'moved', 1, 1)");
  expect((await remove(PASSWORD)).status).toBe(409);
  run(b.ctx.db, "DELETE FROM tools");
  const dir = b.ctx.env.dataDir;
  expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(true);
  expect((await remove(PASSWORD)).json).toMatchObject([{ name: "Alpha" }]);
  expect(fs.existsSync(dir)).toBe(false);
  expect(all(hub.db, "SELECT * FROM leftovers")).toEqual([]);
  // Its workers find a closed door, also when they still had a turn coming.
  for (const w of [b.publisher, b.followups, b.tools, b.inbox, b.planner]) await w.tick();
  expect((await asB("GET", "/api/posts")).status).toBe(404);
  expect((await asB("GET", "/api/settings")).json.error).toMatch(/no longer exists/);
  await a.publisher.tick();
  expect(getPost(a.ctx, id).status).toBe("finished");
  expect(posted).toEqual([{ hook: "1", text: "Stays" }]);
  expect((await remove(PASSWORD)).status).toBe(404);

  // The last one can go too. Then an empty one stands there, and the login and the key file are untouched.
  const root = hub.env.dataDir;
  expect((await remove(PASSWORD, a.ctx.business)).json).toMatchObject([{ name: "My business", waiting: 0, problems: 0 }]);
  expect(listAccounts(desk.first().ctx)).toEqual([]);
  expect((await asA("GET", "/api/posts")).status).toBe(404);
  expect(fs.readdirSync(path.join(root, "businesses"))).toHaveLength(1);
  expect(fs.existsSync(path.join(root, "secret.key"))).toBe(true);
  expect((await call("GET", "/api/state")).json.user).toBe("Owner");
  forget();
  for (const [m, p] of [["GET", "/api/businesses"], ["POST", "/api/businesses"], ["GET", `/api/businesses/${desk.first().ctx.business}`], ["POST", `/api/businesses/${desk.first().ctx.business}/delete`], ["GET", `/api/b/${desk.first().ctx.business}/posts`], ["GET", "/api/b/unknown/posts"]] as const) expect((await call(m, p, m === "POST" ? { name: "x", password: PASSWORD } : undefined)).status, p).toBe(401);
  expect((await call("GET", "/api/state")).json).not.toHaveProperty("businesses");
}, 30_000);

test("a folder that Windows does not let go of yet is deleted a little later", async () => {
  const { b, call, desk, hub } = await two();
  await addMedia(b.ctx, "p.png", PNG, { alt: "" });
  const dir = b.ctx.env.dataDir;
  const left = () => all(hub.db, "SELECT folder FROM leftovers").length;
  // Somebody is just looking at the picture.
  const file = fs.readdirSync(path.join(dir, "media")).map((f) => path.join(dir, "media", f))[0]!;
  const refuse = vi.spyOn(fs, "rmSync").mockImplementation(() => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); });
  desk.patience = 20;
  expect((await call("POST", `/api/businesses/${b.ctx.business}/delete`, { password: PASSWORD })).status).toBe(200);
  expect([fs.existsSync(file), left()]).toEqual([true, 1]);
  refuse.mockRestore();
  await vi.waitFor(() => expect([fs.existsSync(dir), left()]).toEqual([false, 0]));
});

test("a sign-in at a network comes back to the business that began it", async () => {
  const net = fakeNetworks();
  const { call, login, app, desk, clock } = site({}, net.fetch);
  net.now = () => clock.now;
  await login();
  const a = desk.first();
  const b = desk.get((await call("POST", "/api/businesses", { name: "Beta" })).json.id)!;
  const begin = async (r: typeof a) => (await call("POST", `/api/b/${r.ctx.business}/signin`, { network: "youtube", fields: APP })).json as { ticket: string; address: string };
  const [first, second] = [await begin(a), await begin(b)];
  const back = new URL(net.allow(second.address));
  expect((await app.request(`http://127.0.0.1:4600${back.pathname}${back.search}`, { headers: { host: "127.0.0.1:4600" } })).status).toBe(200);
  expect((await call("GET", `/api/b/${a.ctx.business}/signin/${first.ticket}`)).json.stage).toBe("waiting");
  expect((await call("GET", `/api/b/${a.ctx.business}/signin/${second.ticket}`)).status).toBeGreaterThanOrEqual(400);
  expect((await call("POST", `/api/b/${b.ctx.business}/signin/${second.ticket}/answers`, { fields: ANSWERS.youtube })).json.stage).toBe("done");
  expect([listAccounts(a.ctx).length, listAccounts(b.ctx).length]).toEqual([0, 1]);
});

test("no more email counts for the business that wrote the letter", async () => {
  const { a, b, app } = await two();
  letter(a.ctx, "ana@x.example", "token-of-alpha-1");
  letter(b.ctx, "ana@x.example", "token-of-beta-22");
  const press = (token: string) => app.request(`http://localhost:4600/unsubscribe/${token}`, { method: "POST", headers: { host: "localhost:4600", "content-type": "application/x-www-form-urlencoded" }, body: "" });
  expect((await press("token-of-beta-22")).status).toBe(200);
  expect([isOptedOut(a.ctx, "ana@x.example"), isOptedOut(b.ctx, "ana@x.example")]).toEqual([false, true]);
  expect((await press("token-of-nobody-3")).status).toBe(200);
  expect((await press("token-of-alpha-1")).status).toBe(200);
  expect(isOptedOut(a.ctx, "ana@x.example")).toBe(true);
});

test("each business has its own bot, and its messages lead to the right place", async () => {
  const { a, b, asA, asB, tg, clock } = await two();
  expect((await asA("POST", "/api/phone", { token: TOKEN })).status).toBe(200);
  const again = await asB("POST", "/api/phone", { token: TOKEN });
  expect(again.status).toBe(409);
  expect(again.json.error).toMatch(/Alpha/);
  tg.write(`/start ${(await asA("GET", "/api/phone")).json.code.code}`);
  await a.phone.hear(0);
  tg.messages.length = 0;
  for (const r of [a, b]) {
    const { id } = await connectAccount(r.ctx, "discord", { webhook: hook(r === a ? 1 : 2) });
    createPost(r.ctx, { title: "", campaign: "", text: `Draft of ${r === a ? "Alpha" : "Beta"}`, mediaIds: [], targets: [{ network: "discord", accountId: id }], scheduledLocal: "2026-12-28T16:00" }, "agent", true);
  }
  clock.now += 6 * 60_000;
  for (const r of [a, b]) await r.phone.tick();
  expect(tg.messages.length).toBeGreaterThan(0);
  expect(tg.messages.every((m) => m.chat === OWNER.id)).toBe(true);
  expect(JSON.stringify(tg.messages)).toContain("Draft of Alpha");
  expect(JSON.stringify(tg.messages)).not.toContain("Beta");
});

/** A folder as the app wrote it before it knew several businesses. */
function before(dir: string, fill: (db: ReturnType<typeof openDb>) => void = () => undefined) {
  const db = openDb(path.join(dir, DB_FILE), MIGRATIONS.slice(0, ONE_BUSINESS));
  run(db, "INSERT INTO users (name, password, created_at) VALUES ('Owner', 'scrypt.x', 1)");
  run(db, "INSERT INTO llm_connections (provider, label, base_url, api_key, model, created_at) VALUES ('openai', 'Large one', 'https://api.openai.com/v1', ?, 'm', 1)", openVault(loadEnv({ DATA_DIR: dir })).encrypt("key-of-the-owner"));
  run(db, "INSERT INTO llm_usage (connection_id, model, purpose, tokens_in, tokens_out, cost, at) VALUES (1, 'm', 'chat', 10, 20, 0.5, ?)", Date.parse("2026-12-20T10:00:00Z"));
  run(db, "INSERT INTO settings VALUES ('app', ?), ('brain', ?), ('place', ?)", JSON.stringify({ timezone: "Europe/London", paused: false, lateMinutes: 90, roles: { default: 1 }, pictures: { connectionId: 1, model: "p", quality: "good" } }), JSON.stringify({ ...EMPTY_BRAIN, name: "Harbour Books", summary: "Books" }), JSON.stringify({ at: "here" }));
  run(db, "INSERT INTO posts (title, campaign, text, status, created_at, updated_at) VALUES ('', '', 'Old post', 'draft', 1, 1)");
  fs.mkdirSync(path.join(dir, "media"));
  fs.writeFileSync(path.join(dir, "media", "keep.jpg"), "picture");
  fill(db);
  db.close();
}
const place = () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? "/tmp"), "marketing-desk-test-"));
  // On Windows, a virus scanner may hold a new file for a moment.
  later(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  return { dir, env: loadEnv({ DATA_DIR: dir }) };
};
const NOW = { now: () => Date.parse("2026-12-26T10:00:00Z") };

test("the data from before becomes the first business, and nothing is lost", () => {
  const { dir, env } = place();
  before(dir);
  const hub = openHub(env, NOW);
  const desk = new Desk(hub);
  later(() => desk.close());
  const { ctx } = desk.first();
  expect(desk.list()).toMatchObject([{ name: "Harbour Books" }]);
  expect(ctx.env.dataDir).toBe(path.join(dir));
  expect(listPosts(ctx).map((p) => p.text)).toEqual(["Old post"]);
  expect(getBrain(ctx)).toMatchObject({ name: "Harbour Books", summary: "Books" });
  expect(getSettings(ctx)).toMatchObject({ timezone: "Europe/London", lateMinutes: 90, roles: { default: 1 }, pictures: { model: "p" } });
  expect(fs.readFileSync(path.join(dir, "media", "keep.jpg"), "utf8")).toBe("picture");
  expect(one(hub.db, "SELECT name, password FROM users")).toEqual({ name: "Owner", password: "scrypt.x" });
  expect(desk.first().llm.list()).toMatchObject([{ label: "Large one", keyHint: expect.stringContaining("wner") }]);
  expect(desk.first().llm.used()).toEqual([{ business: ctx.business, cost: 0.5, tokens: 30 }]);
  // The login and the keys are now in one place only.
  const tables = all<{ name: string }>(ctx.db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name);
  for (const t of ["users", "sessions", "devices", "llm_connections", "llm_usage"]) expect(tables, t).not.toContain(t);
  expect(JSON.stringify(all(ctx.db, "SELECT * FROM settings"))).not.toMatch(/roles|pictures|"at"/);
  expect(versionOf(path.join(dir, DB_FILE))).toBe(MIGRATIONS.length);
});

test("if the computer stops in the middle of the change, the next start finishes it", () => {
  // Before the new file had its name: nothing has changed yet, and the half file is thrown away.
  const one = place();
  before(one.dir);
  const half = openDb(path.join(one.dir, `${SHARED_FILE}.new`), SHARED);
  run(half, "INSERT INTO businesses VALUES ('halfhalf22', 'Half', '', 1)");
  half.close();
  const hub = openHub(one.env, NOW);
  expect(rows(hub).map((b) => b.name)).toEqual(["Harbour Books"]);
  expect(fs.readdirSync(one.dir).filter((f) => f.includes(".new"))).toEqual([]);
  // After it had its name, but before the old file was opened for the first time.
  expect(versionOf(path.join(one.dir, DB_FILE))).toBe(ONE_BUSINESS);
  hub.db.close();
  const next = openHub(one.env, NOW);
  later(() => next.db.close());
  const [row] = rows(next);
  const ctx = openBusiness(next, row!);
  later(() => ctx.db.close());
  expect(listPosts(ctx)).toHaveLength(1);
  expect(all(next.db, "SELECT name FROM users")).toEqual([{ name: "Owner" }]);
});

test("a missing shared file is not replaced by an empty one", () => {
  const { dir, env } = place();
  before(dir);
  const desk = new Desk(openHub(env, NOW));
  desk.close();
  fs.renameSync(path.join(dir, SHARED_FILE), path.join(dir, "elsewhere.db"));
  expect(() => openHub(env, NOW)).toThrow(/shared\.db is missing.*Put it back/s);
  fs.renameSync(path.join(dir, "elsewhere.db"), path.join(dir, SHARED_FILE));
  const again = new Desk(openHub(env, NOW));
  later(() => again.close());
  expect(again.list()).toMatchObject([{ name: "Harbour Books" }]);
});

test("all businesses move to the server together, work there, and come back", async () => {
  const posted: string[] = [];
  const discord = (who: string) => (input: string | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return Response.json({ name: "Shop", guild_id: "g" });
    const { hook, text } = wordsOf(new URL(input), init);
    posted.push(`${who} ${hook} ${text}`);
    return Response.json({ id: `m${posted.length}`, channel_id: "c" });
  };
  const vps = site({ APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" }, (async (i: string | URL, init?: RequestInit) => discord("server")(i, init)) as typeof fetch);
  const home = site({}, (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host !== "desk.example.com") return discord("computer")(url, init);
    return vps.app.request(url, { ...init, signal: null, headers: { ...(init?.headers as Record<string, string>), host: url.host, "x-forwarded-proto": "https" } });
  }) as typeof fetch);
  await home.login();
  await vps.call("POST", "/api/auth/setup", { name: "Boss", password: "another-pass-2", timezone: "UTC", code: vps.auth.setupCode }, HTTPS);
  const { json } = await vps.call("POST", "/api/devices/code", undefined, HTTPS);
  expect((await home.call("POST", "/api/link", { url: "desk.example.com", code: json.code })).status).toBe(200);
  const names = ["Alpha", "Beta", "Gamma"];
  saveBrain(home.ctx, { ...EMPTY_BRAIN, name: "Alpha" });
  for (const name of names.slice(1)) await home.call("POST", "/api/businesses", { name, timezone: "Europe/Bucharest" });
  const ids = home.desk.list().map((b) => b.id);
  for (const [i, r] of home.desk.each().entries()) {
    const account = await connectAccount(r.ctx, "discord", { webhook: hook(i + 1) });
    const picture = await addMedia(r.ctx, "p.png", PNG, { alt: `Of ${names[i]}` });
    createPost(r.ctx, { title: "", campaign: "", text: `From ${names[i]}`, mediaIds: [picture.id], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: "2026-12-27T16:00" }, "user", true);
    approvePost(r.ctx, 1);
    createContact(r.ctx, person(`one-of-${names[i]!.toLowerCase()}@x.example`));
  }
  const move = async (kind: "out" | "back") => {
    expect((await home.call("POST", `/api/move/${kind}`, { password: PASSWORD })).status).toBe(200);
    await home.moves.done();
    return (await home.call("GET", "/api/move")).json;
  };
  expect((await home.call("GET", "/api/move")).json.holds).toMatchObject({ businesses: 3, posts: 3, channels: 3, contacts: 3, pictures: 3 });
  expect(await move("out")).toMatchObject({ place: "there", problem: null });
  expect(vps.desk.list().map((b) => [b.id, b.name])).toEqual(ids.map((id, i) => [id, names[i]]));

  // Each post goes out once, from the server, into its own channel.
  home.clock.now = vps.clock.now = Date.parse("2026-12-27T14:00:05Z");
  for (const s of [home, vps]) for (const r of s.desk.each()) await r.publisher.tick();
  expect(posted.sort()).toEqual(["server 1 From Alpha", "server 2 From Beta", "server 3 From Gamma"]);
  for (const [i, r] of vps.desk.each().entries()) {
    expect(accountCredentials(r.ctx, 1)).toEqual({ webhook: hook(i + 1) });
    expect(exportContacts(r.ctx).match(/one-of-\w+/g)).toEqual([`one-of-${names[i]!.toLowerCase()}`]);
    expect((await vps.call("GET", `/api/b/${r.ctx.business}/media/1`, undefined, HTTPS)).status).toBe(200);
  }

  // On the server one business is deleted and one is added. The computer takes over exactly that.
  expect((await vps.call("POST", `/api/businesses/${ids[1]}/delete`, { password: "another-pass-2" }, HTTPS)).status).toBe(200);
  const { json: added } = await vps.call("POST", "/api/businesses", { name: "Delta" }, HTTPS);
  expect(await move("back")).toMatchObject({ place: "here", problem: null });
  expect(home.desk.list().map((b) => [b.id, b.name])).toEqual([[ids[0], "Alpha"], [ids[2], "Gamma"], [added.id, "Delta"]]);
  expect(home.desk.each().map((r) => listPosts(r.ctx).map((p) => [p.text, p.status]))).toEqual([[["From Alpha", "finished"]], [["From Gamma", "finished"]], []]);
  expect(accountCredentials(home.desk.get(ids[2]!)!.ctx, 1)).toEqual({ webhook: hook(3) });
  expect(fs.readdirSync(path.join(home.hub.env.dataDir, "businesses"))).toHaveLength(3);
  expect(fs.existsSync(path.join(home.hub.env.dataDir, DB_FILE))).toBe(false);
  expect(vps.desk.list()).toMatchObject([{ name: "My business", waiting: 0 }]);
  expect(fs.readdirSync(path.join(vps.hub.env.dataDir, "businesses"))).toHaveLength(1);
}, 60_000);

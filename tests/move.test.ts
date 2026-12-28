import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { accountCredentials, connectAccount, getAccount } from "../src/server/accounts.ts";
import { addFile } from "../src/server/attachments.ts";
import { listSkills, saveSkill } from "../src/server/skills.ts";
import { createContact } from "../src/server/contacts.ts";
import type { ContactInput } from "../src/shared/contacts.ts";
import { getSettings, saveSettings } from "../src/server/context.ts";
import { all, MIGRATIONS, one, run } from "../src/server/db.ts";
import { addMedia } from "../src/server/media.ts";
import { PART } from "../src/server/move.ts";
import { addOptOut, isOptedOut } from "../src/server/optouts.ts";
import { contents } from "../src/server/parcel.ts";
import { readPlace } from "../src/server/place.ts";
import { approvePost, createPost, getPost } from "../src/server/posts.ts";
import { describeAccess } from "../src/shared/tools.ts";
import { PNG } from "./helpers/app.ts";
import { site } from "./helpers/site.ts";
import { small } from "./helpers/tools.ts";

const HTTPS = { host: "desk.example.com", "x-forwarded-proto": "https" };
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const PASSWORD = { password: "long-enough-1" };
const person = (more: Partial<ContactInput> = {}): ContactInput => ({ name: "Ana Pop", greeting: "", email: "", phone: "", note: "", groups: [], agreed: false, how: "", lastOrder: null, ...more });
type Cut = { at: RegExp; how: "before" | "after" | "busy"; times: number };

/** A computer and a server with a pretend Discord behind both. A cut breaks the line at a certain request. */
async function pair() {
  const line = { cuts: [] as Cut[], calls: [] as string[], posts: [] as string[] };
  const discord = (who: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return Response.json({ name: "Shop", guild_id: "g" });
    line.posts.push(who);
    return Response.json({ id: `m${line.posts.length}`, channel_id: "c" });
  };
  const vps = site({ APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" }, (async (_: unknown, init?: RequestInit) => discord("server", init)) as typeof fetch);
  const home = site({}, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host !== "desk.example.com") return discord("computer", init);
    const name = `${init?.method} ${url.pathname}`;
    line.calls.push(name);
    const cut = line.cuts.find((c) => c.times > 0 && c.at.test(name));
    if (cut) cut.times--;
    if (cut?.how === "before") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    if (cut?.how === "busy") return new Response("<h1>502</h1>", { status: 502 });
    const answer = await vps.app.request(url, { ...init, signal: null, headers: { ...(init?.headers as Record<string, string>), host: url.host, "x-forwarded-proto": "https" } });
    if (cut) throw Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } });
    return answer;
  }) as typeof fetch);
  await home.login();
  const setup = await vps.call("POST", "/api/auth/setup", { name: "Boss", password: "another-pass-2", timezone: "Europe/Bucharest", code: vps.auth.setupCode }, HTTPS);
  expect(setup.status).toBe(200);
  const there = (method: string, url: string, body?: unknown) => vps.call(method, url, body, HTTPS);
  const connect = async () => {
    const { json } = await there("POST", "/api/devices/code");
    expect((await home.call("POST", "/api/link", { url: "desk.example.com", code: json.code })).status).toBe(200);
  };
  await connect();
  const move = async (kind: "out" | "back") => {
    const started = await home.call("POST", `/api/move/${kind}`, PASSWORD);
    expect(started.status).toBe(200);
    await home.moves.done();
    return (await home.call("GET", "/api/move")).json as { place: string; problem: string | null };
  };
  const both = (now: number) => {
    home.ctx.clock.now = now;
    vps.ctx.clock.now = now;
  };
  /** Every job of both sides has one turn. */
  const turn = async () => {
    for (const s of [home, vps]) for (const w of [s.publisher, s.followups, s.tools, s.inbox, s.planner]) await w.tick();
  };
  return { home, vps, there, connect, move, both, turn, line };
}

/** A computer with one of everything. */
async function filled() {
  const p = await pair();
  const { ctx } = p.home;
  const account = await connectAccount(ctx, "discord", { webhook: HOOK });
  const picture = await addMedia(ctx, "soup.png", PNG, { alt: "Soup" });
  const post = createPost(ctx, { title: "", campaign: "", text: "Hello", mediaIds: [picture.id], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: "2026-12-27T16:00" }, "user", true);
  approvePost(ctx, post.id);
  createContact(ctx, person({ email: "ana@x.example", agreed: true, how: "Fair" }));
  run(ctx.hub.db, "INSERT INTO llm_connections (provider, label, base_url, api_key, model, created_at) VALUES ('ollama', 'Small one', 'http://localhost:11434/v1', ?, 'm', 1), ('openai', 'Large one', 'https://api.openai.com/v1', ?, 'n', 1)", ctx.vault.encrypt("key-1"), ctx.vault.encrypt("key-2"));
  run(ctx.hub.db, "INSERT INTO ai_accounts (id, who, subject, client, keys, created_at) VALUES (7, 'owner@shop.example', 'user-1', 'oaiapp_1', ?, 1)", ctx.vault.encrypt("keys-of-the-plan"));
  run(ctx.hub.db, "UPDATE llm_connections SET provider = 'chatgpt', account_id = 7 WHERE label = 'Large one'");
  addOptOut(ctx, "stop@x.example", "person");
  saveSkill(ctx, null, { name: "Weekly offer", about: "", text: "Short." });
  addFile(ctx, "menu.pdf", Buffer.from("%PDF-1.7 soup"));
  run(ctx.db, "INSERT INTO phone (id, token, bot, chat, name, since, next_update, tell) VALUES (1, ?, 'desk_bot', 5, 'Ana', 1, 42, '{}')", ctx.vault.encrypt("key-of-the-bot"));
  run(ctx.db, "INSERT INTO editors (id, key, person, chosen) VALUES ('qboboo', ?, 'a-name-that-says-nothing', 1)", ctx.vault.encrypt("key-of-the-editor"));
  return { ...p, account, picture, post };
}
const SUNDAY = Date.parse("2026-12-27T14:00:05Z");

test("everything moves to the server, works there once, and comes back with what happened in between", async () => {
  const { home, vps, there, move, both, turn, line, account, picture, post } = await filled();
  addOptOut(vps.ctx, "early@x.example", "person");
  expect((await home.call("POST", "/api/move/out", { password: "wrong-one-1" })).status).toBe(403);
  expect(await move("out")).toMatchObject({ place: "there", problem: null });
  expect(readPlace(vps.hub)).toMatchObject({ at: "here" });

  // The keys were locked anew for the server, and the approval still holds.
  expect(accountCredentials(vps.ctx, account.id)).toEqual({ webhook: HOOK });
  expect(vps.ctx.vault.decrypt(one<{ api_key: string }>(vps.ctx.hub.db, "SELECT api_key FROM llm_connections WHERE label = 'Large one'")!.api_key)).toBe("key-2");
  const plan = one<{ keys: string; who: string }>(vps.ctx.hub.db, "SELECT keys, who FROM ai_accounts a JOIN llm_connections c ON c.account_id = a.id WHERE c.label = 'Large one'")!;
  expect([plan.who, vps.ctx.vault.decrypt(plan.keys)]).toEqual(["owner@shop.example", "keys-of-the-plan"]);
  expect(vps.ctx.vault.decrypt(one<{ token: string }>(vps.ctx.db, "SELECT token FROM phone WHERE chat = 5 AND next_update = 42")!.token)).toBe("key-of-the-bot");
  expect(vps.ctx.vault.decrypt(one<{ key: string }>(vps.ctx.db, "SELECT key FROM editors WHERE person = 'a-name-that-says-nothing'")!.key)).toBe("key-of-the-editor");
  expect(listSkills(vps.ctx)).toMatchObject([{ name: "Weekly offer", text: "Short." }]);
  expect(Buffer.from(one<{ data: Uint8Array }>(vps.ctx.db, "SELECT data FROM chat_files WHERE name = 'menu.pdf'")!.data).toString()).toBe("%PDF-1.7 soup");
  // Telegram answers only one listener at a time, so the resting copy is silent.
  expect(await home.phone.hear(0)).toBe(false);
  expect(contents(vps.hub, vps.desk.all())).toEqual(contents(home.hub, home.desk.all()));
  expect((await vps.app.request(`https://desk.example.com/api/media/${picture.id}/file`, { headers: { host: "desk.example.com" } })).status).toBe(401);
  expect(fs.readdirSync(path.join(vps.ctx.env.dataDir, "media"))).toHaveLength(1);
  expect(isOptedOut(vps.ctx, "stop@x.example") && isOptedOut(vps.ctx, "early@x.example")).toBe(true);

  // The server keeps its own login. The computer shows only where the work is done now.
  expect((await there("GET", "/api/state")).json).toMatchObject({ user: "Boss", place: "here" });
  expect((await home.call("GET", "/api/state")).json).toMatchObject({ user: "Owner", place: "there" });
  expect((await home.call("GET", "/api/posts")).status).toBe(409);
  expect((await home.call("DELETE", "/api/link")).status).toBe(409);
  expect((await home.call("POST", "/api/move/out", PASSWORD)).status).toBe(409);
  await vps.moves.stop();
  const look = (await home.call("GET", "/api/move?ask=1")).json;
  expect(look.server).toMatchObject({ waiting: 1, next: Date.parse("2026-12-27T14:00:00Z"), holds: { posts: 1, channels: 1, contacts: 1, pictures: 1 } });
  expect(look.server.attention).toEqual([expect.stringMatching(/Small one runs on your computer/)]);

  both(SUNDAY);
  await turn();
  expect(line.posts).toEqual(["server"]);
  expect(getPost(vps.ctx, post.id).status).toBe("finished");
  await addMedia(vps.ctx, "later.png", PNG);
  createContact(vps.ctx, person({ name: "New there" }));
  run(vps.ctx.db, "UPDATE accounts SET status = 'error', last_error = 'Not from this server'");

  expect(await move("back")).toMatchObject({ place: "here", problem: null });
  await home.moves.stop();
  expect(getAccount(home.ctx, account.id)).toMatchObject({ status: "ok", lastError: null });
  expect(getPost(home.ctx, post.id).status).toBe("finished");
  expect(contents(home.hub, home.desk.all())).toMatchObject({ contacts: 2, pictures: 2 });
  expect(accountCredentials(home.ctx, account.id)).toEqual({ webhook: HOOK });
  expect(fs.readdirSync(path.join(home.ctx.env.dataDir, "media"))).toHaveLength(2);
  expect((await home.call("GET", "/api/state")).json).toMatchObject({ user: "Owner", place: "here" });
  await turn();
  expect(line.posts).toEqual(["server"]);

  // Nothing of it stays on the rented machine, apart from the people who asked for no more email.
  expect(contents(vps.hub, vps.desk.all())).toEqual({ posts: 0, channels: 0, contacts: 0, models: 0, tools: 0, chats: 0, pictures: 0, business: false, businesses: 1 });
  expect(fs.readdirSync(vps.ctx.env.dataDir).filter((f) => !f.startsWith("app.db"))).toEqual([]);
  for (const s of [home, vps]) expect(fs.readdirSync(s.hub.env.dataDir).filter((f) => /outgoing|arriving|incoming\/./.test(f))).toEqual([]);
  for (const f of [path.join(vps.ctx.env.dataDir, "app.db"), path.join(vps.hub.env.dataDir, "shared.db")]) expect(fs.readFileSync(f).includes("ana@x.example"), f).toBe(false);
  expect(fs.readdirSync(path.join(vps.hub.env.dataDir, "businesses"))).toHaveLength(1);
  expect(getSettings(vps.ctx).timezone).toBe("Europe/Bucharest");
  // And a second time.
  expect(await move("out")).toMatchObject({ place: "there", problem: null });
});

test("no key of the computer reaches the file that travels, and nothing in it stays readable for others", async () => {
  const { home, vps, line, move } = await filled();
  line.cuts.push({ at: /commit/, how: "before", times: 1 });
  expect(await move("out")).toMatchObject({ place: "here", problem: expect.stringMatching(/does not answer/) });
  const dir = path.join(vps.hub.env.dataDir, "incoming");
  const arrived = path.join(dir, fs.readdirSync(dir)[0]!);
  const data = fs.readdirSync(arrived).filter((f) => f.endsWith(".db"));
  expect(data.sort()).toEqual([`${home.ctx.business}.db`, "shared.db"].sort());
  for (const f of data) {
    const file = fs.readFileSync(path.join(arrived, f));
    for (const secret of ["secret-hook", "key-2", "keys-of-the-plan", "Owner", "scrypt.", home.ctx.hub.db.prepare("SELECT api_key FROM llm_connections WHERE label = 'Large one'").get()!.api_key as string]) expect(file.includes(secret), secret).toBe(false);
  }
  // Every sealed value of every table is known to the parcel. A new one that is forgotten there would be unreadable after a move.
  expect(await move("out")).toMatchObject({ place: "there" });
  const { vault } = vps.hub;
  for (const db of [vps.hub.db, vps.ctx.db]) for (const { name } of all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table'")) {
    for (const row of all<Record<string, unknown>>(db, `SELECT * FROM "${name}"`)) for (const v of Object.values(row)) if (typeof v === "string" && /^v1\.[\w-]{16}\.[\w-]{22}\./.test(v)) expect(() => vault.decrypt(v), name).not.toThrow();
  }
});

test("a line that breaks at the last step never leaves both sides working", async () => {
  // The server took over, but its answer was lost, and at first the question about it as well.
  const lost = await filled();
  lost.line.cuts.push({ at: /move\/[^/]+\/commit/, how: "after", times: 1 }, { at: /settle/, how: "before", times: 1 });
  expect(await lost.move("out")).toMatchObject({ place: "unsure" });
  lost.both(SUNDAY);
  await lost.turn();
  expect(lost.line.posts).toEqual(["server"]);
  expect((await lost.home.call("GET", "/api/posts")).status).toBe(409);
  await lost.home.moves.tick();
  expect(readPlace(lost.home.hub).at).toBe("there");

  // The server never got the last word. After saying so, it does not take over any more, however late the word arrives.
  const never = await filled();
  never.line.cuts.push({ at: /move\/[^/]+\/commit/, how: "busy", times: 1 });
  expect(await never.move("out")).toMatchObject({ place: "here", problem: expect.stringMatching(/before your server took over/) });
  const id = never.line.calls.find((c) => c.endsWith("/commit"))!.split("/")[4]!;
  await expect(never.vps.moves.arrive(id, "x".repeat(43), { id: 1, name: "PC", createdAt: 0, seenAt: null })).rejects.toThrow(/does not know this move/);
  never.both(SUNDAY);
  await never.turn();
  expect(never.line.posts).toEqual(["computer"]);
});

test("the same on the way back: the server rests first, and the computer goes on by itself", async () => {
  const { home, vps, line, move, both, turn } = await filled();
  await move("out");
  line.cuts.push({ at: /back\/[^/]+\/commit/, how: "after", times: 1 });
  expect(await move("back")).toMatchObject({ place: "taking", problem: expect.stringMatching(/asks your server again/) });
  expect(readPlace(vps.hub).at).toBe("home");
  both(SUNDAY);
  await turn();
  expect(line.posts).toEqual([]);
  // The word that everything arrived gets lost too, so the server keeps its copy until it hears it.
  line.cuts.push({ at: /finish/, how: "before", times: 1 });
  await home.moves.tick();
  expect([readPlace(home.hub).at, readPlace(vps.hub).at, contents(vps.hub, vps.desk.all()).posts]).toEqual(["here", "home", 1]);
  await turn();
  expect(line.posts).toEqual(["computer"]);
  await home.moves.tick();
  expect([readPlace(vps.hub).at, contents(vps.hub, vps.desk.all()).posts]).toEqual(["here", 0]);
});

test("if the computer falls silent in the middle, the server goes on, and an old copy is not used", async () => {
  const { home, vps, line, move } = await filled();
  await move("out");
  line.cuts.push({ at: /GET .*\.db/, how: "before", times: 9 }, { at: /DELETE/, how: "before", times: 1 });
  expect(await move("back")).toMatchObject({ place: "there", problem: expect.stringMatching(/does not answer/) });
  expect(vps.hub.moving).toBe(true);
  line.cuts = [];
  // A new try takes the place of the old one.
  line.cuts.push({ at: /back\/[^/]+\/commit/, how: "before", times: 1 });
  expect(await move("back")).toMatchObject({ place: "taking" });
  const { id } = readPlace(home.hub) as { id: string };
  vps.moves.giveUp(id);
  createContact(vps.ctx, person({ name: "Changed meanwhile" }));
  await home.moves.tick();
  expect((await home.call("GET", "/api/move")).json).toMatchObject({ place: "there", problem: expect.stringMatching(/went on working/) });
  expect(readPlace(vps.hub).at).toBe("here");
  expect(await move("back")).toMatchObject({ place: "here" });
  expect(contents(home.hub, home.desk.all()).contacts).toBe(2);
});

test("a server with content of its own, an older server and work in progress stop the move before anything changes", async () => {
  const { home, vps, there, move } = await filled();
  createContact(vps.ctx, person());
  expect(await move("out")).toMatchObject({ place: "here", problem: expect.stringMatching(/already something on your server: 1 contact\./) });
  expect((await there("POST", "/api/move/empty", PASSWORD)).status).toBe(403);
  expect((await there("POST", "/api/move/empty", { password: "another-pass-2" })).status).toBe(200);
  expect(() => vps.moves.prepare({ id: "x", schema: MIGRATIONS.length + 1, shared: 1, tools: {}, files: [] })).toThrow(/older version/);

  home.moves.patience = 30;
  let free = () => {};
  void home.moves.hold(new Promise<void>((r) => (free = r)));
  expect(await move("out")).toMatchObject({ place: "here", problem: expect.stringMatching(/still working on something/) });
  expect((await home.call("GET", "/api/posts")).status).toBe(200);
  free();
  home.moves.patience = 5_000;
  expect(await move("out")).toMatchObject({ place: "there" });
});

test("a large file travels in parts, goes on after a break, and is checked", async () => {
  const { home, vps, line, move } = await filled();
  const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42\0\0\0\0mp42isom"), randomBytes(PART * 2)]);
  const { id } = await addMedia(home.ctx, "clip.mp4", video);
  // The answer to the second part is lost. The part itself arrived and must not be added twice.
  let parts = 0;
  line.cuts.push({ at: { test: (n: string) => /PUT .*mp4/.test(n) && ++parts === 2 } as RegExp, how: "after", times: 1 });
  expect(await move("out")).toMatchObject({ place: "there", problem: null });
  const { file } = one<{ file: string }>(vps.ctx.db, "SELECT file FROM media WHERE id = ?", id)!;
  expect(fs.readFileSync(path.join(vps.ctx.env.dataDir, "media", file)).equals(video)).toBe(true);
  fs.rmSync(path.join(home.ctx.env.dataDir, "media", file));
  expect(await move("back")).toMatchObject({ place: "here", problem: null });
  expect(fs.readFileSync(path.join(home.ctx.env.dataDir, "media", file)).equals(video)).toBe(true);

  // Changed on the disk after it was announced.
  await addMedia(home.ctx, "bad.png", PNG);
  const bad = one<{ file: string }>(home.ctx.db, "SELECT file FROM media ORDER BY id DESC LIMIT 1")!;
  fs.writeFileSync(path.join(home.ctx.env.dataDir, "media", bad.file), Buffer.alloc(PNG.length));
  expect(await move("out")).toMatchObject({ place: "here", problem: expect.stringMatching(/damaged on the way/) });
}, 60_000);

test("tools on loan come home first and then move with everything", async () => {
  const { home, vps, there, move } = await filled();
  const p = small({ view: 'return [{ type: "text", text: "Count " + (await app.data("n").count()) }];', action: 'await app.data("n").add({ a: 1 }); return "ok";' });
  await home.tools.saveDraft(p, "Note", "chat", false);
  home.tools.keep("small", home.tools.detail("small").draft!, describeAccess(p.manifest));
  expect((await home.call("POST", "/api/tools/small/send", { withData: true })).json.report.ok).toBe(true);
  await vps.tools.run("small", "go", {}, "user");
  expect(await move("out")).toMatchObject({ place: "there", problem: null });
  expect(vps.tools.detail("small").status).toBe("on");
  expect((await there("POST", "/api/tools/small/view", { page: "main" })).json.blocks).toEqual([{ type: "text", text: "Count 1" }]);
}, 60_000);

test("when the server is gone for good, the old copy starts again but sends nothing by itself", async () => {
  const { home, move, both, turn, line, post } = await filled();
  run(home.ctx.db, "INSERT INTO letters (contact_id, about, address, name, subject, text, token, status, created_at) VALUES (1, '', 'ana@x.example', 'Ana', 'Hi', 'Hi', 't1', 'waiting', 1)");
  expect((await home.call("POST", "/api/move/wake", PASSWORD)).status).toBe(409);
  saveSettings(home.ctx, { paused: true });
  await move("out");
  both(SUNDAY);
  expect((await home.call("POST", "/api/move/wake", { password: "wrong-one-1" })).status).toBe(403);
  expect((await home.call("POST", "/api/move/wake", PASSWORD)).json).toMatchObject({ place: "here" });
  expect(getSettings(home.ctx).paused).toBe(true);
  saveSettings(home.ctx, { paused: false });
  await turn();
  expect(line.posts).toEqual([]);
  expect(getPost(home.ctx, post.id).targets[0]).toMatchObject({ status: "missed", error: expect.stringMatching(/may have sent this post already/) });
  expect(one(home.ctx.db, "SELECT status FROM letters")).toEqual({ status: "unknown" });
});

test("another computer can fetch everything, but only an empty one, and only with a key", async () => {
  const { vps, there, move, home } = await filled();
  await move("out");
  for (const [method, url] of [["GET", "/api/device/move"], ["GET", "/api/device/back"], ["POST", "/api/device/back"], ["GET", "/api/device/stops"], ["GET", "/api/device/back/files/x"]] as const) expect((await there(method, url)).status, url).toBe(401);
  await vps.moves.stop();
  const other = site({}, (async (input: string | URL | Request, init?: RequestInit) => vps.app.request(new URL(String(input)), { ...init, signal: null, headers: { ...(init?.headers as Record<string, string>), host: "desk.example.com", "x-forwarded-proto": "https" } })) as typeof fetch);
  await other.login();
  const { json } = await there("POST", "/api/devices/code");
  await other.call("POST", "/api/link", { url: "desk.example.com", code: json.code });
  createContact(other.ctx, person());
  expect((await other.call("POST", "/api/move/back", PASSWORD)).status).toBe(409);
  run(other.ctx.db, "DELETE FROM contacts");
  expect((await other.call("POST", "/api/move/back", PASSWORD)).status).toBe(200);
  await other.moves.done();
  expect(readPlace(other.hub).at).toBe("here");
  expect(contents(other.hub, other.desk.all())).toMatchObject({ posts: 1, channels: 1 });
  // The first computer still rests. It can only see that the server has nothing any more.
  expect((await home.call("GET", "/api/move?ask=1")).json).toMatchObject({ place: "there", server: { holds: { posts: 0 } } });
  expect(await move("back")).toMatchObject({ place: "there", problem: expect.stringMatching(/nothing on your server/) });
});

test("whoever presses the link in a letter of the server is left alone on the computer too", async () => {
  const { home, vps, move } = await filled();
  await move("out");
  run(vps.ctx.db, "INSERT INTO letters (contact_id, about, address, name, subject, text, token, status, created_at) VALUES (1, '', 'ana@x.example', 'Ana', 'Hi', '', 'token-of-ana', 'sent', 1)");
  await move("back");
  expect((await vps.app.request("https://desk.example.com/unsubscribe/token-of-ana", { method: "POST", headers: HTTPS })).status).toBe(200);
  expect(isOptedOut(home.ctx, "ana@x.example")).toBe(false);
  home.ctx.clock.now += 3_600_001;
  await home.moves.tick();
  expect(isOptedOut(home.ctx, "ana@x.example")).toBe(true);
});

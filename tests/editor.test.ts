import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { all, MIGRATIONS, one, openDb, run } from "../src/server/db.ts";
import { Editor } from "../src/server/editor.ts";
import { EDITOR_KINDS, type EditorKind } from "../src/server/editor-kinds.ts";
import { addMedia, addReady, forPosts, getMedia, removeUpload, uploads } from "../src/server/media.ts";
import { approvePost, createPost } from "../src/server/posts.ts";
import { canEdit, EDITORS, needsMp4 } from "../src/shared/editor.ts";
import { PNG } from "./helpers/app.ts";
import { fakeQboboo, KEY } from "./helpers/fake-qboboo.ts";
import { phoneFilm } from "./helpers/films.ts";
import { site } from "./helpers/site.ts";

const HERE = "http://localhost:4600";
const ONE = { editor: "qboboo" };
async function open() {
  const qboboo = fakeQboboo();
  qboboo.origin = HERE;
  const s = site({}, qboboo.fetch);
  await s.login();
  const from = (method: string, url: string, body?: unknown) => s.call(method, url, body, { origin: HERE });
  return { qboboo, s, from, connect: () => from("POST", "/api/editor", { ...ONE, key: KEY }) };
}

test("the key is tried before it is saved, is locked, and never comes back to the browser", async () => {
  const { qboboo, s, from, connect } = await open();
  expect((await from("GET", "/api/editor")).json).toEqual({ used: null, editors: { qboboo: { connected: false, since: null, checked: null, drafts: {} } } });
  expect((await from("POST", "/api/editor/open", ONE)).json.error).toMatch(/not connected yet.*Settings/);
  expect((await from("POST", "/api/editor", { ...ONE, key: "qb_live_wrong_key" })).json.error).toMatch(/does not accept this key/);
  expect((await from("POST", "/api/editor", { ...ONE, key: "two words here" })).status).toBe(400);
  expect((await from("GET", "/api/editor")).json.used).toBeNull();

  const r = await connect();
  expect(r.json).toMatchObject({ used: "qboboo", editors: { qboboo: { connected: true, checked: { address: HERE, plan: "starter", openings: { used: 0, most: 100 }, videos: { used: 0, most: 10 }, storage: { used: 0, most: 134_217_728 } } } } });
  // The test is free: it did not open anything.
  expect(qboboo.log.map((x) => x.path)).toEqual(["/v1/account", "/v1/account"]);
  const row = one<{ key: string; person: string; checked: string }>(s.ctx.db, "SELECT key, person, checked FROM editors")!;
  expect(s.ctx.vault.decrypt(row.key)).toBe(KEY);
  // Neither the key nor the owner's name and address are stored readable, or shown.
  for (const text of [JSON.stringify(row), JSON.stringify(r.json), JSON.stringify(all(s.ctx.db, "SELECT * FROM audit"))]) expect(text).not.toMatch(/invented_0123|zebra/i);

  qboboo.usage.sessions = 7;
  expect((await from("POST", "/api/editor/test", ONE)).json.editors.qboboo.checked.openings).toEqual({ used: 7, most: 100 });
  expect((await from("POST", "/api/editor/remove", ONE)).json).toMatchObject({ used: null, editors: { qboboo: { connected: false, checked: null } } });
  expect(one<{ key: string | null }>(s.ctx.db, "SELECT key FROM editors")!.key).toBeNull();
  // Connected again, it is still the same business for Qboboo, so its drafts are there.
  await connect();
  expect(one<{ person: string }>(s.ctx.db, "SELECT person FROM editors")!.person).toBe(row.person);
});

test("a pass is made for this page only, and goes nowhere else", async () => {
  const { qboboo, s, from, connect } = await open();
  await connect();
  const r = await from("POST", "/api/editor/open", ONE);
  expect(r.json).toEqual({ sessionToken: "pass-1", expiresAt: expect.any(Number), editorOrigin: "https://editor.qboboo.com" });
  expect(r.headers.get("cache-control")).toMatch(/no-store/);
  const sent = qboboo.log.at(-1)!;
  expect(sent.body).toEqual({ origin: HERE, userId: one<{ person: string }>(s.ctx.db, "SELECT person FROM editors")!.person });
  expect(sent.body.userId).toMatch(/^[0-9a-f-]{36}$/);

  // Another website cannot use up the openings.
  expect((await s.call("POST", "/api/editor/open", ONE, { origin: "https://evil.example" })).status).toBe(403);
  expect((await s.call("POST", "/api/editor/open", ONE)).json.error).toMatch(/load the page again/);
  s.forget();
  expect((await from("POST", "/api/editor/open", ONE)).status).toBe(401);
  expect(qboboo.log.filter((x) => x.path === "/v1/sessions")).toHaveLength(1);
});

test("what goes wrong at Qboboo is said in plain words", async () => {
  const { qboboo, from, connect } = await open();
  await connect();
  const why = async (answer: Response | Error) => { qboboo.onRequest = () => answer; const r = await from("POST", "/api/editor/open", ONE); expect(r.status).toBeGreaterThanOrEqual(400); return r.json.error as string; };
  const no = (status: number, more: object = {}) => Response.json({ success: false, error: "inner words", ...more }, { status });
  expect(await why(new Error("no internet"))).toMatch(/does not answer/);
  expect(await why(no(401))).toMatch(/does not accept this key/);
  expect(await why(no(403))).toContain(`does not belong to ${HERE}. In the dashboard of Qboboo, under API keys, press “Edit website”`);
  expect(await why(no(400))).toMatch(/must begin with https, or be the computer itself/);
  expect(await why(no(429, { code: "plan_limit", metric: "sessions" }))).toMatch(/as often as your Qboboo plan allows/);
  expect(await why(no(429, { code: "plan_limit", metric: "storage" }))).toMatch(/storage at Qboboo is full/);
  expect(await why(no(429, { code: "plan_limit", metric: "something new" }))).toMatch(/plan is used up/);
  expect(await why(no(429))).toMatch(/Too much is going on/);
  expect(await why(no(503))).toMatch(/has a problem at the moment \(503\)/);
  expect(await why(new Response("<h1>hello</h1>"))).toMatch(/has a problem/);
  // A pass for another page would hand the editor to somebody else.
  expect(await why(Response.json({ sessionToken: "x", expiresAt: 1, editorOrigin: "https://editor.evil.example" }))).toMatch(/does not understand/);

  // An answer in another shape does not break the test. It only shows less.
  qboboo.onRequest = () => Response.json({ success: true, account: { plan: 3 }, limits: null, usage: { sessions: "many" } });
  expect((await from("POST", "/api/editor/test", ONE)).json.editors.qboboo.checked).toMatchObject({ plan: null, address: null, openings: null, videos: null, storage: null });
});

test("a key for another address is found out, and the warning goes away when it is corrected", async () => {
  const { qboboo, from, connect } = await open();
  const known = async () => (await from("GET", "/api/editor")).json.editors.qboboo.checked.address;
  // The key itself is good, so it is saved. The page compares the addresses and says what to do.
  qboboo.origin = "https://192.168.1.20:4600";
  expect((await connect()).status).toBe(200);
  expect(await known()).toBe("https://192.168.1.20:4600");
  const r = await from("POST", "/api/editor/open", ONE);
  expect(r.status).toBe(409);
  expect(r.json.error).toContain(`does not belong to ${HERE}`);
  expect(qboboo.usage.sessions).toBe(0);

  // Corrected in the dashboard, "Try again" is enough.
  qboboo.origin = HERE;
  expect((await from("POST", "/api/editor/open", ONE)).status).toBe(200);
  expect(await known()).toBe(HERE);

  // The other way round: it worked, and then the address of the key was changed.
  qboboo.origin = "https://desk.example.com";
  expect((await from("POST", "/api/editor/open", ONE)).status).toBe(409);
  expect(await known()).toBe("https://desk.example.com");
  // Without an answer, the last known one stays.
  qboboo.onRequest = () => new Error("no internet");
  expect((await from("POST", "/api/editor/open", ONE)).status).toBe(502);
  expect(await known()).toBe("https://desk.example.com");
});

test("a changed photo is a new file with the same description, and what an AI made keeps its mark", async () => {
  const { s, from, connect } = await open();
  const { ctx } = s;
  await connect();
  const photo = await addMedia(ctx, "soup.png", PNG, { alt: "A bowl of soup" });
  const made = await addMedia(ctx, "ai.png", PNG, { alt: "A drawn bowl", made: { idea: "bowl", words: "", look: "auto", cost: 0.04, model: "m" } });
  const post = createPost(ctx, { title: "", campaign: "", text: "Hello", mediaIds: [photo.id], targets: [{ network: "discord", accountId: null }], scheduledLocal: "2026-12-27T16:00" }, "user", true);
  const before = getMedia(ctx, photo.id);

  const r = await from("POST", `/api/editor/photo?name=soup.png&of=${photo.id}`, new Uint8Array(PNG));
  expect(r.json).toMatchObject({ alt: "A bowl of soup", ai: false, name: "soup.png" });
  expect(r.json.id).not.toBe(photo.id);
  // The original and the post with it are as they were.
  expect(getMedia(ctx, photo.id)).toEqual(before);
  expect(one<{ media: string }>(ctx.db, "SELECT media FROM posts WHERE id = ?", post.id)!.media).toBe(JSON.stringify([photo.id]));
  expect(uploads(ctx, "image", 10).map((m) => m.id)).toEqual([r.json.id, photo.id]);

  const ai = (await from("POST", `/api/editor/photo?name=x&of=${made.id}`, new Uint8Array(PNG))).json;
  expect(ai).toMatchObject({ ai: true, alt: "A drawn bowl" });
  expect(JSON.parse(getMedia(ctx, ai.id).made!)).toMatchObject({ idea: "bowl", cost: 0, edited: made.id });

  // The original may be gone by the time the owner is finished.
  expect((await from("POST", "/api/editor/photo?name=x&of=999", new Uint8Array(PNG))).json).toMatchObject({ ai: false, alt: "" });
  expect((await from("POST", "/api/editor/photo?name=x", phoneFilm())).json.error).toMatch(/not a picture/);
  expect((await from("POST", "/api/editor/photo?name=x", new TextEncoder().encode("<script>"))).status).toBe(400);
});

test("a cut video lands among the uploaded ones, can be posted and deleted, and keeps the mark for AI", async () => {
  const { s, from, connect } = await open();
  const { ctx } = s;
  await connect();
  const mp4 = phoneFilm({ brand: "isom" });
  const own = await addMedia(ctx, "walk.mp4", mp4, { alt: "A walk" });
  const cut = (await from("POST", `/api/editor/video?name=walk.mp4&of=${own.id}`, mp4)).json;
  expect(cut).toMatchObject({ mime: "video/mp4", alt: "A walk", ai: false });
  expect(cut.seconds).toBeCloseTo(2);

  // One that was put together here, with a voice and pictures of an AI.
  const film = await addMedia(ctx, "soup.mp4", mp4, { made: { ai: true, said: "Soup is back.", video: 1 } });
  const again = (await from("POST", `/api/editor/video?name=soup.mp4&of=${film.id}`, mp4)).json;
  expect(again.ai).toBe(true);
  expect(JSON.parse(getMedia(ctx, again.id).made!)).toEqual({ ai: true, said: "Soup is back.", edited: film.id });
  expect(uploads(ctx, "video", 10).map((m) => m.id)).toEqual([again.id, cut.id, own.id]);
  // A smaller copy for a post says the same about itself.
  const small = await addReady(ctx, again.id, mp4);
  expect(small.ai).toBe(true);
  expect(JSON.parse(getMedia(ctx, small.id).made!)).toEqual({ ai: true, said: "Soup is back.", from: again.id });
  expect((await addReady(ctx, cut.id, mp4)).ai).toBe(false);
  expect(forPosts(ctx, 10).map((m) => m.id)).toEqual([again.id, cut.id, own.id]);
  await expect(removeUpload(ctx, film.id)).rejects.toThrow(/not a file that you uploaded/);
  await removeUpload(ctx, again.id);
  expect(uploads(ctx, "video", 10)).toHaveLength(2);

  expect((await from("POST", "/api/editor/video?name=x", new Uint8Array(PNG))).json.error).toMatch(/Only MP4 and MOV/);
});

test("a draft remembers what it began with, and each business has its own key, name and drafts", async () => {
  const { qboboo, s, from, connect } = await open();
  await connect();
  const photo = await addMedia(s.ctx, "a.png", PNG);
  expect((await from("PUT", "/api/editor/drafts", { ...ONE, project: "p1", of: photo.id })).json).toEqual({ ok: true });
  expect((await from("PUT", "/api/editor/drafts", { ...ONE, project: "p2", of: 999 })).status).toBe(404);
  expect((await from("GET", "/api/editor")).json.editors.qboboo.drafts).toEqual({ p1: photo.id });

  const other = s.desk.add({ name: "Second" });
  const there = (method: string, url: string, body?: unknown) => s.call(method, `/api/b/${other.ctx.business}${url}`, body, { origin: HERE });
  expect((await there("GET", "/editor")).json).toEqual({ used: null, editors: { qboboo: { connected: false, since: null, checked: null, drafts: {} } } });
  expect((await there("POST", "/editor/open", ONE)).status).toBe(409);
  await there("POST", "/editor", { ...ONE, key: KEY });
  await there("POST", "/editor/open", ONE);
  await from("POST", "/api/editor/open", ONE);
  const [a, b] = qboboo.log.filter((x) => x.path === "/v1/sessions").map((x) => x.body.userId);
  expect(a).not.toBe(b);
});

test("the page may load the editor from Qboboo, and nothing else from outside", async () => {
  const { s } = await open();
  const rules = Object.fromEntries((await s.call("GET", "/")).headers.get("content-security-policy")!.split(";").map((x) => { const [name, ...rest] = x.trim().split(" "); return [name, rest]; }));
  expect(rules["script-src"]).toEqual(["'self'", "https://editor.qboboo.com/sdk/qboboo.js"]);
  expect(rules["frame-src"]).toEqual(["https://editor.qboboo.com"]);
  expect(rules["default-src"]).toEqual(["'self'"]);
});

test("what the editor takes", () => {
  const m = (mime: string, size = 1000) => ({ mime, size });
  expect(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "image/gif"].map((x) => canEdit(m(x)))).toEqual([true, true, true, true, true, false]);
  expect([m("image/png", 1e9), m("video/mp4"), m("video/mp4", EDITORS.qboboo.mostBytes + 1), m("video/quicktime")].map((x) => needsMp4(x, EDITORS.qboboo.mostBytes))).toEqual([false, false, true, true]);
});

test("an approved post keeps its photo while a copy of it is changed", async () => {
  const { s, from, connect } = await open();
  const { ctx } = s;
  await connect();
  run(ctx.db, "INSERT INTO accounts (id, network, label, credentials, created_at) VALUES (9, 'discord', 'Ours', ?, 1)", ctx.vault.encrypt(JSON.stringify({ webhook: "https://discord.com/api/webhooks/1/a" })));
  const photo = await addMedia(ctx, "a.png", PNG);
  const post = createPost(ctx, { title: "", campaign: "", text: "Hello", mediaIds: [photo.id], targets: [{ network: "discord", accountId: 9 }], scheduledLocal: "2026-12-27T16:00" }, "user", true);
  approvePost(ctx, post.id);
  await from("POST", `/api/editor/photo?name=a.png&of=${photo.id}`, new Uint8Array(PNG));
  expect(one(ctx.db, "SELECT status, media FROM posts WHERE id = ?", post.id)).toEqual({ status: "approved", media: JSON.stringify([photo.id]) });
  expect(fs.existsSync(path.join(ctx.env.dataDir, "media", getMedia(ctx, photo.id).file))).toBe(true);
});

test("with several editors, the one chosen last is used, and each keeps its own key and drafts", async () => {
  const { s, from, connect } = await open();
  await connect();
  // An editor as somebody could add it later. It is known only to this test.
  const second: EditorKind = {
    place: { api: "https://api.second.example", page: "https://second.example" }, script: (p) => `${p.page}/x.js`, frame: (p) => p.page,
    look: async ({ key }) => { if (key !== "second-key") throw new Error("wrong key"); return { address: null, plan: null, openings: null, videos: null, storage: null }; },
    open: async ({ key, place }, address, person) => ({ sessionToken: `${key} ${address} ${person}`, editorOrigin: place.page, expiresAt: 1 }),
  };
  const editor = new Editor(s.ctx, { ...EDITOR_KINDS, second });
  const other = "second" as "qboboo";
  const photo = await addMedia(s.ctx, "a.png", PNG);
  editor.remember("qboboo", "p1", photo.id);
  expect(() => editor.choose(other)).toThrow(/not connected yet/);
  await expect(editor.connect(other, "bad")).rejects.toThrow();
  expect(editor.view().used).toBe("qboboo");

  expect((await editor.connect(other, "second-key")).used).toBe("second");
  editor.remember(other, "p2", photo.id);
  expect(editor.view().editors).toMatchObject({ qboboo: { connected: true, drafts: { p1: photo.id } }, second: { connected: true, drafts: { p2: photo.id } } });
  // Both know this business by different names, so nobody can join them.
  const [a, b] = all<{ person: string }>(s.ctx.db, "SELECT person FROM editors").map((r) => r.person);
  expect(a).not.toBe(b);
  expect((await editor.open(other, HERE)).sessionToken).toMatch(/^second-key http/);

  expect(editor.choose("qboboo").used).toBe("qboboo");
  expect(editor.choose(other).used).toBe("second");
  // A test does not change the choice, and without the chosen one the other takes over.
  expect((await editor.test("qboboo")).used).toBe("second");
  expect(editor.disconnect(other).used).toBe("qboboo");
  expect(editor.disconnect("qboboo").used).toBeNull();
  // An older version of the app ignores an editor that it does not know.
  await editor.connect(other, "second-key");
  expect((await from("GET", "/api/editor")).json.used).toBeNull();
  expect((await from("PUT", "/api/editor", { editor: "second" })).json.error).toMatch(/does not know this editor/);
  expect((await from("PUT", "/api/editor", ONE)).json.error).toMatch(/Qboboo is not connected yet/);
});

test("a key from before the choice is still there afterwards, with its name and drafts", async () => {
  const { s } = await open();
  const file = path.join(s.ctx.env.dataDir, "old.db");
  const old = openDb(file, MIGRATIONS.slice(0, 19));
  old.exec("INSERT INTO editor (id, key, person, since, checked, drafts) VALUES (1, 'locked', 'same-name', 5, '{}', '{\"p1\":3}')");
  old.close();
  const now = openDb(file);
  expect(all(now, "SELECT * FROM editors")).toEqual([{ id: "qboboo", key: "locked", person: "same-name", since: 5, checked: "{}", drafts: '{"p1":3}', chosen: 1 }]);
  expect(one(now, "SELECT name FROM sqlite_master WHERE name = 'editor'")).toBeUndefined();
  now.close();
});

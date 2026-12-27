import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { addPurchase, createContact, deleteContact, getContact, importContacts, lettersTo, updateContact } from "../src/server/contacts.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { FollowUps } from "../src/server/followups.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addOptOut, isOptedOut } from "../src/server/optouts.ts";
import { unsubscribe } from "../src/server/tools/mailer.ts";
import type { ContactInput, LetterInput } from "../src/shared/contacts.ts";
import { utcToLocal } from "../src/shared/time.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { cleverEnough, likeOpenAi, mailServer, serve } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;

async function world(o: { refuse?: string[]; dieAfter?: number; mail?: boolean; env?: Record<string, string> } = {}) {
  const ctx = testApp({ env: o.env });
  const llm = new Llm(ctx);
  const f = new FollowUps(ctx, llm);
  const box = await mailServer(o.refuse, o.dieAfter);
  later(box.close);
  const connect = () => connectAccount(ctx, "email", { host: "127.0.0.1", port: String(box.port), from: "owner@shop.example", fromName: "Corner Kitchen", address: "1 Main St" });
  if (o.mail !== false) await connect();
  const add = (name: string, more: Partial<ContactInput> = {}) => createContact(ctx, { name, greeting: "", email: `${name.toLowerCase()}@x.example`, phone: "", note: "", groups: [], agreed: true, how: "In the shop", lastOrder: null, ...more });
  const write = (kind: LetterInput["kind"], more: Partial<LetterInput> = {}) => f.create({ kind, subject: "Hi {{name}}", text: "Hello {{name}},\n\ncome by.", group: null, days: kind === "winback" ? 60 : 0, ...more });
  const look = (id: number) => f.view().followups.find((x) => x.id === id)!;
  const due = (id: number) => look(id).due.map((p) => p.name);
  const send = async (id: number) => { const n = f.send(id, look(id).check); await f.tick(); await f.tick(); return n; };
  const to = () => box.letters.map((l) => l.to.split("@")[0]);
  return { ctx, llm, f, box, connect, add, write, look, due, send, to };
}

test("nothing goes out before the owner says yes to exactly these people and this text", async () => {
  const w = await world();
  const ana = w.add("Ana");
  w.add("Ben", { agreed: false });
  w.add("Cleo", { email: "", agreed: false });
  w.add("Dan");
  addOptOut(w.ctx, "dan@x.example", "person");
  const id = w.write("once");
  expect(w.look(id)).toMatchObject({ due: [{ name: "Ana", email: "ana@x.example" }], dueTotal: 1, reach: 1, on: false, auto: false, example: { subject: "Hi Ana", text: "Hello Ana,\n\ncome by." } });
  await w.f.tick();
  expect(w.box.letters).toHaveLength(0);
  const { check } = w.look(id);
  w.add("Eva");
  expect(() => w.f.send(id, check)).toThrow(/Something changed/);
  const before = w.look(id).check;
  w.f.update(id, { kind: "once", subject: "Hi {{name}}", text: "Hello {{name}},\n\ncome today.", group: null, days: 0 });
  expect(() => w.f.send(id, before)).toThrow(/Something changed/);
  expect(await w.send(id)).toBe(2);
  expect(w.to()).toEqual(["ana", "eva"]);
  const [letter] = w.box.letters;
  expect(letter!.data).toContain("Subject: Hi Ana");
  expect(letter!.data).toContain("come today.");
  expect(letter!.data).toContain("because you agreed to hear from Corner Kitchen");
  expect(letter!.data).toContain("1 Main St");
  expect(letter!.data).toMatch(/^List-Unsubscribe: <mailto:owner@shop\.example/m);
  // Once is once: also for people who join later, and also when it is asked for again.
  w.add("Finn");
  expect(w.look(id)).toMatchObject({ dueTotal: 0, sentLocal: "2026-12-23T12:00", counts: { sent: 2, waiting: 0, failed: 0, stopped: 0 } });
  expect(() => w.f.send(id, w.look(id).check)).toThrow(/Nobody is due/);
  expect(() => w.f.update(id, { kind: "once", subject: "x", text: "y", group: null, days: 0 })).toThrow(/sent already/);
  expect(lettersTo(w.ctx, ana)).toMatchObject([{ subject: "Hi Ana", status: "sent", local: "2026-12-23T12:00" }]);
  expect(all(w.ctx.db, "SELECT 1 FROM letters WHERE text <> ''")).toEqual([]);
  expect(one(w.ctx.db, "SELECT detail FROM audit WHERE action = 'followup.sent'")).toEqual({ detail: '{"name":"Hi {{name}}","count":2}' });
}, 30_000);

test("a welcome goes to people who joined just now, once, after the wanted days", async () => {
  const w = await world();
  w.add("Old");
  w.ctx.clock.now += 10 * DAY;
  w.add("Lately");
  w.ctx.clock.now += 3 * DAY;
  const id = w.write("welcome", { days: 2, group: "guests" });
  const every = w.write("welcome", { days: 2 });
  importContacts(w.ctx, "Imported,imported@x.example\n", { columns: ["name", "email"], header: false, order: "dmy", agreed: "all", how: "Old list", isNew: false, group: "" });
  importContacts(w.ctx, "Fresh,fresh@x.example\n", { columns: ["name", "email"], header: false, order: "dmy", agreed: "all", how: "Today", isNew: true, group: "Guests" });
  w.add("Today");
  // Ten days before the letter was written is too long ago, three days is not.
  expect([w.due(id), w.due(every)]).toEqual([[], ["Lately"]]);
  expect(w.f.count()).toEqual({ people: 1, problem: null });
  await w.send(every);
  w.ctx.clock.now += 2 * DAY;
  expect([w.due(id), w.due(every)]).toEqual([["Fresh"], ["Fresh", "Today"]]);
  w.f.skip(every, w.look(every).due[1]!.id);
  expect(w.due(every)).toEqual(["Fresh"]);
  // The app was off for long. Nobody wants a welcome after a month.
  w.ctx.clock.now += 40 * DAY;
  expect(w.due(every)).toEqual([]);
  expect(w.to()).toEqual(["lately"]);
}, 30_000);

test("we miss you: after so many days without a purchase, and again only after another purchase", async () => {
  const w = await world();
  const ana = w.add("Ana", { lastOrder: "2026-10-24" });
  w.add("Ben", { lastOrder: "2026-10-25" });
  w.add("Cleo");
  w.add("Dan", { lastOrder: "2025-01-01", agreed: false });
  const id = w.write("winback", { days: 60 });
  expect(w.look(id).due).toEqual([{ id: ana, name: "Ana", email: "ana@x.example", day: "2026-10-24" }]);
  await w.send(id);
  w.ctx.clock.now += DAY;
  expect(w.due(id)).toEqual(["Ben"]);
  addPurchase(w.ctx, ana, { day: utcToLocal(w.ctx.now(), "UTC").slice(0, 10), amount: null });
  w.ctx.clock.now += 60 * DAY;
  expect(w.due(id)).toEqual(["Ana", "Ben"]);
  await w.send(id);
  w.ctx.clock.now += 300 * DAY;
  expect(w.due(id)).toEqual([]);
  expect(w.to()).toEqual(["ana", "ana", "ben"]);
  expect(() => w.write("winback", { days: 3 })).toThrow(/at least 7 days/);
}, 30_000);

test("by itself only after a yes, by day, for a few people, and not after a change", async () => {
  const w = await world();
  const id = w.write("welcome");
  const letter: LetterInput = { kind: "welcome", subject: "Hi {{name}}", text: "Hello {{name}},\n\ncome by.", group: null, days: 0 };
  w.add("Ana");
  await w.f.tick();
  expect(w.to()).toEqual([]);
  const seen = w.look(id).check;
  w.add("Ben");
  expect(() => w.f.setAuto(id, true, seen)).toThrow(/Something changed/);
  w.f.setAuto(id, true, w.look(id).check);
  await w.f.tick();
  expect(w.to()).toEqual(["ana", "ben"]);
  // At night it waits until morning.
  w.ctx.clock.now = Date.parse("2026-12-23T21:00:00Z");
  w.add("Cleo");
  await w.f.tick();
  expect(w.to()).toHaveLength(2);
  expect(w.f.count().people).toBe(0);
  w.ctx.clock.now = Date.parse("2026-12-24T08:05:00Z");
  await w.f.tick();
  expect(w.to()).toEqual(["ana", "ben", "cleo"]);
  // Many at once are unusual, so it asks.
  for (let i = 0; i < 21; i++) w.add(`P${i}`);
  w.ctx.clock.now += 120_000;
  await w.f.tick();
  expect(w.to()).toHaveLength(3);
  expect(w.f.count().people).toBe(21);
  for (let i = 0; i < 21; i++) w.f.skip(id, w.look(id).due[0]!.id);
  // The same text again keeps the yes, another text needs a new one.
  w.f.update(id, letter);
  expect(w.look(id).auto).toBe(true);
  w.f.update(id, { ...letter, text: "Something else" });
  expect(w.look(id).auto).toBe(false);
  w.add("Dan");
  w.ctx.clock.now += 120_000;
  await w.f.tick();
  expect(w.to()).toHaveLength(3);
  expect(w.f.count().people).toBe(1);
}, 40_000);

test("Stop, a withdrawn yes, a new address, a deleted person and the daily limit hold letters back", async () => {
  const w = await world({ env: { PUBLIC_URL: "https://desk.example" } });
  const [ana, ben, cleo, dan] = ["Ana", "Ben", "Cleo", "Dan", "Eva", "Finn"].map((n) => w.add(n));
  const id = w.write("once");
  saveSettings(w.ctx, { paused: true });
  expect(() => w.f.send(id, w.look(id).check)).toThrow(/stopped/);
  saveSettings(w.ctx, { paused: false });
  w.f.saveSettings({ daily: 1 });
  await w.send(id);
  expect(w.to()).toEqual(["ana"]);
  expect(w.look(id).counts).toEqual({ sent: 1, waiting: 5, failed: 0, stopped: 0 });
  updateContact(w.ctx, ben!, { ...getContact(w.ctx, ben!), agreed: false });
  updateContact(w.ctx, cleo!, { ...getContact(w.ctx, cleo!), email: "cleo@new.example" });
  deleteContact(w.ctx, dan!);
  expect(one(w.ctx.db, "SELECT COUNT(*) AS n FROM letters WHERE address LIKE 'dan%' OR name = 'Dan'")).toEqual({ n: 0 });
  unsubscribe(w.ctx, one<{ token: string }>(w.ctx.db, "SELECT token FROM letters WHERE name = 'Eva'")!.token);
  expect(isOptedOut(w.ctx, "eva@x.example")).toBe(true);
  // The link in a letter goes on working when the letter behind it was deleted here.
  const link = /https:\/\/desk\.example\/unsubscribe\/([\w-]+)/.exec(w.box.letters[0]!.data.replace(/=\n/g, ""))![1]!;
  w.f.saveSettings({ daily: 100 });
  await w.f.tick();
  expect(w.to()).toEqual(["ana", "finn"]);
  // Cleo has the yes for the new address, so she is asked for again instead of getting it at the old one.
  expect(w.due(id)).toEqual(["Cleo"]);
  expect(w.look(id).counts).toEqual({ sent: 2, waiting: 0, failed: 0, stopped: 1 });
  w.f.remove(id);
  deleteContact(w.ctx, ana!);
  expect(all(w.ctx.db, "SELECT address, name, subject FROM letters WHERE contact_id IS NULL ORDER BY id")).toEqual([{ address: "ana@x.example", name: "", subject: "" }, { address: "", name: "", subject: "" }]);
  unsubscribe(w.ctx, link);
  expect(getContact(w.ctx, w.add("Ana")).permission).toBe("stopped");
}, 30_000);

test("the owner can stop a mailing halfway and send the rest later, and nobody gets it twice", async () => {
  const w = await world();
  for (const n of ["Ana", "Ben", "Cleo"]) w.add(n);
  const id = w.write("once");
  w.f.saveSettings({ daily: 1 });
  await w.send(id);
  expect(w.f.halt(id)).toBe(2);
  w.f.saveSettings({ daily: 100 });
  await w.f.tick();
  expect(w.to()).toEqual(["ana"]);
  w.add("Dan");
  expect(w.due(id)).toEqual(["Ben", "Cleo"]);
  await w.send(id);
  expect(w.to()).toEqual(["ana", "ben", "cleo"]);
  const welcome = w.write("welcome");
  w.f.setOn(welcome, false);
  expect(w.due(welcome)).toEqual([]);
  w.f.setOn(welcome, true);
  expect(w.due(welcome)).toHaveLength(4);
}, 30_000);

test("a wrong address, a broken connection and a missing mail account are told, and nothing is sent twice", async () => {
  const w = await world({ refuse: ["ana@x.example"], dieAfter: 1 });
  const ana = w.add("Ana");
  for (const n of ["Ben", "Cleo"]) w.add(n);
  const id = w.write("once");
  await w.send(id);
  w.ctx.clock.now += DAY;
  await w.f.tick();
  expect(w.to()).toEqual(["ben"]);
  expect(w.look(id)).toMatchObject({ counts: { sent: 1, failed: 2 }, failed: [{ name: "Cleo", error: "The connection to the mail server broke while sending." }, { name: "Ana", address: "ana@x.example", error: "The mail server refused this address." }] });
  expect(lettersTo(w.ctx, ana)).toMatchObject([{ status: "failed" }]);
  const none = await world({ mail: false });
  none.add("Ana");
  const other = none.write("once");
  expect(none.f.view()).toMatchObject({ accounts: [], accountId: null, allowed: 1 });
  expect(() => none.f.send(other, none.look(other).check)).toThrow(/Connect a mail account/);
  await expect(none.f.test(other)).rejects.toThrow(/Connect a mail account/);
  // The app was closed while a letter was on its way.
  run(none.ctx.db, "INSERT INTO letters (followup_id, contact_id, about, address, name, subject, text, token, status, created_at) SELECT ?, id, '', email, name, 's', 't', 'x', 'sending', 1 FROM contacts", other);
  none.f.start();
  await none.f.stop();
  expect(none.look(other)).toMatchObject({ dueTotal: 0, counts: { failed: 1 } });
}, 30_000);

test("a corrected address is asked for again, and nothing of a deleted person stays", async () => {
  const w = await world({ refuse: ["ana@x.example"] });
  const [ana, ben] = ["Ana", "Ben"].map((n) => w.add(n));
  const id = w.write("once");
  await w.send(id);
  expect([w.to(), w.due(id)]).toEqual([["ben"], []]);
  updateContact(w.ctx, ana!, { ...getContact(w.ctx, ana!), email: "ana@right.example" });
  // Ben has a new address too, but he got the letter already.
  updateContact(w.ctx, ben!, { ...getContact(w.ctx, ben!), email: "ben@new.example" });
  expect(w.look(id).due.map((p) => p.email)).toEqual(["ana@right.example"]);
  await w.send(id);
  expect(w.box.letters.map((l) => l.to)).toEqual(["ben@x.example", "ana@right.example"]);
  expect(w.look(id)).toMatchObject({ dueTotal: 0, counts: { sent: 2, failed: 0 } });
  for (const c of [ana, ben]) deleteContact(w.ctx, c!);
  // On a computer there is no link to stop, so not even the address is needed.
  expect(all(w.ctx.db, "SELECT address, name, subject, text, status FROM letters")).toEqual(Array(2).fill({ address: "", name: "", subject: "", text: "", status: "sent" }));
}, 20_000);

test("a test letter goes to the owner alone, and wrong words between brackets are refused", async () => {
  const w = await world();
  const id = w.write("welcome");
  expect(await w.f.test(id)).toBe("owner@shop.example");
  w.add("Ben", { name: "Benjamin Carter", greeting: "Ben", email: "ben@x.example" });
  await w.f.test(id);
  expect(w.box.letters.map((l) => [l.to, /^Subject: (.*)$/m.exec(l.data)![1]])).toEqual([["owner@shop.example", "Hi Ana"], ["owner@shop.example", "Hi Ben"]]);
  expect(w.look(id)).toMatchObject({ dueTotal: 1, counts: { sent: 0 } });
  expect(() => w.write("once", { text: "Hello {{first}}" })).toThrow(/Only \{\{name\}\}/);
  expect(() => w.write("once", { subject: " " })).toThrow(/subject/);
}, 20_000);

test("the AI writes from the business profile, sees no customer, and its own numbers are pointed out", async () => {
  const w = await world();
  w.add("Ana");
  saveBrain(w.ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "A soup shop.", facts: ["Open from 10:00", "Soups from 6 €"] });
  const asked: string[] = [];
  const server = await serve(likeOpenAi((req, res) => { asked.push(req.body); return cleverEnough()(req, res); }));
  later(server.close);
  await expect(w.f.write({ kind: "welcome", days: 0, wish: "" })).rejects.toThrow();
  w.llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  const l = await w.f.write({ kind: "welcome", days: 0, wish: "Mention the soup" });
  expect(l).toMatchObject({ subject: "Welcome to our table", verify: ["15"] });
  expect(l.text).toContain("Hello {{name}},");
  expect(l.cost).toBeGreaterThan(0);
  expect((await w.f.write({ kind: "welcome", days: 0, wish: "Give 15% off" })).verify).toEqual([]);
  expect((await w.f.write({ kind: "winback", days: 90, wish: "" })).subject).toContain("getting cold");
  expect(asked.join("\n")).not.toMatch(/ana@x|Ana/);
  expect(asked.join("\n")).toContain("Mention the soup");
  expect(w.f.view().followups).toEqual([]);
}, 20_000);

test("over the web: written, looked at, sent, and stopped", async () => {
  const s = site();
  await s.login();
  const box = await mailServer();
  later(box.close);
  await connectAccount(s.ctx, "email", { host: "127.0.0.1", port: String(box.port), from: "owner@shop.example", fromName: "Corner Kitchen", address: "1 Main St" });
  const letter = { kind: "welcome", subject: "Welcome", text: "Hello {{name}}", group: null, days: 0 };
  expect((await s.call("POST", "/api/followups", { ...letter, text: "" })).json).toEqual({ error: "Write the email first." });
  const { id } = (await s.call("POST", "/api/followups", letter)).json;
  await s.call("POST", "/api/contacts", { name: "Ana", greeting: "", email: "ana@x.example", phone: "", note: "", groups: [], agreed: true, how: "Fair", lastOrder: null });
  expect((await s.call("GET", "/api/followups/count")).json).toEqual({ people: 1, problem: null });
  const page = (await s.call("GET", "/api/followups")).json;
  expect(page).toMatchObject({ allowed: 1, daily: 300, sentToday: 0, stop: "reply", accounts: [{ address: "owner@shop.example" }], followups: [{ dueTotal: 1, on: true }] });
  expect(JSON.stringify(page)).not.toContain("127.0.0.1");
  expect((await s.call("POST", `/api/followups/${id}/send`, { check: "wrong" })).status).toBe(409);
  expect((await s.call("POST", `/api/followups/${id}/test`)).json).toEqual({ to: "owner@shop.example" });
  expect((await s.call("POST", `/api/followups/${id}/send`, { check: page.followups[0].check })).json).toEqual({ count: 1 });
  await expect.poll(() => box.letters.map((l) => l.to), { timeout: 10_000 }).toEqual(["owner@shop.example", "ana@x.example"]);
  expect((await s.call("PUT", "/api/followups/settings", { daily: 0 })).status).toBe(400);
  expect((await s.call("PUT", "/api/followups/settings", { daily: 50 })).json).toMatchObject({ daily: 50 });
  expect((await s.call("POST", `/api/followups/${id}/on`, { on: false })).json.followups[0].on).toBe(false);
  expect((await s.call("PUT", `/api/followups/${id}`, { ...letter, subject: "Hi" })).json.followups[0].subject).toBe("Hi");
  expect((await s.call("DELETE", `/api/followups/${id}`)).status).toBe(200);
  expect((await s.call("POST", `/api/followups/${id}/stop`)).json).toEqual({ count: 0 });
}, 30_000);

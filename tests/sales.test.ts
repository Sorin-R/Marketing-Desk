import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { toHtml } from "../src/server/connectors/wordpress.ts";
import { addPurchase, createContact, deleteContact, exportContacts, getContact, importContacts, purchasesOf, removePurchase, updateContact } from "../src/server/contacts.ts";
import { all, MIGRATIONS, one, openDb, run } from "../src/server/db.ts";
import { FollowUps } from "../src/server/followups.ts";
import { Llm } from "../src/server/llm/service.ts";
import { Online } from "../src/server/online.ts";
import { approvePost, createPost, deletePost, getPost, type PostInput, updatePost, withdrawPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { resultsForAi } from "../src/server/results.ts";
import { salesRows, salesView, saveSites, sources } from "../src/server/sales.ts";
import { lookBack } from "../src/server/week.ts";
import type { ContactInput } from "../src/shared/contacts.ts";
import { type Mark, markLinks, siteOf, withoutMark } from "../src/shared/links.ts";
import { currencyFor, type FoundInput, readMoney } from "../src/shared/sales.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { mailServer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;
const FB: Mark = { source: "facebook", medium: "social", campaign: "post-12" };
const Q = "utm_source=facebook&utm_medium=social&utm_campaign=post-12";
const mark = (text: string, sites = ["shop.example"]) => markLinks(text, sites, FB);

/* Links */

test("links to the own website get a mark, and nothing else in the text changes", () => {
  expect(mark("See https://shop.example/menu.")).toBe(`See https://shop.example/menu?${Q}.`);
  expect(mark("https://shop.example")).toBe(`https://shop.example?${Q}`);
  expect(mark("(https://www.shop.example/a_(b)) and more")).toBe(`(https://www.shop.example/a_(b)?${Q}) and more`);
  expect(mark("Go to https://shop.example/a?size=2&x=%C4%83#top, now!")).toBe(`Go to https://shop.example/a?size=2&x=%C4%83&${Q}#top, now!`);
  // Without https, some networks would no longer see a link behind the question mark.
  expect(mark("Order at shop.example!")).toBe(`Order at https://shop.example?${Q}!`);
  expect(mark("www.shop.example/menu\nblog.shop.example")).toBe(`https://www.shop.example/menu?${Q}\nhttps://blog.shop.example?${Q}`);
  expect(mark("HTTPS://Shop.Example/Menu")).toBe(`HTTPS://Shop.Example/Menu?${Q}`);
  expect(mark("[our menu](https://shop.example/menu) **https://shop.example/x**")).toBe(`[our menu](https://shop.example/menu?${Q}) **https://shop.example/x?${Q}**`);
  expect(mark("„https://shop.example/a” https://shop.example/b…")).toBe(`„https://shop.example/a?${Q}” https://shop.example/b?${Q}…`);
});

test("links to others, email addresses and links that have a mark already stay as they are", () => {
  for (const text of [
    "https://other.example/shop.example", "https://notshop.example", "https://shop.example.evil.example/x", "hello@shop.example", "mailto:hello@shop.example", "https://other.example/?to=https://shop.example/a",
    "https://shop.example/a?utm_source=paper", "https://shop.example@evil.example/", "Nothing here. Not even a link.Really", "@shop.example #shop.example",
  ]) expect(mark(text)).toBe(text);
  expect(mark("https://shop.example", [])).toBe("https://shop.example");
  // Twice is not twice.
  expect(mark(mark("https://shop.example/a"))).toBe(`https://shop.example/a?${Q}`);
  const umlaut = siteOf("https://bäcker.example/")!;
  expect(mark("https://bäcker.example/brot", [umlaut])).toBe(`https://bäcker.example/brot?${Q}`);
});

test("a very long text does not keep the app busy", () => {
  const start = performance.now();
  for (const text of ["a.".repeat(50_000), "https://".repeat(12_000), `https://shop.example/${"(".repeat(50_000)}`, "shop.example/(a".repeat(7_000), "-".repeat(100_000), "a-".repeat(50_000)]) mark(text);
  expect(performance.now() - start).toBeLessThan(3_000);
});

test("websites, amounts and currencies are read as people write them", () => {
  expect(["https://www.Shop.example/menu", " shop.example ", "shop.example/"].map(siteOf)).toEqual(["shop.example", "shop.example", "shop.example"]);
  expect(["", "shop", "a b.example", "me@shop.example", "127.0.0.1", "javascript:alert(1)"].map(siteOf)).toEqual([null, null, null, null, null, null]);
  expect(["25", "25.5", "12,50", "1,250", "1.250,50", "1,250.50", "£ 1 200", "20€", "1'000.05"].map(readMoney)).toEqual([2500, 2550, 1250, 125_000, 125_050, 125_050, 120_000, 2000, 100_005]);
  expect(["", " "].map(readMoney)).toEqual([null, null]);
  expect(["ten", "-5", "1,2,3", "0,500", "1.250.50", "12.3456", "99999999999"].map(readMoney)).toEqual(Array(7).fill(undefined));
  expect(["Europe/London", "Europe/Bucharest", "Europe/Berlin", "America/New_York"].map(currencyFor)).toEqual(["GBP", "RON", "EUR", "USD"]);
});

/* Posts */

const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
async function desk(text = "Soup today: https://shop.example/menu") {
  let n = 0;
  const net = fakeFetch((c) => (c.method === "GET" ? { name: "Shop", guild_id: "g" } : { id: `m${++n}`, channel_id: "c" }));
  const ctx = testApp({ fetch: net.fetch });
  const account = await connectAccount(ctx, "discord", { webhook: HOOK });
  const input = (more: Partial<PostInput> = {}): PostInput => ({ title: "", campaign: "", text, mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: null, ...more });
  const posted = () => net.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.json?.content]);
  const publish = async (more: Partial<PostInput> = {}) => { const p = createPost(ctx, input(more), "user", true); approvePost(ctx, p.id); await new Publisher(ctx).tick(); return getPost(ctx, p.id); };
  return { ctx, input, posted, publish, publisher: new Publisher(ctx) };
}
const marked = (id: number, network = "discord") => `Soup today: https://shop.example/menu?utm_source=${network}&utm_medium=social&utm_campaign=post-${id}`;

test("without a website in the settings, a post goes out as it was written", async () => {
  const w = await desk();
  const p = await w.publish();
  expect(p.targets[0]!.marked).toBeNull();
  expect(w.posted()).toEqual([["POST", "Soup today: https://shop.example/menu"]]);
});

test("the owner sees the marked link before saying yes, and exactly that goes out", async () => {
  const w = await desk();
  saveSites(w.ctx, ["shop.example"]);
  const p = createPost(w.ctx, w.input({ scheduledLocal: "2026-12-23T15:00" }), "user", true);
  expect(p.targets[0]!.marked).toBe(marked(p.id));
  // Looking at it writes nothing down yet.
  expect(one(w.ctx.db, "SELECT marked FROM post_targets")).toEqual({ marked: null });
  approvePost(w.ctx, p.id);
  // What is changed in the settings afterwards does not touch what was approved.
  saveSites(w.ctx, []);
  expect(getPost(w.ctx, p.id).targets[0]!.marked).toBe(marked(p.id));
  w.ctx.clock.now += 4 * 3_600_000;
  await w.publisher.tick();
  expect(w.posted()).toEqual([["POST", marked(p.id)]]);
  expect(getPost(w.ctx, p.id)).toMatchObject({ text: "Soup today: https://shop.example/menu", targets: [{ status: "sent", marked: marked(p.id) }] });
});

test("a post that was approved before keeps its approval and goes out without a mark", async () => {
  const w = await desk();
  const p = createPost(w.ctx, w.input({ scheduledLocal: "2026-12-23T15:00" }), "user", true);
  approvePost(w.ctx, p.id);
  saveSites(w.ctx, ["shop.example"]);
  expect(getPost(w.ctx, p.id).targets[0]!.marked).toBeNull();
  w.ctx.clock.now += 4 * 3_600_000;
  await w.publisher.tick();
  expect(w.posted()).toEqual([["POST", "Soup today: https://shop.example/menu"]]);
});

test("a text that somebody put into the database after the approval does not go out", async () => {
  const w = await desk();
  saveSites(w.ctx, ["shop.example"]);
  const p = createPost(w.ctx, w.input(), "user", true);
  approvePost(w.ctx, p.id);
  run(w.ctx.db, "UPDATE post_targets SET marked = 'Buy at evil.example'");
  await w.publisher.tick();
  expect(w.posted()).toEqual([]);
});

test("taking the approval back or editing also takes the mark back", async () => {
  const w = await desk();
  saveSites(w.ctx, ["shop.example"]);
  const p = createPost(w.ctx, w.input({ scheduledLocal: "2026-12-23T15:00" }), "user", true);
  const stored = () => one<{ marked: string | null }>(w.ctx.db, "SELECT marked FROM post_targets")!.marked;
  approvePost(w.ctx, p.id);
  expect(stored()).toBe(marked(p.id));
  withdrawPost(w.ctx, p.id);
  expect(stored()).toBeNull();
  approvePost(w.ctx, p.id);
  updatePost(w.ctx, p.id, w.input({ text: "No link any more" }), "user", true);
  expect(stored()).toBeNull();
  expect(getPost(w.ctx, p.id).targets[0]!.marked).toBeNull();
});

test("a changed text of an online post gets its mark again", async () => {
  const w = await desk();
  saveSites(w.ctx, ["shop.example"]);
  const p = await w.publish();
  const online = new Online(w.ctx);
  const change = async (text: string, hand = false) => { const now = await online.edit(p.id, [{ target: p.targets[0]!.id, title: "", text }], hand); return { text: now.targets[0]!.text ?? now.text, marked: now.targets[0]!.marked }; };
  expect(await change("New: https://shop.example/b")).toEqual({ text: "New: https://shop.example/b", marked: `New: https://shop.example/b?utm_source=discord&utm_medium=social&utm_campaign=post-${p.id}` });
  expect(await change("Closed today")).toEqual({ text: "Closed today", marked: null });
  expect(w.posted().slice(1)).toEqual([["PATCH", `New: https://shop.example/b?utm_source=discord&utm_medium=social&utm_campaign=post-${p.id}`], ["PATCH", "Closed today"]]);
  // Whoever changes it on the network copies the text without a mark.
  expect(await change("By hand: https://shop.example/c", true)).toEqual({ text: "By hand: https://shop.example/c", marked: null });
});

test("no mark where nobody can press a link, where it costs more, or where the text would get too long", async () => {
  const w = await desk();
  saveSites(w.ctx, ["shop.example"]);
  const view = (network: string, text: string) => createPost(w.ctx, w.input({ text, targets: [{ network, accountId: null }] }), "user", false).targets[0]!.marked;
  expect(view("instagram", "https://shop.example")).toBeNull();
  expect(view("tiktok", "https://shop.example")).toBeNull();
  expect(view("reddit", "https://shop.example")).toContain("utm_source=reddit");
  // Discord takes 2000 characters. The post fits, but not with a mark.
  const long = `${"a".repeat(1950)} https://shop.example`;
  const p = createPost(w.ctx, w.input({ text: long }), "user", true);
  expect(p.targets[0]).toMatchObject({ marked: null, problems: [] });
});

test("on the own website and in emails, a link is shown without its mark", () => {
  expect(withoutMark(`https://shop.example/a?${Q}`)).toBe("https://shop.example/a");
  expect(withoutMark(`https://shop.example/a?x=1&${Q}#top`)).toBe("https://shop.example/a?x=1#top");
  expect(withoutMark("https://shop.example/a?utm_source=paper")).toBe("https://shop.example/a?utm_source=paper");
  expect(toHtml(`See https://shop.example/a?${Q}.`)).toBe(`<p>See <a href="https://shop.example/a?${Q.replaceAll("&", "&amp;")}">https://shop.example/a</a>.</p>`);
});

test("follow-up emails carry the mark, and a change of the website asks the owner again", async () => {
  const ctx = testApp();
  const box = await mailServer();
  later(box.close);
  await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(box.port), from: "owner@shop.example", fromName: "Shop", address: "1 Main St" });
  const f = new FollowUps(ctx, new Llm(ctx));
  createContact(ctx, person({ email: "ana@x.example", agreed: true, how: "In the shop" }));
  const id = f.create({ kind: "once", subject: "Hi", text: "Hello {{name}}: https://shop.example/menu", group: null, days: 0 });
  const look = () => f.view().followups[0]!;
  const { check } = look();
  expect(look().marked).toBe(false);
  saveSites(ctx, ["shop.example"]);
  expect(look()).toMatchObject({ marked: true, example: { text: "Hello Ana Pop: https://shop.example/menu" } });
  expect(() => f.send(id, check)).toThrow(/Something changed/);
  f.send(id, look().check);
  await f.tick();
  const mail = box.letters[0]!.data.replace(/=\r?\n/g, "").replaceAll("=3D", "=");
  expect(mail).toContain(`https://shop.example/menu?utm_source=email&utm_medium=email&utm_campaign=email-${id}`);
  expect(mail).toContain(">https://shop.example/menu</a>");
}, 30_000);

/* People */

const person = (more: Partial<ContactInput> = {}): ContactInput => ({ name: "Ana Pop", greeting: "", email: "", phone: "", note: "", groups: [], agreed: false, how: "", lastOrder: null, ...more });
const via = (network: string, post: number | null = null): FoundInput => ({ way: "channel", network, post });

test("a contact remembers what brought them, also when the post is gone", async () => {
  const w = await desk("Pumpkin soup today");
  const p = await w.publish();
  const id = createContact(w.ctx, person({ found: via("discord", p.id) }));
  expect(getContact(w.ctx, id).found).toEqual({ way: "channel", network: "discord", networkName: "Discord", post: p.id, postName: "Pumpkin soup today" });
  // A form that knows nothing of it changes nothing.
  updateContact(w.ctx, id, person({ phone: "1" }));
  expect(getContact(w.ctx, id).found?.post).toBe(p.id);
  deletePost(w.ctx, p.id);
  expect(getContact(w.ctx, id).found).toMatchObject({ post: null, postName: "Pumpkin soup today" });
  updateContact(w.ctx, id, getContact(w.ctx, id));
  expect(getContact(w.ctx, id).found?.postName).toBe("Pumpkin soup today");
  updateContact(w.ctx, id, person({ found: via("discord") }));
  expect(getContact(w.ctx, id).found).toMatchObject({ post: null, postName: null });
  updateContact(w.ctx, id, person({ found: { way: "friend", network: "discord", post: 5 } }));
  expect(getContact(w.ctx, id).found).toEqual({ way: "friend", network: null, networkName: null, post: null, postName: null });
  updateContact(w.ctx, id, person({ found: null }));
  expect(getContact(w.ctx, id).found).toBeNull();
  expect(() => createContact(w.ctx, person({ found: { way: "channel", network: null, post: null } }))).toThrow(/Choose the network/);
  expect(() => createContact(w.ctx, person({ found: via("nowhere") }))).toThrow(/does not know this network/);
  expect(() => createContact(w.ctx, person({ found: via("discord", 999) }))).toThrow(/no longer in the app/);
  expect(() => createContact(w.ctx, person({ found: via("facebook", 999) }))).toThrow(/no longer in the app/);
});

test("purchases move the day of the last purchase, and a mistake can be taken back", () => {
  const ctx = testApp();
  const id = createContact(ctx, person({ lastOrder: "2026-10-01" }));
  const last = () => getContact(ctx, id).lastOrder;
  const buy = (day: string, amount: number | null = null) => { addPurchase(ctx, id, { day, amount }); return purchasesOf(ctx, id).find((p) => p.day === day)!.id; };
  expect(() => buy("2026-12-24")).toThrow(/future/);
  expect(() => buy("2026-02-30")).toThrow(/day of the purchase/);
  const a = buy("2026-12-01", 1250);
  const b = buy("2026-12-20");
  const early = buy("2026-09-01", 100);
  expect([last(), purchasesOf(ctx, id).map((p) => [p.day, p.amount])]).toEqual(["2026-12-20", [["2026-12-20", null], ["2026-12-01", 1250], ["2026-09-01", 100]]]);
  // A form cannot put the day before a purchase that is written down.
  updateContact(ctx, id, person({ lastOrder: "2026-11-01" }));
  expect(last()).toBe("2026-12-20");
  removePurchase(ctx, id, a);
  expect(last()).toBe("2026-12-20");
  removePurchase(ctx, id, b);
  expect(last()).toBe("2026-10-01");
  removePurchase(ctx, id, early);
  expect(last()).toBe("2026-10-01");
  expect(() => removePurchase(ctx, id, early)).toThrow(/no longer there/);
  // Two on one day: the first one stays when the second was a mistake.
  addPurchase(ctx, id, { day: "2026-12-22", amount: 1 });
  addPurchase(ctx, id, { day: "2026-12-22", amount: 2 });
  removePurchase(ctx, id, purchasesOf(ctx, id)[0]!.id);
  expect([last(), purchasesOf(ctx, id).map((p) => p.amount)]).toEqual(["2026-12-22", [1]]);
  removePurchase(ctx, id, purchasesOf(ctx, id)[0]!.id);
  expect(last()).toBe("2026-10-01");
  const other = createContact(ctx, person({ name: "Ben" }));
  addPurchase(ctx, other, { day: "2026-12-22", amount: 5 });
  expect(() => removePurchase(ctx, id, purchasesOf(ctx, other)[0]!.id)).toThrow(/no longer there/);
  deleteContact(ctx, other);
  expect(all(ctx.db, "SELECT 1 FROM purchases")).toEqual([]);
});

/** Two posts and six people. */
async function shop() {
  const w = await desk("Pumpkin soup today");
  const soup = await w.publish();
  const cake = await w.publish({ text: "Cake on Friday" });
  const add = (name: string, found: FoundInput | null, buys: [string, number | null][] = []) => { const id = createContact(w.ctx, person({ name, email: `${name.toLowerCase()}@secret.example`, found })); for (const [day, amount] of buys) addPurchase(w.ctx, id, { day, amount }); return id; };
  add("Anaxyz", via("discord", soup.id), [["2026-12-20", 1250], ["2026-12-22", 1000]]);
  add("Benxyz", via("discord", soup.id), [["2026-12-21", null]]);
  add("Cleoxyz", via("discord", cake.id));
  add("Danxyz", { way: "friend", network: null, post: null }, [["2026-12-01", 33_333]]);
  add("Evaxyz", null);
  return { ...w, soup, cake, add };
}

test("Metrics counts people and sales where each person first found the business", async () => {
  const w = await shop();
  const short = (days: number) => salesRows(w.ctx, days).map((r) => [r.found.postName ?? r.found.networkName ?? r.found.way, r.people, r.bought, r.amount]);
  expect(short(30)).toEqual([["Pumpkin soup today", 2, 2, 2250], ["friend", 1, 1, 33_333], ["Cake on Friday", 1, 0, null]]);
  expect(salesView(w.ctx, 30)).toMatchObject({ days: 30, currency: "USD", sites: [], people: 5, bought: 3, amount: 35_583, unknown: 1, rows: [{ sentLocal: "2026-12-23T12:00" }, {}, {}] });
  // Forty days later, only what was bought in the time counts, and nobody is new.
  w.ctx.clock.now += 40 * DAY;
  expect(short(30)).toEqual([]);
  const ana = one<{ id: number }>(w.ctx.db, "SELECT id FROM contacts WHERE name = 'Anaxyz'")!.id;
  addPurchase(w.ctx, ana, { day: "2027-02-01", amount: 500 });
  expect(short(30)).toEqual([["Pumpkin soup today", 0, 1, 500]]);
  expect(salesView(w.ctx, 30)).toMatchObject({ people: 0, bought: 1, amount: 500, unknown: 0 });
  // A post that is deleted here keeps its line.
  deletePost(w.ctx, w.soup.id);
  expect(short(30)).toEqual([["Pumpkin soup today", 0, 1, 500]]);
  expect(sources(w.ctx)).toEqual({ networks: [{ id: "discord", name: "Discord" }], posts: [{ id: w.cake.id, network: "discord", name: "Cake on Friday", local: "2026-12-23T12:00" }] });
});

test("people from a file are not asked how they found the business", () => {
  const ctx = testApp();
  importContacts(ctx, "Name,Email\nAna,ana@x.example", { columns: ["name", "email"], header: true, order: "dmy", agreed: "none", how: "", isNew: false, group: "" });
  expect(salesView(ctx, 30)).toMatchObject({ people: 1, unknown: 0, rows: [], amount: null });
  expect(exportContacts(ctx).split("\r\n")[0]).toContain("How they found you");
});

test("the Weekly plan and the chat learn which posts brought customers, and nothing about who they are", async () => {
  const w = await shop();
  const { findings } = lookBack(w.ctx);
  expect(findings.filter((f) => /brought/.test(f.text))).toEqual([
    { id: "g1", good: true, postId: w.soup.id, text: "“Pumpkin soup today” on Discord brought 2 customers who bought and 2 new contacts in the last 90 days." },
    { id: "g2", good: true, postId: w.cake.id, text: "“Cake on Friday” on Discord brought 1 new contact in the last 90 days." },
  ]);
  const told = JSON.stringify([findings, resultsForAi(w.ctx, 30)]);
  expect(resultsForAi(w.ctx, 30)).toMatchObject({ customers: [{ found_us_through: "Discord", post_id: w.soup.id, new_contacts: 2, contacts_who_bought: 2 }, { found_us_through: "Somebody told them about us" }, {}] });
  expect(told).not.toMatch(/xyz|secret|2250|22\.5|33333|333\.33/);
});

test("the older contacts from the Inbox are known to come from their network", () => {
  // The data of the version before this one.
  const file = path.join(testApp().env.dataDir, "old.db");
  const before = MIGRATIONS.findIndex((m) => m.includes("CREATE TABLE purchases"));
  const old = new DatabaseSync(file);
  // Without this, a computer with a slow disk needs many seconds for all the steps.
  old.exec("PRAGMA synchronous = OFF");
  for (const m of MIGRATIONS.slice(0, before)) old.exec(m);
  old.exec(`PRAGMA user_version = ${before}`);
  const add = old.prepare("INSERT INTO contacts (name, greeting, phone, note, search, way, network, created_at, updated_at) VALUES (?, '', '', '', '', ?, ?, 1, 1)");
  add.run("A", "inbox", "facebook");
  add.run("B", "hand", null);
  old.close();
  const db = openDb(file);
  later(() => db.close());
  expect(all(db, "SELECT name, found, found_network, found_post, found_name FROM contacts ORDER BY id")).toEqual([
    { name: "A", found: "channel", found_network: "facebook", found_post: null, found_name: null }, { name: "B", found: null, found_network: null, found_post: null, found_name: null },
  ]);
});

test("the screens reach all of it, and mistakes get a clear answer", async () => {
  const s = site();
  expect((await s.call("GET", "/api/sales")).status).toBe(401);
  await s.login();
  expect((await s.call("GET", "/api/sales?days=5")).json).toMatchObject({ days: 90, currency: "RON", sites: [], rows: [] });
  expect(await s.call("PUT", "/api/sales/settings", { sites: ["my shop"] })).toMatchObject({ status: 400, json: { error: expect.stringContaining("not a website address") } });
  expect((await s.call("PUT", "/api/sales/settings", { currency: "XXQ" })).status).toBe(400);
  expect((await s.call("PUT", "/api/sales/settings", { sites: ["https://www.Shop.example/", "shop.example"], currency: "GBP" })).status).toBe(200);
  expect((await s.call("GET", "/api/sales?days=30")).json).toMatchObject({ days: 30, currency: "GBP", sites: ["shop.example"] });
  const { json: { contact: made } } = await s.call("POST", "/api/contacts", person({ found: { way: "search", network: null, post: null } }));
  expect(made).toMatchObject({ found: { way: "search" } });
  expect((await s.call("POST", `/api/contacts/${made.id}/purchases`, { day: "2026-12-23", amount: 12.5 })).status).toBe(400);
  expect((await s.call("POST", `/api/contacts/${made.id}/purchases`, { day: "2026-12-23", amount: -5 })).status).toBe(400);
  const { json: bought } = await s.call("POST", `/api/contacts/${made.id}/purchases`, { day: "2026-12-23", amount: 1250 });
  expect(bought).toMatchObject({ contact: { lastOrder: "2026-12-23" }, purchases: [{ day: "2026-12-23", amount: 1250 }] });
  expect((await s.call("DELETE", `/api/contacts/${made.id}/purchases/${bought.purchases[0].id}`)).json).toMatchObject({ contact: { lastOrder: null }, purchases: [] });
  expect((await s.call("DELETE", `/api/contacts/${made.id}/purchases/77`)).status).toBe(404);
  expect((await s.call("GET", "/api/sales/sources")).json).toEqual({ networks: [], posts: [], currency: "GBP" });
});

import { expect, test } from "vitest";
import { connectAccount, removeAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { createContact, findContacts, getContact } from "../src/server/contacts.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { addOptOut, isOptedOut } from "../src/server/optouts.ts";
import { savePlace } from "../src/server/place.ts";
import { inkOn } from "../src/server/signup.ts";
import { FORM_WORDS, firstWords, WORD_LENGTH } from "../src/shared/signup.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later } from "./helpers/app.ts";
import { likeOpenAi, mailServer, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;
const ONLINE = { APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" };

async function world(o: { env?: Record<string, string>; mail?: boolean; refuse?: string[]; dieAfter?: number } = {}) {
  const s = site(o.env ?? ONLINE);
  const box = await mailServer(o.refuse, o.dieAfter);
  later(box.close);
  const run1 = s.desk.first(), { ctx, signUps } = run1;
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner <Kitchen>", summary: "A soup shop." });
  const account = o.mail === false ? 0 : (await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(box.port), from: "owner@shop.example", fromName: "Corner Kitchen", address: "1 Main St" })).id;
  let who = 0;
  /** Like a browser of somebody who has nothing to do with the app. */
  const visit = async (path: string, fields?: Record<string, string>, more: Record<string, string> = {}, without = "") => {
    const r = await s.app.request(`https://desk.example.com${path}`, {
      method: fields ? "POST" : "GET", body: fields && new URLSearchParams(fields),
      headers: Object.fromEntries(Object.entries({ host: "desk.example.com", "x-forwarded-for": `203.0.113.${++who % 250}`, ...(fields && { origin: "https://desk.example.com", "content-type": "application/x-www-form-urlencoded" }), ...more }).filter(([name]) => name !== without)),
    });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  const key = () => signUps.view().link!.split("/").at(-1)!;
  const join = async (email: string, name = "", more: Record<string, string> = {}, headers: Record<string, string> = {}) => { const r = await visit(`/join/${key()}`, { email, name, ...more }, headers); await signUps.idle(); return r; };
  const link = (n = -1) => /https:\/\/desk\.example\.com(\/join\/yes\/[\w-]+)/.exec(box.letters.at(n)!.data.replace(/=\n/g, ""))![1]!;
  return { ...s, ctx, signUps, box, account, visit, join, link, key };
}

test("somebody is in the contacts only after the button behind the link in the email", async () => {
  const { ctx, clock, signUps, box, visit, join, link, key } = await world();
  signUps.switch(true);
  const page = await visit(`/join/${key()}`);
  expect(page.status).toBe(200);
  expect(page.text).toContain("News from Corner &lt;Kitchen&gt;");
  expect(page.text).toContain('<html lang="en">');
  const sent = await join("Ana@X.example ", "Ana");
  expect(sent.text).toContain("One more step");
  expect(box.letters).toMatchObject([{ to: "ana@x.example" }]);
  const { data } = box.letters[0]!;
  expect(data).toMatch(/^Subject: Please confirm/m);
  expect(data).toContain("1 Main St");
  // A stranger's name could be advertising, so it is not in the email.
  expect(data).not.toMatch(/\bAna\b/);
  expect(findContacts(ctx, { limit: 9 }).total).toBe(0);
  // A mail program that opens the link by itself confirms nothing.
  expect((await visit(link())).text).toContain("Yes, sign me up");
  expect(findContacts(ctx, { limit: 9 }).total).toBe(0);
  clock.now += 3_600_000;
  expect((await visit(link(), {})).text).toContain("You are on the list");
  const { id } = one<{ id: number }>(ctx.db, "SELECT id FROM contacts")!;
  expect(getContact(ctx, id)).toMatchObject({ name: "Ana", email: "ana@x.example", groups: ["Newsletter"], way: "form", agreedLocal: expect.any(String), how: expect.stringMatching(/^Form on 2026-12-23 12:00, confirmed by email on 2026-12-23 13:00: “Yes, I would like to get news/) });
  expect(signUps.view()).toMatchObject({ confirmed: 1, waiting: 0 });
  expect(all(ctx.db, "SELECT address, name, words FROM signups")).toEqual([{ address: "", name: "", words: "" }]);
  // Once more is no problem.
  expect((await visit(link(), {})).text).toContain("You are on the list");
  expect(all(ctx.db, "SELECT actor FROM audit WHERE action = 'signup.confirmed'")).toEqual([{ actor: "reader" }]);
}, 30_000);

test("the page says the same to everybody, and one address gets few emails", async () => {
  const { ctx, clock, signUps, box, join } = await world();
  signUps.switch(true);
  createContact(ctx, { name: "Ben", greeting: "", email: "ben@x.example", phone: "", note: "", groups: [], agreed: true, how: "In the shop", lastOrder: null });
  const answers = [await join("ben@x.example"), await join("new@x.example"), await join("new@x.example"), await join("robot@x.example", "", { website: "http://spam.example" })];
  expect(new Set(answers.map((a) => a.status + a.text)).size).toBe(1);
  expect(box.letters.map((l) => l.to)).toEqual(["ben@x.example", "new@x.example"]);
  for (let i = 0; i < 5; i++) { clock.now += DAY + 1; await join("new@x.example"); }
  expect(box.letters.filter((l) => l.to === "new@x.example")).toHaveLength(3);
  const wrong = await join("no-address", '"><script>');
  expect([wrong.status, wrong.text.includes("Please check the email address"), wrong.text.includes("<script>")]).toEqual([400, true, false]);
}, 30_000);

test("one connection cannot fill in the form again and again, and a day has an end", async () => {
  const { ctx, signUps, box, join } = await world();
  signUps.switch(true);
  for (let i = 0; i < 12; i++) await join(`p${i}@x.example`, "", {}, { "x-forwarded-for": "198.51.100.7" });
  await signUps.tick(); await signUps.tick();
  expect(box.letters).toHaveLength(10);
  for (let i = 0; i < 190; i++) run(ctx.db, "INSERT INTO signups (address, name, words, token, state, at) VALUES (?, '', '', ?, 'sent', ?)", `q${i}@x.example`, `t${i}`, ctx.now());
  await join("late@x.example");
  expect(box.letters).toHaveLength(10);
  expect(signUps.view().problem).toMatch(/More than 200/);
}, 30_000);

test("an old link does nothing, and what was not confirmed is deleted", async () => {
  const { ctx, clock, signUps, visit, join, link } = await world();
  signUps.switch(true);
  await join("ana@x.example", "Ana");
  clock.now += 7 * DAY + 1;
  expect((await visit(link())).status).toBe(410);
  expect((await visit(link(), {})).text).toContain("no longer works");
  expect(findContacts(ctx, { limit: 9 }).total).toBe(0);
  await signUps.tick();
  expect(all(ctx.db, "SELECT * FROM signups")).toEqual([]);
  expect((await visit(link())).status).toBe(404);
}, 30_000);

test("somebody who is known stays as the owner wrote them, and a stop from before ends", async () => {
  const { ctx, signUps, visit, join, link } = await world();
  signUps.switch(true);
  const id = createContact(ctx, { name: "Benjamin", greeting: "Ben", email: "ben@x.example", phone: "123", note: "Likes rye", groups: ["Shop"], agreed: false, how: "", lastOrder: null });
  addOptOut(ctx, "ben@x.example", "person");
  await join("ben@x.example", "Benny");
  expect(isOptedOut(ctx, "ben@x.example")).toBe(true);
  await visit(link(), {});
  expect(getContact(ctx, id)).toMatchObject({ name: "Benjamin", greeting: "Ben", note: "Likes rye", phone: "123", agreedLocal: expect.any(String) });
  expect(getContact(ctx, id).groups.sort()).toEqual(["Newsletter", "Shop"]);
  expect(isOptedOut(ctx, "ben@x.example")).toBe(false);
}, 30_000);

test("the form may stand on another website, the page behind the link may not", async () => {
  const { signUps, visit, join, link, key } = await world();
  signUps.switch(true);
  const form = await visit(`/join/${key()}?in=page`);
  expect(form.headers.get("x-frame-options")).toBeNull();
  expect(form.headers.get("content-security-policy")).toMatch(/default-src 'none'.*frame-ancestors \*/);
  expect(form.headers.get("referrer-policy")).toBe("same-origin");
  expect(signUps.view().code).toContain(`<iframe src="https://desk.example.com/join/${key()}?in=page"`);
  await join("ana@x.example");
  const last = await visit(link());
  expect(last.headers.get("x-frame-options")).not.toBeNull();
  expect(last.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  // Another website cannot send the form or press the button.
  for (const to of [`/join/${key()}`, link()]) {
    expect((await visit(to, { email: "x@x.example" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await visit(to, { email: "x@x.example" }, { origin: "null", "sec-fetch-site": "cross-site" })).status).toBe(403);
  }
  expect((await visit(link(), {}, { origin: "null", "sec-fetch-site": "same-origin" })).text).toContain("You are on the list");
  // All other pages stay closed for frames.
  expect((await visit("/")).headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
}, 30_000);

test("the button in “stop these emails” works in a browser, which says “null” there", async () => {
  const { ctx, visit } = await world();
  run(ctx.db, "INSERT INTO stop_links (token, address) VALUES ('tok', 'ana@x.example')");
  expect((await visit("/unsubscribe/tok", {}, { origin: "null", "sec-fetch-site": "cross-site" })).status).toBe(403);
  expect((await visit("/unsubscribe/tok", {}, { origin: "null", "sec-fetch-site": "same-origin" })).text).toContain("Done");
  expect(isOptedOut(ctx, "ana@x.example")).toBe(true);
});

test("without a server or a mail account it cannot be opened", async () => {
  const home = await world({ env: {} });
  expect(() => home.signUps.switch(true)).toThrow(/needs your server/);
  expect(home.signUps.view()).toMatchObject({ on: false, online: false, link: null, code: null });
  const poor = await world({ mail: false });
  expect(() => poor.signUps.switch(true)).toThrow(/Connect the email account/);
  expect((await poor.visit("/join/whatever")).status).toBe(404);
  expect((await poor.visit("/join/")).status).not.toBe(500);
});

test("emails wait while everything is stopped, and a copy that rests takes nobody", async () => {
  const { ctx, hub, signUps, box, visit, join, key } = await world();
  signUps.switch(true);
  saveSettings(ctx, { paused: true });
  expect((await join("ana@x.example")).status).toBe(200);
  expect([box.letters.length, signUps.view().waiting]).toEqual([0, 1]);
  saveSettings(ctx, { paused: false });
  await signUps.tick();
  expect(box.letters).toHaveLength(1);
  savePlace(hub, { at: "home", id: "x", name: "PC", since: 1 });
  expect((await visit(`/join/${key()}`)).status).toBe(503);
  expect((await visit(`/join/${key()}`, { email: "b@x.example" })).status).toBe(503);
  savePlace(hub, { at: "here" });
  signUps.switch(false);
  const old = key();
  expect((await visit(`/join/${old}`)).status).toBe(404);
  // The same address again, so that the code on the website keeps working.
  signUps.switch(true);
  expect(key()).toBe(old);
}, 30_000);

test("a wrong address ends, a broken connection is never repeated, and a lost account waits", async () => {
  const bad = await world({ refuse: ["gone@x.example"] });
  bad.signUps.switch(true);
  await bad.join("gone@x.example");
  expect(bad.signUps.view()).toMatchObject({ failed: 1, waiting: 0 });
  removeAccount(bad.ctx, bad.account);
  await bad.join("ana@x.example");
  expect(bad.signUps.view()).toMatchObject({ waiting: 1, problem: expect.stringMatching(/No mail account/) });
  const cut = await world({ dieAfter: 0 });
  cut.signUps.switch(true);
  await cut.join("ana@x.example");
  cut.clock.now += DAY;
  await cut.signUps.tick();
  expect(one(cut.ctx.db, "SELECT state, attempts FROM signups")).toEqual({ state: "unknown", attempts: 1 });
}, 30_000);

test("each business has its own form and its own people", async () => {
  const w = await world();
  w.signUps.switch(true);
  await w.login();
  w.desk.add({ name: "Second" });
  const other = w.desk.each().find((r) => r.ctx.business !== w.ctx.business)!;
  expect(other.signUps.view()).toMatchObject({ on: false, link: null });
  await w.join("ana@x.example");
  await w.visit(w.link(), {});
  expect([findContacts(w.ctx, { limit: 9 }).total, findContacts(other.ctx, { limit: 9 }).total]).toEqual([1, 0]);
}, 30_000);

test("the owner changes the words, and the AI can write them in another language", async () => {
  const { ctx, call, desk, visit } = await world();
  const r = desk.first(), { signUps, llm } = r;
  const first = firstWords("Corner Kitchen");
  for (const w of FORM_WORDS) expect(first[w].length, w).toBeLessThanOrEqual(WORD_LENGTH[w]);
  const form = signUps.form();
  signUps.change({ ...form, color: "#ffee00", privacy: "https://shop.example/privacy?a=1&b=2", askName: false, group: "", words: { ...form.words, heading: "Hallo & Willkommen" } });
  signUps.switch(true);
  const page = await visit(`/join/${signUps.view().link!.split("/").at(-1)}`);
  expect(page.text).toContain("Hallo &amp; Willkommen");
  expect(page.text).toContain('href="https://shop.example/privacy?a=1&amp;b=2"');
  expect(page.text).toContain("background:#ffee00;color:#000000");
  expect(page.text).not.toContain('name="name"');
  expect([inkOn("#ffffff"), inkOn("#000000"), inkOn("#1f6feb")]).toEqual(["#000000", "#ffffff", "#ffffff"]);
  const server = await serve(likeOpenAi((_req, res) => streamAnswer(res, { text: JSON.stringify({ lang: "de", words: { ...first, button: "", heading: "Neues von der Corner Kitchen, 25 Rezepte" } }) })));
  later(server.close);
  llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  const made = await signUps.write("German");
  expect(made).toMatchObject({ lang: "de", verify: ["25"], cost: expect.any(Number), words: { heading: "Neues von der Corner Kitchen, 25 Rezepte", button: "Sign up" } });
  // It is only a suggestion.
  expect(signUps.form().words.heading).toBe("Hallo & Willkommen");
  expect((await call("GET", "/api/signup")).status).toBe(401);
  void ctx;
});

test("the addresses for the page", async () => {
  const { call, login } = site();
  await login();
  const { json } = await call("GET", "/api/signup");
  expect(json).toMatchObject({ on: false, online: false, hasMail: false, form: { group: "Newsletter", askName: true } });
  expect((await call("PUT", "/api/signup", { ...json.form, privacy: "javascript:alert(1)" })).status).toBe(400);
  expect((await call("PUT", "/api/signup", { ...json.form, color: "red;}" })).status).toBe(400);
  expect((await call("PUT", "/api/signup", { ...json.form, group: "Friends" })).json.form.group).toBe("Friends");
  expect((await call("PUT", "/api/signup/on", { on: true })).status).toBe(409);
  const page = await call("GET", "/api/signup/preview");
  expect([page.status, page.headers.get("content-type")]).toEqual([200, expect.stringContaining("text/html")]);
});

test("a new person is due for the welcome email, and mail programs can stop it with their own button", async () => {
  const { ctx, desk, signUps, visit, join, link } = await world();
  signUps.switch(true);
  const { followups } = desk.first(), id = followups.create({ kind: "welcome", subject: "Hi {{name}}", text: "Hello {{name}},\n\ncome by.", group: "Newsletter", days: 0 });
  const due = () => followups.view().followups.find((f) => f.id === id)!.due.map((p) => p.email);
  await join("ana@x.example", "Ana");
  expect(due()).toEqual([]);
  await visit(link(), {});
  expect(due()).toEqual(["ana@x.example"]);
  // A mail provider sends no word about where it comes from.
  run(ctx.db, "INSERT INTO stop_links (token, address) VALUES ('tok', 'ana@x.example')");
  const r = await visit("/unsubscribe/tok", { "List-Unsubscribe": "One-Click" }, {}, "origin");
  expect(r.status).toBe(200);
  expect(isOptedOut(ctx, "ana@x.example")).toBe(true);
  expect(due()).toEqual([]);
}, 30_000);

test("the whole sentence that somebody agreed to is kept", async () => {
  const { ctx, signUps, visit, join, link } = await world();
  const form = signUps.form(), consent = `Yes, ${"news and offers, ".repeat(40)}`.slice(0, WORD_LENGTH.consent - 4).trim() + " end";
  signUps.change({ ...form, words: { ...form.words, consent } });
  signUps.switch(true);
  await join("ana@x.example");
  await visit(link(), {});
  expect(one<{ agreed_how: string }>(ctx.db, "SELECT agreed_how FROM contacts")!.agreed_how).toContain(consent);
}, 30_000);

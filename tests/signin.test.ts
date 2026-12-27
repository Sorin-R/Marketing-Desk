import { expect, test } from "vitest";
import { accountCredentials, connectAccount, freshCredentials, getAccount, listAccounts, recheckAccount } from "../src/server/accounts.ts";
import { connector, connectorInfo } from "../src/server/connectors/index.ts";
import { all, one, run } from "../src/server/db.ts";
import { Keys } from "../src/server/keys.ts";
import { testApp } from "./helpers/app.ts";
import { APP, fakeNetworks, type Name } from "./helpers/fake-signin.ts";
import { ANSWERS, DAY, HOUR, world } from "./helpers/signin.ts";
import { site } from "./helpers/site.ts";

const NAMES: Name[] = ["pinterest", "youtube", "tiktok", "x"];
const LABEL: Record<Name, string> = { pinterest: "@cornerkitchen · Soups", youtube: "Corner Kitchen", tiktok: "Corner Kitchen · to the inbox", x: "@cornerkitchen" };

test.each(NAMES)("%s: signing in on the network's page, and nothing secret comes out", async (name) => {
  const { ctx, net, signIns, visit } = world();
  const { ticket, address, view } = await visit(name);
  expect(address).not.toContain(APP.secret);
  expect(view).toMatchObject({ stage: "asking", who: expect.stringMatching(/corner ?kitchen/i) });
  expect(JSON.stringify(view)).not.toMatch(/-key-|-renewal-|appSecret/);
  expect(listAccounts(ctx)).toEqual([]);
  const { stage, account } = await signIns.answer(ticket, ANSWERS[name]);
  expect({ stage, account }).toMatchObject({ stage: "done", account: { label: LABEL[name], network: name, status: "ok" } });
  expect(accountCredentials(ctx, account!.id)).toMatchObject({ ...APP, token: expect.stringContaining(`${name}-key-`), refresh: expect.stringContaining(`${name}-renewal-`) });
  const stored = JSON.stringify([all(ctx.db, "SELECT * FROM accounts"), all(ctx.db, "SELECT * FROM audit"), listAccounts(ctx), net.log]);
  expect(stored).not.toMatch(/-key-\d|-renewal-\d|appSecret/);
  expect(net.posts[name]).toEqual([]);
  // The same person again: the account keeps its place, the two keys need not be typed, and the old answers are chosen.
  const again = await visit(name, {}, { id: "", secret: "" });
  expect(again.view.fields!.filter((f) => ANSWERS[name][f.key]).map((f) => f.value)).toEqual(Object.values(ANSWERS[name]));
  expect((await signIns.answer(again.ticket, ANSWERS[name])).account!.id).toBe(account!.id);
  expect(listAccounts(ctx)).toHaveLength(1);
});

test("a stranger's or an old return is refused, and each return works once", async () => {
  const { ctx, net, signIns, visit } = world();
  const { ticket, address } = signIns.start("x", APP);
  const back = new URL(net.allow(address));
  const other = new URLSearchParams(back.searchParams);
  other.set("state", "guessed");
  await expect(signIns.returned("x", other)).rejects.toThrow(/started somewhere else/);
  await expect(signIns.returned("youtube", back.searchParams)).rejects.toThrow(/started somewhere else/);
  expect(signIns.look(ticket).stage).toBe("waiting");
  await signIns.returned("x", back.searchParams);
  const asked = net.log.length;
  await signIns.returned("x", back.searchParams);
  expect(net.log).toHaveLength(asked);
  await signIns.answer(ticket, ANSWERS.x);
  await expect(signIns.answer(ticket, ANSWERS.x)).rejects.toThrow(/not waiting/);

  const late = signIns.start("x", APP);
  ctx.clock.now += 31 * 60_000;
  expect(() => signIns.look(late.ticket)).toThrow(/longer than 30 minutes/);
  await expect(signIns.returned("x", new URL(net.allow(late.address)).searchParams)).rejects.toThrow(/start it again/);
  expect((await visit("x", { no: true })).view).toMatchObject({ stage: "failed", error: "You did not allow it on the page of X. Start again when you want to." });
  // A wrong secret is noticed only at the very end, and is said clearly.
  expect((await visit("youtube", {}, { id: APP.id, secret: "wrongSecret" })).view.error).toBe("Google does not accept the two keys of your app. Copy both again. Google said: The client is not known.");
  net.onRequest = (_, path) => (path === "/v5/oauth/token" ? Response.json({ code: 12, message: "Something went wrong on our end." }, { status: 500 }) : undefined);
  expect((await visit("pinterest")).view.error).toMatch(/Pinterest has a problem on its side.*copy the two keys/);
  net.onRequest = () => undefined;
  expect(() => signIns.start("x", { id: "", secret: "" })).not.toThrow();
  expect(() => signIns.start("tiktok", { id: "", secret: "" })).toThrow("Fill in: Client key.");
  expect(() => signIns.start("bluesky", {})).toThrow(/needs no sign-in/);
  await expect(connectAccount(ctx, "x", APP)).rejects.toThrow(/sign-in on its own page/);
});

test("the address of the last page can be pasted, when the browser could not open it", async () => {
  const { net, signIns } = world();
  const { ticket, address } = signIns.start("tiktok", APP);
  await expect(signIns.paste(ticket, "https://www.tiktok.com/")).rejects.toThrow(/not the address of the last page/);
  await expect(signIns.paste(ticket, "http://127.0.0.1:4600/connect/tiktok?code=a&state=b")).rejects.toThrow(/another sign-in/);
  expect(await signIns.paste(ticket, ` ${net.allow(address)} `)).toMatchObject({ stage: "asking" });
});

test("the return address is what each network accepts, on a computer and on a server", () => {
  const backs = (env: Record<string, string>) => Object.fromEntries(connectorInfo(testApp({ env })).filter((c) => c.back).map((c) => [c.network, c.back]));
  expect(backs({ PORT: "4700" })).toEqual({ "google-business": "http://127.0.0.1:4700/connect/google-business", pinterest: "http://localhost:4700/connect/pinterest", youtube: "http://127.0.0.1:4700/connect/youtube", tiktok: "http://127.0.0.1:4700/connect/tiktok", x: "http://127.0.0.1:4700/connect/x" });
  expect(backs({ APP_MODE: "server", PUBLIC_URL: "https://desk.example.com" })).toMatchObject({ pinterest: "https://desk.example.com/connect/pinterest", x: "https://desk.example.com/connect/x", youtube: "http://127.0.0.1:4600/connect/youtube", tiktok: "http://127.0.0.1:4600/connect/tiktok" });
});

test("over the web: the return needs no login, everything else does", async () => {
  const net = fakeNetworks();
  const { ctx, app, call, login, forget } = site({}, net.fetch);
  net.now = () => ctx.clock.now;
  await login();
  const { json: open } = await call("POST", "/api/signin", { network: "youtube", fields: APP });
  expect((await call("GET", `/api/signin/${open.ticket}`)).json).toEqual({ ticket: open.ticket, stage: "waiting" });
  const back = new URL(net.allow(open.address));
  // The browser comes from Google and sends no cookie along.
  const visit = (search: string) => app.request(`http://127.0.0.1:4600${back.pathname}${search}`, { headers: { host: "127.0.0.1:4600", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" } });
  const evil = await visit("?state=x&code=%3Cscript%3E");
  expect(evil.status).toBe(400);
  const page = await visit(back.search);
  expect(page.status).toBe(200);
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(await page.text()).toMatch(/You are signed in[\s\S]*One question is left/);
  const { json: asking } = await call("GET", `/api/signin/${open.ticket}`);
  expect(asking).toMatchObject({ stage: "asking", who: "Corner Kitchen" });
  expect((await call("POST", `/api/signin/${open.ticket}/answers`, { fields: { privacy: "public" } })).json.error).toBe("Answer this first: Are your videos made for children?");
  expect((await call("POST", `/api/signin/${open.ticket}/answers`, { fields: { privacy: "everyone", kids: "no" } })).json.error).toMatch(/Choose again/);
  expect((await call("POST", `/api/signin/${open.ticket}/answers`, { fields: ANSWERS.youtube })).json).toMatchObject({ stage: "done", account: { label: "Corner Kitchen" } });
  // What a network says is shown as text, never as part of the page.
  const { json: second } = await call("POST", "/api/signin", { network: "x", fields: APP });
  const state = new URL(second.address).searchParams.get("state");
  const failed = await (await app.request(`http://127.0.0.1:4600/connect/x?state=${state}&error=server_error&error_description=${encodeURIComponent("<img src=x>")}`, { headers: { host: "127.0.0.1:4600" } })).text();
  expect(failed).toContain("&#60;img src=x&#62;");
  expect(failed).not.toContain("<img");
  forget();
  for (const [method, path] of [["POST", "/api/signin"], ["GET", `/api/signin/${open.ticket}`], ["POST", `/api/signin/${open.ticket}/address`], ["POST", `/api/signin/${open.ticket}/answers`]] as const) expect((await call(method, path, method === "POST" ? {} : undefined)).status, path).toBe(401);
});

test("short keys are renewed at the moment of use, once for everybody who waits", async () => {
  const { ctx, net, connect } = world();
  const { id } = await connect("tiktok");
  const first = await freshCredentials(ctx, id);
  expect(net.renewed).toBe(0);
  ctx.clock.now += 1.8 * HOUR;
  // TikTok takes each renewal key only once. Two at the same time would throw the user out.
  const [a, b] = await Promise.all([freshCredentials(ctx, id), freshCredentials(ctx, id)]);
  expect(net.renewed).toBe(1);
  expect(a).toEqual(b);
  expect(a.token).not.toBe(first.token);
  expect(a).toMatchObject({ how: "inbox", user: "open-id-soup", ends: String(ctx.clock.now + 2 * HOUR), until: String(ctx.clock.now + 180 * DAY) });
  expect(accountCredentials(ctx, id)).toEqual(a);
  ctx.clock.now += 5 * HOUR;
  expect(await recheckAccount(ctx, id)).toMatchObject({ status: "ok" });
  expect(net.renewed).toBe(2);
});

test("a channel that nobody uses stays signed in, and a lost sign-in is said", async () => {
  const { ctx, net, connect } = world();
  for (const n of NAMES) await connect(n);
  const keys = new Keys(ctx);
  await keys.tick();
  expect(net.renewed).toBe(0);
  for (let day = 0; day < 200; day += 2) {
    ctx.clock.now += 2 * DAY;
    await keys.tick();
  }
  expect(listAccounts(ctx).map((a) => [a.status, a.lastError])).toEqual(NAMES.map(() => ["ok", null]));
  // About once a week, not every day.
  expect(net.renewed).toBeLessThan(4 * 32);
  expect(net.renewed).toBeGreaterThan(4 * 20);
  expect(net.posts).toEqual({ pinterest: [], youtube: [], tiktok: [], x: [] });

  // Somebody took the right away at the network.
  const { id } = listAccounts(ctx).find((a) => a.network === "x")!;
  const row = one<{ credentials: string }>(ctx.db, "SELECT credentials FROM accounts WHERE id = ?", id)!;
  run(ctx.db, "UPDATE accounts SET credentials = ? WHERE id = ?", ctx.vault.encryptJson({ ...ctx.vault.decryptJson<Record<string, string>>(row.credentials), refresh: "gone" }), id);
  ctx.clock.now += 8 * DAY;
  await keys.tick();
  expect(getAccount(ctx, id)).toMatchObject({ status: "error", lastError: expect.stringMatching(/X no longer accepts the saved sign-in.*Connect again/) });
  expect(connector(ctx, "x")!.signIn).toBeTruthy();
});

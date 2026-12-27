import { expect, test, vi } from "vitest";
import { z } from "zod";
import { all, one, run } from "../src/server/db.ts";
import { accessKey, accounts } from "../src/server/llm/chatgpt-account.ts";
import type { Turn } from "../src/server/llm/types.ts";
import { later } from "./helpers/app.ts";
import { fakeAiSignIn } from "./helpers/fake-ai-signin.ts";
import { cleverEnough, likeOpenAi, serve } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const MINUTE = 60_000;
async function setup(env: Record<string, string> = {}) {
  const clock = { now: () => 0 };
  const ai = await serve(likeOpenAi(cleverEnough()));
  later(ai.close);
  const net = fakeAiSignIn({ now: () => clock.now(), model: ai.url });
  const s = site(env, net.fetch);
  clock.now = () => s.clock.now;
  if (env.APP_MODE === "server") await s.call("POST", "/api/auth/setup", { name: "Boss", password: "another-pass-2", timezone: "UTC", code: s.auth.setupCode }, { host: "desk.example.com", "x-forwarded-proto": "https" });
  else await s.login();
  const start = async (where: string, more: object = {}) => (await s.call("POST", "/api/llm/signin", { where, ...more })).json as { ticket: string; address: string; paste: string | null };
  /** The browser opens the last page. It has no session there. */
  const visit = async (back: string) => { const r = await s.app.request(back, { headers: { host: new URL(back).host } }); return { status: r.status, text: await r.text(), cache: r.headers.get("cache-control") }; };
  const look = async (ticket: string) => (await s.call("GET", `/api/llm/signin/${ticket}`)).json;
  const signIn = async (answer: Parameters<typeof net.allow>[1] = {}, account?: number) => {
    const o = await start("chatgpt", { account });
    await visit(net.allow(o.address, answer).back);
    return look(o.ticket);
  };
  const model = (accountId: number, more: object = {}) => s.call("POST", "/api/llm/connections", { provider: "chatgpt", model: "gpt-best", effort: "medium", accountId, ...more });
  return { ...s, get llm() { return s.llm; }, net, ai, start, visit, look, signIn, model };
}
const quiet = () => { const e = vi.spyOn(console, "error").mockImplementation(() => undefined); later(() => e.mockRestore()); return e; };
const hello: Turn[] = [{ role: "user", text: "Hi" }];

test("OpenRouter: one click gives a key that never reaches the browser, and the model is saved with it", async () => {
  const s = await setup();
  const o = await s.start("openrouter");
  const page = new URL(o.address);
  expect([page.origin + page.pathname, page.searchParams.get("callback_url"), page.searchParams.get("key_label"), o.paste]).toEqual(["https://openrouter.ai/auth", "http://localhost:4600/connect/openrouter", "Marketing Desk", null]);
  expect(await s.look(o.ticket)).toMatchObject({ stage: "waiting" });
  // Not ready yet, so nothing can be saved with it.
  expect((await s.call("POST", "/api/llm/connections", { provider: "openrouter", model: "a/b", effort: "auto", signIn: o.ticket })).status).toBe(409);
  const { back } = s.net.allow(o.address);
  // Somebody else's word does nothing.
  expect((await s.visit(back.replace(/state=[^&]+/, "state=guess"))).status).toBe(400);
  const seen = await s.visit(back);
  expect(seen).toMatchObject({ status: 200, cache: "no-store" });
  expect(seen.text).toContain("You are signed in");
  const view = await s.look(o.ticket);
  expect(view).toMatchObject({ stage: "done", hint: "wxyz" });
  // Loading the last page again changes nothing.
  expect((await s.visit(back)).status).toBe(200);
  expect(s.net.log.filter((l) => l.includes("auth/keys"))).toHaveLength(1);
  const saved = await s.call("POST", "/api/llm/connections", { provider: "openrouter", model: "a/b", effort: "auto", signIn: o.ticket });
  expect(saved.json).toMatchObject({ provider: "openrouter", keyHint: "wxyz", account: null });
  expect(JSON.stringify([view, saved.json, seen.text])).not.toContain("sk-or");
  expect(s.llm.target(saved.json.id).apiKey).toBe("sk-or-v1-invented-for-tests-wxyz");
  // The sign-in is used up.
  expect((await s.call("GET", `/api/llm/signin/${o.ticket}`)).status).toBe(409);
});

test("OpenRouter: from another device it shows a code, which works once", async () => {
  const s = await setup();
  const o = await s.start("openrouter", { elsewhere: true });
  expect(o.paste).toBe("code");
  expect(new URL(o.address).searchParams.has("callback_url")).toBe(false);
  const paste = (ticket: string, text: string) => s.call("POST", `/api/llm/signin/${ticket}/paste`, { text });
  expect((await paste(o.ticket, "not a code at all")).json.error).toMatch(/not the code/);
  expect((await paste(o.ticket, s.net.allow(o.address).code)).json).toMatchObject({ stage: "done", hint: "wxyz" });
  const again = await s.start("openrouter", { elsewhere: true });
  expect((await paste(again.ticket, "router-old-code")).json).toMatchObject({ stage: "failed", error: expect.stringContaining("did not accept this code") });
  // Whoever is not signed in to the app can do nothing here.
  s.forget();
  expect((await s.call("POST", "/api/llm/signin", { where: "openrouter" })).status).toBe(401);
});

test("ChatGPT: signing in, choosing a model, the Test button and a search all run on the plan", async () => {
  const s = await setup();
  const view = await s.signIn();
  expect(view).toMatchObject({ stage: "done", first: true, account: { who: "owner@shop.example", signedIn: true } });
  const accountId = view.account.id;
  expect((await s.call("POST", "/api/llm/models", { provider: "chatgpt", accountId })).json).toEqual([{ id: "gpt-best", name: "GPT Best" }, { id: "gpt-quick", name: "GPT Quick" }]);
  expect((await s.call("POST", "/api/llm/connections", { provider: "chatgpt", model: "gpt-best", effort: "auto" })).json.error).toMatch(/Sign in to your ChatGPT plan first/);
  // Prices, a limit and another address make no sense here, so they are not kept.
  const c = (await s.model(accountId, { baseUrl: "https://evil.example/v1", priceIn: 5, priceOut: 5, monthlyLimit: 1, apiKey: "sk-x" })).json;
  expect(c).toMatchObject({ baseUrl: "https://api.openai.com/v1", keyHint: null, priceIn: null, monthlyLimit: null, account: { who: "owner@shop.example" } });

  const { testConnection } = await import("../src/server/llm/test.ts");
  const report = await testConnection(s.ctx, s.llm, c.id, () => {});
  expect(report.checks.map((x) => `${x.id}:${x.status}`)).toEqual(["key:pass", "model:pass", "answer:pass", "effort:pass", "tools:pass", "data:pass"]);
  expect(report.checks[0]!.message).toBe("You are signed in.");
  expect(report.checks[2]!.message).toContain("counts towards your ChatGPT plan");

  // A chat with a tool, rebuilt from what was saved.
  const tools = [{ name: "look", description: "Looks.", schema: z.object({ at: z.string() }) }];
  await s.llm.chat("chat", { system: "s", tools, turns: [...hello, { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "look", input: { at: "menu" } }] }, { role: "tool", results: [{ id: "c1", name: "look", content: "soup" }] }] });
  expect(s.net.bodies.at(-1).tools).toMatchObject([{ type: "namespace", tools: [{ type: "function", name: "look" }] }]);
  await s.llm.chat("writing", { system: "s", turns: hello, search: { most: 3, country: "GB" } });
  expect(s.net.bodies.at(-1).tools).toEqual([{ type: "web_search", search_context_size: "low", user_location: { type: "approximate", country: "GB" } }]);
  expect(s.llm.searcher("writing")).toMatchObject({ plan: true, price: 0 });
  expect(one<{ cost: number | null }>(s.hub.db, "SELECT cost FROM llm_usage ORDER BY id DESC LIMIT 1")!.cost).toBeNull();
  // The keys are nowhere in clear, and not in what the browser gets.
  const saved = JSON.stringify([all(s.hub.db, "SELECT * FROM ai_accounts"), (await s.call("GET", "/api/llm/connections")).json, (await s.call("GET", "/api/llm/accounts")).json]);
  expect(saved).not.toMatch(/access-|refresh-/);
});

test("ChatGPT: the hourly key is renewed once, however many ask at the same moment", async () => {
  const s = await setup();
  const { account } = await s.signIn();
  const c = (await s.model(account.id)).json;
  s.clock.now += 58 * MINUTE;
  const keys = await Promise.all(Array.from({ length: 5 }, () => accessKey(s.hub, account.id)));
  expect([new Set(keys).size, s.net.renewed]).toEqual([1, 1]);
  await s.llm.chat("chat", { system: "s", turns: hello });
  expect(s.net.renewed).toBe(1);

  // The key is worth nothing before its time: one new key, and the answer still comes.
  s.net.endKeys();
  expect((await s.llm.chat("chat", { system: "s", turns: hello })).text).toContain("Hello!");
  expect(s.net.renewed).toBe(2);

  // OpenAI is away while the key still works for some minutes.
  s.clock.now += 57 * MINUTE;
  s.net.onRequest = (at) => (at.includes("oauth/token") ? new TypeError("fetch failed") : undefined);
  expect((await s.llm.chat("chat", { system: "s", turns: hello })).text).toContain("Hello!");
  // Later it does not work any more, but the sign-in is kept for when OpenAI is back.
  s.clock.now += 10 * MINUTE;
  await expect(s.llm.chat("chat", { system: "s", turns: hello })).rejects.toMatchObject({ kind: "network" });
  s.net.onRequest = (at) => (at.includes("oauth/token") ? new Response("<h1>Bad gateway</h1>", { status: 502 }) : undefined);
  await expect(s.llm.chat("chat", { system: "s", turns: hello })).rejects.toMatchObject({ kind: "server" });
  expect(s.llm.get(c.id).account!.signedIn).toBe(true);
  s.net.onRequest = () => undefined;
  expect((await s.llm.chat("chat", { system: "s", turns: hello })).text).toContain("Hello!");
});

test("ChatGPT: a sign-in that has ended is said plainly, and signing in again brings the same model back", async () => {
  const s = await setup();
  const { account } = await s.signIn();
  const c = (await s.model(account.id)).json;
  s.net.disconnect();
  await expect(s.llm.chat("chat", { system: "s", turns: hello })).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/sign-in has ended.*Sign in again/) });
  expect(s.llm.get(c.id).account).toMatchObject({ signedIn: false });
  // Nothing is asked in vain.
  const before = s.net.log.length;
  await expect(s.llm.chat("chat", { system: "s", turns: hello })).rejects.toMatchObject({ kind: "auth" });
  expect(s.net.log).toHaveLength(before);

  const o = await s.start("chatgpt", { account: account.id });
  const q = new URL(o.address).searchParams;
  expect([q.get("client_id"), q.get("login_hint"), q.has("id_token_hint"), q.has("agent_name_hint"), q.has("prompt")]).toEqual(["oaiapp_1", "owner@shop.example", true, false, false]);
  // Somebody else signs in by mistake: the saved account stays what it was.
  await s.visit(s.net.allow(o.address, { sub: "user-2", email: "other@shop.example" }).back);
  expect(await s.look(o.ticket)).toMatchObject({ stage: "failed", error: expect.stringContaining("another ChatGPT account") });
  expect(accounts(s.hub)).toEqual([{ id: account.id, who: "owner@shop.example", signedIn: false }]);
  expect(await s.signIn({}, account.id)).toMatchObject({ stage: "done", first: false, account: { id: account.id, signedIn: true } });
  expect((await s.llm.chat("chat", { system: "s", turns: hello })).text).toContain("Hello!");
});

test("ChatGPT: who does not allow the plan is told so, and can allow it at the next try", async () => {
  const s = await setup();
  const said = await s.signIn({ no: true });
  expect(said).toMatchObject({ stage: "failed", error: expect.stringContaining("You did not allow it") });
  expect(accounts(s.hub)).toEqual([]);
  const half = await s.signIn({ withoutPlan: true });
  expect(half).toMatchObject({ stage: "failed", error: expect.stringContaining("did not allow Marketing Desk to use your ChatGPT plan"), account: { signedIn: false } });
  expect(s.net.revoked).toHaveLength(1);
  expect((await s.model(half.account.id)).status).toBe(400);
  const o = await s.start("chatgpt", { account: half.account.id });
  expect(new URL(o.address).searchParams.get("prompt")).toBe("consent");
  await s.visit(s.net.allow(o.address).back);
  expect((await s.look(o.ticket)).account).toMatchObject({ id: half.account.id, signedIn: true });
});

test("ChatGPT: an answer that OpenAI did not write for this sign-in is refused", async () => {
  const log = quiet();
  const s = await setup();
  const real = s.net.forge;
  for (const change of [{ iss: "https://evil.example" }, { aud: ["oaiapp_other"] }, { aud: ["oaiapp_other", "oaiapp_1"], azp: "oaiapp_other" }, { nonce: "other" }, { exp: 1 }, { sub: "" }]) {
    s.net.forge = (claims) => ({ ...claims, ...change });
    expect(await s.signIn(), JSON.stringify(change)).toMatchObject({ stage: "failed", error: expect.stringContaining("could not be trusted") });
  }
  s.net.forge = real;
  s.net.broken = true;
  expect(await s.signIn()).toMatchObject({ stage: "failed" });
  s.net.broken = false;
  expect(accounts(s.hub)).toEqual([]);
  expect(log.mock.calls.flat().join(" ")).not.toMatch(/access-|refresh-/);
  // An answer without the issued ID is not finished.
  const o = await s.start("chatgpt");
  await s.visit(s.net.allow(o.address).back.replace(/&client_id=[^&]+/, ""));
  expect(await s.look(o.ticket)).toMatchObject({ stage: "failed" });
});

test("ChatGPT: a used-up plan, a refused account and a missing country each have their own words", async () => {
  const s = await setup();
  const { account } = await s.signIn();
  await s.model(account.id);
  const ask = () => s.llm.chat("chat", { system: "s", turns: hello });
  const refuse = (r: Response) => { s.net.onRequest = (at) => (at.includes("/responses") ? r : undefined); };
  refuse(Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "Limit" } }, { status: 429 }));
  await expect(ask()).rejects.toMatchObject({ kind: "limit", message: expect.stringMatching(/^Usage limit reached.*chatgpt\.com\/settings\/usage/) });
  expect(s.net.log.filter((l) => l.includes("/responses"))).toHaveLength(1);
  refuse(new Response(`event: response.failed\ndata: ${JSON.stringify({ type: "response.failed", sequence_number: 1, response: { id: "r", status: "failed", output: [], error: { code: "subscription_sharing_usage_limit_exceeded", message: "Limit" } } })}\n\n`, { headers: { "content-type": "text/event-stream" } }));
  await expect(ask()).rejects.toMatchObject({ kind: "limit" });
  refuse(Response.json({ error: { code: "subscription_sharing_user_not_eligible", message: "No" } }, { status: 403 }));
  await expect(ask()).rejects.toMatchObject({ kind: "access", message: expect.stringContaining("API key from OpenAI") });
  refuse(Response.json({ detail: "Not available in your region" }, { status: 403 }));
  await expect(ask()).rejects.toMatchObject({ kind: "access", message: expect.stringMatching(/country.*Not available in your region/) });
});

test("ChatGPT: a backup model takes over when the plan is used up", async () => {
  const s = await setup();
  const { account } = await s.signIn();
  const backup = s.llm.create({ provider: "custom", label: "Backup", baseUrl: `${s.ai.url}/v1`, model: "fake-1", effort: "auto" });
  const c = (await s.model(account.id, { backupId: backup.id })).json;
  await s.call("PUT", "/api/llm/roles", { default: c.id });
  s.net.onRequest = (at) => (at.includes("/responses") ? Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "Limit" } }, { status: 429 }) : undefined);
  const notes: string[] = [];
  expect((await s.llm.chat("chat", { system: "s", turns: hello }, (label, why) => notes.push(`${label}: ${why}`))).text).toContain("Hello!");
  expect(notes[0]).toMatch(/^Backup: Usage limit reached/);
});

test("ChatGPT: two models share one sign-in, and it ends with the last of them", async () => {
  const s = await setup();
  const { account } = await s.signIn();
  const a = (await s.model(account.id)).json, b = (await s.model(account.id, { model: "gpt-quick" })).json;
  expect((await s.call("DELETE", `/api/llm/accounts/${account.id}`)).status).toBe(409);
  expect((await s.call("DELETE", `/api/llm/connections/${a.id}`)).json).toEqual({ ended: true });
  expect([s.net.revoked.length, s.llm.get(b.id).account!.signedIn]).toEqual([0, true]);
  expect((await s.call("DELETE", `/api/llm/connections/${b.id}`)).json).toEqual({ ended: true });
  expect(s.net.revoked).toEqual(["oaiapp_1"]);
  expect(accounts(s.hub)).toEqual([{ id: account.id, who: "owner@shop.example", signedIn: false }]);
  expect(one<{ keys: string | null }>(s.hub.db, "SELECT keys FROM ai_accounts")!.keys).toBeNull();
  // Coming back later is not a new registration at OpenAI.
  expect(new URL((await s.start("chatgpt", { account: account.id })).address).searchParams.get("client_id")).toBe("oaiapp_1");
  // When OpenAI does not answer, the owner is told that the sign-in may still be open there.
  const { account: again } = await s.signIn({}, account.id);
  const c = (await s.model(again.id)).json;
  s.net.onRequest = (at) => (at.includes("revoke") ? new Response("", { status: 503 }) : undefined);
  expect((await s.call("DELETE", `/api/llm/connections/${c.id}`)).json).toEqual({ ended: false });
  expect(accounts(s.hub)[0]!.signedIn).toBe(false);
});

test("a model with a key can change to the ChatGPT plan and back, and no key goes along", async () => {
  const s = await setup();
  const { account } = await s.signIn();
  const c = s.llm.create({ provider: "openai", apiKey: "sk-real-looking-1234", model: "gpt-6-luna", effort: "auto", priceIn: 1, priceOut: 1, monthlyLimit: 5 });
  const plan = await s.call("PUT", `/api/llm/connections/${c.id}`, { provider: "chatgpt", model: "gpt-best", effort: "auto", accountId: account.id, priceIn: 1, priceOut: 1, monthlyLimit: 5 });
  expect(plan.json).toMatchObject({ provider: "chatgpt", keyHint: null, monthlyLimit: null, account: { id: account.id } });
  expect(one<{ api_key: string | null }>(s.hub.db, "SELECT api_key FROM llm_connections")!.api_key).toBeNull();
  expect((await s.call("PUT", `/api/llm/connections/${c.id}`, { provider: "openai", model: "gpt-6-luna", effort: "auto" })).json.error).toBe("Enter the API key.");
  expect((await s.call("PUT", `/api/llm/connections/${c.id}`, { provider: "openai", model: "gpt-6-luna", effort: "auto", apiKey: "sk-other-5678" })).json).toMatchObject({ account: null, keyHint: "5678" });
});

test("on a server the last page cannot open, so its address is pasted", async () => {
  const s = await setup({ APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" });
  const there = (method: string, url: string, body?: unknown) => s.call(method, url, body, { host: "desk.example.com", "x-forwarded-proto": "https" });
  const o = (await there("POST", "/api/llm/signin", { where: "chatgpt", elsewhere: true })).json;
  expect(o.paste).toBe("address");
  const { back } = s.net.allow(o.address);
  expect(new URL(back).hostname).toBe("127.0.0.1");
  const paste = (text: string) => there("POST", `/api/llm/signin/${o.ticket}/paste`, { text });
  expect((await paste("https://example.com/")).json.error).toMatch(/not the address of the last page/);
  expect((await paste(back.replace(/state=[^&]+/, "state=guess"))).json.error).toMatch(/another sign-in/);
  expect((await paste(back)).json).toMatchObject({ stage: "done", account: { signedIn: true } });
  // OpenRouter can come back to the server's own address.
  const router = (await there("POST", "/api/llm/signin", { where: "openrouter", elsewhere: true })).json;
  expect([router.paste, new URL(router.address).searchParams.get("callback_url")]).toEqual([null, "https://desk.example.com/connect/openrouter"]);
});

test("a sign-in that nobody finishes is forgotten after 30 minutes", async () => {
  const s = await setup();
  const o = await s.start("chatgpt");
  const { back } = s.net.allow(o.address);
  s.clock.now += 31 * MINUTE;
  expect((await s.visit(back)).text).toContain("This sign-in is over");
  expect((await s.call("GET", `/api/llm/signin/${o.ticket}`)).status).toBe(409);
  expect(run(s.hub.db, "DELETE FROM ai_accounts").changes).toBe(0);
});

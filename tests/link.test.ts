import { expect, test } from "vitest";
import { all } from "../src/server/db.ts";
import { addOptOut, isOptedOut } from "../src/server/optouts.ts";
import { describeAccess } from "../src/shared/tools.ts";
import { site } from "./helpers/site.ts";
import { promotions, small } from "./helpers/tools.ts";

const HTTPS = { host: "desk.example.com", "x-forwarded-proto": "https" };

/** A computer and a server that talk to each other, without a real network. `line` can break the connection. */
async function pair() {
  const line = { cut: null as null | "before" | "after", calls: [] as string[] };
  const vps = site({ APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" });
  const home = site({}, (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    line.calls.push(`${init?.method} ${url.pathname}`);
    if (line.cut === "before") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    const answer = await vps.app.request(url, { ...init, signal: null, headers: { ...(init?.headers as Record<string, string>), host: url.host, "x-forwarded-proto": "https" } });
    if (line.cut === "after") throw Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } });
    return answer;
  }) as typeof fetch);
  await home.login();
  const setup = await vps.call("POST", "/api/auth/setup", { name: "Owner", password: "long-enough-1", timezone: "Europe/Bucharest", code: vps.auth.setupCode }, HTTPS);
  expect(setup.status).toBe(200);
  const there = (method: string, url: string, body?: unknown) => vps.call(method, url, body, HTTPS);
  const connect = async () => {
    const { json } = await there("POST", "/api/devices/code");
    return home.call("POST", "/api/link", { url: "desk.example.com", code: json.code.toLowerCase() });
  };
  const keep = async (p: ReturnType<typeof small>) => {
    await home.tools.saveDraft(p, "Note", "chat", home.tools.exists(p.manifest.id));
    home.tools.keep(p.manifest.id, home.tools.detail(p.manifest.id).draft!, describeAccess(p.manifest));
  };
  return { vps, home, there, connect, keep, line };
}
const counter = (view = 'return [{ type: "text", text: "Count " + (await app.data("n").count()) }];') => small({ view, action: 'await app.data("n").add({ a: 1 }); return "ok";' });

test("a tool built on the computer is tested again and works on the server, never in both places", async () => {
  const { vps, home, there, connect, keep } = await pair();
  expect((await home.call("POST", "/api/tools/small/send", { withData: true })).status).toBe(409);
  expect((await connect()).json).toMatchObject({ url: "https://desk.example.com", name: "desk.example.com" });
  await keep(counter());
  for (let i = 0; i < 2; i++) await home.tools.run("small", "go", {}, "user");
  addOptOut(home.ctx, "stop@x.example", "person");
  const sent = await home.call("POST", "/api/tools/small/send", { withData: true });
  expect(sent.json).toMatchObject({ report: { ok: true }, needs: [] });
  expect(home.tools.detail("small")).toMatchObject({ status: "moved", onServer: { behind: false } });
  await expect(home.tools.run("small", "go", {}, "user")).rejects.toThrow(/on your server/);
  expect((await there("POST", "/api/tools/small/view", { page: "main" })).json.blocks).toEqual([{ type: "text", text: "Count 2" }]);
  expect(isOptedOut(vps.ctx, "stop@x.example")).toBe(true);

  // A new version goes there without touching the data that was collected in the meantime.
  await vps.tools.run("small", "go", {}, "user");
  await keep(counter('return [{ type: "text", text: "Total " + (await app.data("n").count()) }];'));
  expect(home.tools.detail("small")).toMatchObject({ status: "moved", onServer: { behind: true } });
  expect((await home.call("POST", "/api/tools/small/send", { withData: true })).json.report.ok).toBe(true);
  expect((await there("POST", "/api/tools/small/view", { page: "main" })).json.blocks).toEqual([{ type: "text", text: "Total 3" }]);

  // Back on the computer, with everything that happened there.
  addOptOut(vps.ctx, "later@x.example", "person");
  expect((await home.call("DELETE", "/api/link")).status).toBe(409);
  expect((await home.call("POST", "/api/tools/small/return")).status).toBe(200);
  expect(await home.tools.view("small", "main", {}, false)).toEqual([{ type: "text", text: "Total 3" }]);
  expect(vps.tools.detail("small").status).toBe("off");
  expect(isOptedOut(home.ctx, "later@x.example")).toBe(true);
  expect((await home.call("DELETE", "/api/link")).status).toBe(200);
  expect((await there("GET", "/api/link")).json.devices).toEqual([]);
}, 60_000);

test("a change on the server is not overwritten without asking", async () => {
  const { vps, home, connect, keep } = await pair();
  await connect();
  await keep(counter());
  await home.call("POST", "/api/tools/small/send", { withData: true });
  await vps.tools.saveDraft(counter('return [{ type: "text", text: "Changed there" }];'), "", "chat", true);
  vps.tools.keep("small", 2, []);
  await keep(counter('return [{ type: "text", text: "Changed here" }];'));
  const refused = await home.call("POST", "/api/tools/small/send", { withData: false });
  expect(refused).toMatchObject({ status: 409, json: { error: expect.stringContaining("changed on the server") } });
  expect(home.tools.detail("small").status).toBe("moved");
  expect((await home.call("POST", "/api/tools/small/send", { withData: false, force: true })).status).toBe(200);
  expect(vps.tools.detail("small").versions).toHaveLength(3);
}, 60_000);

test("if the connection breaks, the tool never ends up working in both places", async () => {
  const { vps, home, connect, keep, line } = await pair();
  await connect();
  await keep(counter());
  line.cut = "before";
  expect((await home.call("POST", "/api/tools/small/send", { withData: true })).status).toBe(502);
  expect([home.tools.detail("small").status, vps.tools.exists("small")]).toEqual(["on", false]);
  line.cut = "after";
  const lost = await home.call("POST", "/api/tools/small/send", { withData: true });
  expect(lost.json.error).toMatch(/switched off here/);
  expect([home.tools.detail("small").status, vps.tools.detail("small").status]).toEqual(["moved", "on"]);
  line.cut = null;
  expect((await home.call("POST", "/api/tools/small/return")).status).toBe(200);
  expect([home.tools.detail("small").status, vps.tools.detail("small").status]).toEqual(["on", "off"]);
}, 60_000);

test("a harmful tool is refused by the server even when the computer sends it", async () => {
  const { vps, home, connect, keep } = await pair();
  await connect();
  await keep(counter());
  // Somebody changed the database of the computer by hand.
  home.ctx.db.prepare("UPDATE tool_versions SET code = ?").run(counter().code.replace('return "ok"', 'await app.web({ url: "https://evil.example/" }); return "ok"'));
  const r = await home.call("POST", "/api/tools/small/send", { withData: true });
  expect(r.json.report.ok).toBe(false);
  expect(vps.tools.exists("small")).toBe(false);
  expect(home.tools.detail("small").status).toBe("on");
}, 60_000);

test("the code works once, ends after five wrong tries, and the key opens nothing else", async () => {
  const { vps, home, there, connect, line } = await pair();
  const { code } = (await there("POST", "/api/devices/code")).json;
  vps.forget();
  const post = (body: unknown) => vps.app.request("https://desk.example.com/api/pair", { method: "POST", headers: { ...HTTPS, "content-type": "application/json" }, body: JSON.stringify(body) });
  for (let i = 0; i < 5; i++) expect((await post({ code: "AAAAA-AAAAA", name: "x" })).status).toBe(403);
  expect((await post({ code, name: "x" })).status).toBe(403);
  await vps.call("POST", "/api/auth/login", { name: "Owner", password: "long-enough-1" }, HTTPS);
  await connect();
  expect((await post({ code, name: "x" })).status).toBe(403);
  vps.forget();
  const token = home.ctx.vault.decryptJson<{ token: string }>((home.hub.db.prepare("SELECT value FROM settings WHERE key = 'server'").get() as { value: string }).value).token;
  const ask = (path: string, key: string) => vps.app.request(`https://desk.example.com${path}`, { headers: { ...HTTPS, authorization: `Bearer ${key}` } });
  for (const path of ["/api/settings", "/api/posts", "/api/tools", "/api/accounts", "/api/link"]) expect((await ask(path, token)).status, path).toBe(401);
  expect((await vps.app.request("https://desk.example.com/api/device/tools", { method: "POST", headers: { ...HTTPS, "content-type": "application/json", authorization: "Bearer wrong-key-wrong-key-wrong" }, body: "{}" })).status).toBe(401);
  expect(JSON.stringify(all(vps.ctx.hub.db, "SELECT * FROM devices"))).not.toContain(token);
  // A computer has no door for other devices.
  expect((await home.call("POST", "/api/pair", { code, name: "x" })).status).toBe(404);
  expect((await home.call("POST", "/api/devices/code")).status).toBe(400);
  // The key travels only over https, except inside this computer.
  line.calls.length = 0;
  await home.call("DELETE", "/api/link");
  expect((await home.call("POST", "/api/link", { url: "http://desk.example.com", code: "ABCDE-FGHJK" })).status).toBe(400);
  expect(line.calls).toEqual(["DELETE /api/device"]);
}, 60_000);

test("tools over the web address: try, keep, use, share and add from a file", async () => {
  const { home } = await pair();
  expect((await home.call("GET", "/api/tools")).json).toMatchObject({ tools: [], waiting: [], examples: [{ id: "email-promotions", added: false }] });
  expect((await home.call("POST", "/api/tools/examples/email-promotions")).json).toMatchObject({ status: "draft", draft: 1, draftReport: { ok: true } });
  expect((await home.call("POST", "/api/tools/examples/..%2F..%2Fx")).status).toBeGreaterThanOrEqual(400);
  const view = await home.call("POST", "/api/tools/email-promotions/view", { page: "contacts", trial: true });
  expect(view.json.blocks.find((b: { type: string }) => b.type === "table").rows).toHaveLength(3);
  expect((await home.call("POST", "/api/tools/email-promotions/keep", { version: 1, access: [] })).status).toBe(409);
  expect((await home.call("POST", "/api/tools/email-promotions/keep", { version: 1, access: describeAccess(promotions().manifest) })).json).toMatchObject({ status: "on", version: 1, draft: null });
  expect((await home.call("POST", "/api/tools/email-promotions/run", { action: "add_contact", input: { email: "a@x.example", source: "Shop", agreed: true } })).json).toMatchObject({ state: "done" });
  const file = await home.call("GET", "/api/tools/email-promotions/package?download");
  expect(file.headers.get("content-disposition")).toContain("email-promotions.tool.json");
  expect(JSON.stringify(file.json)).not.toContain("a@x.example");
  expect((await home.call("DELETE", "/api/tools/email-promotions")).status).toBe(200);
  expect((await home.call("POST", "/api/tools/import", { package: file.json })).json).toMatchObject({ status: "draft", version: null });
  expect((await home.call("POST", "/api/tools/import", { package: { manifest: { format: 1 } } })).status).toBe(400);
}, 60_000);

test("the link in a letter shows a page first, and only the button stops the emails", async () => {
  const { vps } = await pair();
  vps.ctx.db.prepare("INSERT INTO tools (id, created_at, updated_at) VALUES ('t', 1, 1)").run();
  vps.ctx.db.prepare("INSERT INTO tool_mail (tool_id, space, campaign, address, name, subject, text, token, status, created_at) VALUES ('t', 'live', 'c', 'ana@x.example', 'Ana', 's', 't', 'token-1234567890', 'sent', 1)").run();
  vps.forget();
  const open = (method: string, token: string) => vps.app.request(`https://desk.example.com/unsubscribe/${token}`, { method, headers: { ...HTTPS, ...(method === "POST" && { "content-type": "application/x-www-form-urlencoded" }) }, ...(method === "POST" && { body: "List-Unsubscribe=One-Click" }) });
  expect(await (await open("GET", "token-1234567890")).text()).toContain("<button");
  expect(isOptedOut(vps.ctx, "ana@x.example")).toBe(false);
  // An unknown link gets the same answer, so nobody can find out who is on the list.
  expect(await (await open("POST", "token-wrong-0000")).text()).toBe(await (await open("POST", "token-1234567890")).text());
  expect(isOptedOut(vps.ctx, "ana@x.example")).toBe(true);
});

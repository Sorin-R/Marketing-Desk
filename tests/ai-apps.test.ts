import { spawn } from "node:child_process";
import path from "node:path";
import { expect, test } from "vitest";
import { READERS } from "../src/server/ai-apps.ts";
import { TOOLS } from "../src/server/agent.ts";
import { saveBrain } from "../src/server/brain.ts";
import { all, run } from "../src/server/db.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later } from "./helpers/app.ts";
import { serve } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const V = "2026-07-28";
const meta = (version = V) => ({ "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { name: "example", title: "Example app" }, "io.modelcontextprotocol/clientCapabilities": {} });

async function setup() {
  const s = site();
  await s.login();
  saveBrain(s.ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "Soups in Leith." });
  const { json } = await s.call("POST", "/api/ai-apps", { name: "Claude on my laptop" });
  const key = json.key as string;
  s.forget();
  /** A request as an app of today sends it. */
  const ask = (method: string, params: object = {}, headers: Record<string, string> = {}, auth = key) => {
    const name = (params as { name?: string }).name;
    return s.call("POST", "/mcp", { jsonrpc: "2.0", id: 7, method, params: { ...params, _meta: meta() } }, { authorization: `Bearer ${auth}`, "mcp-protocol-version": V, "mcp-method": method, ...(name && { "mcp-name": name }), ...headers });
  };
  /** And as an older one does. */
  const old = (method: string, params?: object, headers: Record<string, string> = {}) => s.call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, ...(params && { params }) }, { authorization: `Bearer ${key}`, ...headers });
  return { ...s, s, key, view: json.view, ask, old };
}

test("other AI apps can only read", () => {
  expect(READERS.map((t) => t.name)).toEqual(["read_business", "list_posts", "read_results", "list_channels", "read_competitors", "competitor_prices", "competitor_history"]);
  expect(READERS.every(Boolean)).toBe(true);
  // The chat has more than that, for example a tool that writes a post.
  expect(TOOLS.map((t) => t.name)).toContain("create_post");
});

test("the newest version: every request stands alone, and its head must say what its body says", async () => {
  const t = await setup();
  const found = await t.ask("server/discover");
  expect(found.json).toMatchObject({ id: 7, result: { resultType: "complete", supportedVersions: [V, "2025-11-25", "2025-06-18", "2025-03-26"], capabilities: { tools: {} }, cacheScope: "private", ttlMs: expect.any(Number), instructions: expect.stringContaining("Corner Kitchen"), _meta: { "io.modelcontextprotocol/serverInfo": { name: "marketing-desk" } } } });
  const { tools, ttlMs, resultType } = (await t.ask("tools/list")).json.result;
  expect([tools.length, ttlMs > 0, resultType]).toEqual([READERS.length, true, "complete"]);
  expect(tools.every((x: any) => x.inputSchema.type === "object" && x.annotations.readOnlyHint === true)).toBe(true);
  const told = await t.ask("tools/call", { name: "read_business", arguments: {} });
  expect(told.json.result).toMatchObject({ resultType: "complete", content: [{ type: "text", text: expect.stringContaining("Soups in Leith.") }] });
  expect(told.headers.get("cache-control")).toBe("no-store");
  // The AI gets a mistake as an answer, so that it can try again.
  expect((await t.ask("tools/call", { name: "competitor_history", arguments: { from: "2026-02-31", to: "x", competitor: null } })).json.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("from: This day does not exist") }] });
  expect((await t.ask("tools/call", { name: "create_post", arguments: {} })).json.error).toMatchObject({ code: -32602, message: "Unknown tool: create_post" });

  const wrong = async (answer: Promise<{ status: number; json: any }>) => { const r = await answer; return [r.status, r.json.error.code]; };
  expect(await wrong(t.ask("prompts/list"))).toEqual([404, -32601]);
  expect(await wrong(t.ask("tools/list", {}, { "mcp-method": "tools/call" }))).toEqual([400, -32020]);
  expect(await wrong(t.ask("tools/call", { name: "read_business" }, { "mcp-name": "list_posts" }))).toEqual([400, -32020]);
  expect(await wrong(t.ask("tools/list", {}, { "mcp-protocol-version": "2025-11-25" }))).toEqual([400, -32020]);
  expect(await wrong(t.ask("tools/list", { _meta: undefined }, { "mcp-protocol-version": "" }))).toEqual([400, -32020]);
  const auth = { authorization: `Bearer ${t.key}` };
  const later_ = await t.call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta("2031-01-01") } }, { ...auth, "mcp-protocol-version": "2031-01-01" });
  expect([later_.status, later_.json.error]).toEqual([400, { code: -32022, message: "Unsupported protocol version", data: { supported: [V, "2025-11-25", "2025-06-18", "2025-03-26"], requested: "2031-01-01" } }]);
  expect(await wrong(t.call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": V } } }, { ...auth, "mcp-protocol-version": V, "mcp-method": "tools/list" }))).toEqual([400, -32602]);
  expect(await wrong(t.call("POST", "/mcp", [1], auth))).toEqual([400, -32600]);
  expect((await t.call("GET", "/mcp", undefined, auth)).status).toBe(405);
  expect((await t.call("GET", "/.well-known/oauth-protected-resource")).status).toBe(404);
});

test("older apps say hello first", async () => {
  const t = await setup();
  const hello = await t.old("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "older-app", version: "1" } });
  expect(hello.json.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "marketing-desk", version: expect.any(String) } });
  expect((await t.old("initialize", { protocolVersion: "1999-01-01", capabilities: {}, clientInfo: { name: "x" } })).json.result.protocolVersion).toBe("2025-11-25");
  expect((await t.s.call("POST", "/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, { authorization: `Bearer ${t.key}` })).status).toBe(202);
  expect((await t.old("ping")).json.result).toEqual({});
  expect((await t.old("tools/list", undefined, { "mcp-protocol-version": "2025-06-18" })).json.result).toEqual({ tools: expect.any(Array) });
  expect((await t.old("tools/call", { name: "list_posts", arguments: { from_local: null, to_local: null, status: null } })).json.result).toEqual({ content: [{ type: "text", text: expect.any(String) }] });
  expect((await t.old("resources/list")).json.error.code).toBe(-32601);
  // The owner sees which app used the key.
  await t.login().catch(() => null);
  expect(all<{ app: string; used_at: number }>(t.ctx.db, "SELECT app, used_at FROM ai_keys")).toEqual([{ app: "x", used_at: t.clock.now }]);
});

test("a key opens one business, is kept only as a fingerprint, and ends when the owner removes it", async () => {
  const s = site();
  await s.login();
  const { json } = await s.call("POST", "/api/ai-apps", { name: "One" });
  const other = s.desk.add({ name: "Second shop" });
  saveBrain(s.ctx, { ...EMPTY_BRAIN, name: "First shop" });
  const second = (await s.call("POST", `/api/b/${other.ctx.business}/ai-apps`, { name: "Two" })).json.key as string;
  const who = async (key: string) => (await s.call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_business", arguments: {} } }, { authorization: `Bearer ${key}` })).json;
  expect(JSON.stringify(await who(json.key))).toContain("First shop");
  expect(JSON.stringify(await who(second))).toContain("Second shop");
  expect(JSON.stringify(all(s.ctx.db, "SELECT * FROM ai_keys"))).not.toContain(json.key.slice(4));
  expect((await s.call("GET", "/api/ai-apps")).json).toMatchObject({ address: "http://localhost:4600/mcp", keys: [{ name: "One", app: null }], program: { file: expect.stringMatching(/bridge\.ts$/) } });
  expect(JSON.stringify((await s.call("GET", "/api/ai-apps")).json)).not.toContain(json.key);
  await s.call("DELETE", `/api/ai-apps/${json.view.keys[0].id}`);
  expect((await who(json.key)).error.message).toContain("opens nothing here");
  for (const authorization of ["", "Bearer", "Bearer mdk_wrongwrongwrong", `Basic ${second}`]) {
    const r = await s.call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization });
    expect([r.status, r.headers.get("www-authenticate")]).toEqual([401, "Bearer"]);
  }
  // Another website cannot use it from the browser of the owner, and the login of the owner opens nothing here.
  expect((await s.call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `Bearer ${second}`, origin: "https://evil.example" })).status).toBe(403);
  for (let n = 0; n < 9; n++) await s.call("POST", `/api/b/${other.ctx.business}/ai-apps`, { name: `More ${n}` });
  expect((await s.call("POST", `/api/b/${other.ctx.business}/ai-apps`, { name: "Too many" })).status).toBe(409);
});

test("a program for apps that open no address: it hands on every line, and says when the app is closed", async () => {
  const t = await setup();
  run(t.ctx.db, "UPDATE ai_keys SET used_at = NULL");
  // The app behind a real address, only for this program.
  const server = await serve(async (req, res) => {
    const r = await t.app.request(`http://localhost:4600${req.path}`, { method: req.method, headers: { ...(req.headers as Record<string, string>), host: "localhost:4600" }, body: JSON.stringify(req.json) });
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "text/plain" }).end(await r.text());
  });
  later(server.close);
  const talk = (url: string, lines: object[], wait: number, key = t.key) => new Promise<any[]>((done, no) => {
    const child = spawn(process.execPath, [path.resolve("src/server/bridge.ts")], { env: { ...process.env, MARKETING_DESK_URL: url, MARKETING_DESK_KEY: key }, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; if (out.split("\n").length > wait) child.stdin.end(); });
    child.on("error", no).on("close", () => done(out.trim().split("\n").map((l) => JSON.parse(l))));
    child.stdin.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  });
  const said = await talk(`${server.url}/mcp`, [
    { jsonrpc: "2.0", id: "a", method: "server/discover", params: { _meta: meta() } }, { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: "b", method: "tools/call", params: { name: "read_business", arguments: {}, _meta: meta() } }, { jsonrpc: "2.0", id: "c", method: "tools/list" },
  ], 3);
  expect(said.map((x) => x.id).sort()).toEqual(["a", "b", "c"]);
  expect(said.every((x) => x.result)).toBe(true);
  expect(await talk(`${server.url}/mcp`, [{ jsonrpc: "2.0", id: 5, method: "tools/list" }], 1, "mdk_not-the-right-key")).toEqual([{ jsonrpc: "2.0", id: 5, error: { code: -32603, message: expect.stringContaining("opens nothing here") } }]);
  expect(await talk("http://127.0.0.1:9/mcp", [{ jsonrpc: "2.0", id: 5, method: "tools/list" }], 1)).toEqual([{ jsonrpc: "2.0", id: 5, error: { code: -32603, message: "Marketing Desk is not open. Start it, then try again." } }]);
}, 30_000);

import { expect, test } from "vitest";
import { PNG } from "./helpers/app.ts";
import { site } from "./helpers/site.ts";

const draft = { title: "", campaign: "", text: "Hi", mediaIds: [], targets: [{ network: "x" }], scheduledLocal: null };

test("without a login every data address is closed", async () => {
  const { call, login, forget } = site();
  await login();
  forget();
  const closed: [string, string][] = [["GET", "/api/settings"], ["GET", "/api/posts"], ["GET", "/api/llm/connections"], ["GET", "/api/accounts"], ["GET", "/api/media/1"], ["GET", "/api/brain"], ["GET", "/api/chats"], ["GET", "/api/activity"], ["POST", "/api/posts"], ["POST", "/api/posts/1/approve"], ["POST", "/api/targets/1"], ["PUT", "/api/settings"], ["POST", "/api/media"], ["POST", "/api/write"], ["DELETE", "/api/accounts/1"], ["GET", "/api/tools"], ["GET", "/api/tools/x"], ["GET", "/api/tools/x/package"], ["POST", "/api/tools/x/run"], ["POST", "/api/tools/x/keep"], ["POST", "/api/tools/requests/1"], ["POST", "/api/tools/import"], ["GET", "/api/optouts"], ["GET", "/api/link"], ["POST", "/api/link"], ["POST", "/api/devices/code"], ["POST", "/api/device/tools"], ["GET", "/api/pictures"], ["GET", "/api/pictures/setup"], ["POST", "/api/pictures"], ["POST", "/api/pictures/test"], ["POST", "/api/pictures/idea"], ["POST", "/api/pictures/1/shapes"], ["DELETE", "/api/pictures/1"], ["POST", "/api/meta/find"], ["POST", "/api/meta/connect"], ["POST", "/api/media/1/fit"], ["GET", "/api/plan"], ["POST", "/api/plan"], ["POST", "/api/plan/stop"], ["PUT", "/api/plan/weekly"], ["POST", "/api/plan/ideas/1/picture"], ["DELETE", "/api/plan/ideas/1"], ["GET", "/api/anything"]];
  for (const [method, url] of closed) expect((await call(method, url, method === "GET" ? undefined : {})).status, `${method} ${url}`).toBe(401);
  expect((await call("GET", "/api/state")).json).toMatchObject({ user: null, needsSetup: false });
});

test("the login cookie is protected, and a second setup is refused", async () => {
  const { call, login } = site();
  const first = await login();
  expect(first.set).toMatch(/HttpOnly/i);
  expect(first.set).toMatch(/SameSite=Strict/i);
  expect((await call("GET", "/api/settings")).json.timezone).toBe("Europe/Bucharest");
  expect((await call("POST", "/api/auth/setup", { name: "Eve", password: "long-enough-2" })).status).toBeGreaterThanOrEqual(400);
  await call("POST", "/api/auth/logout");
  expect((await call("GET", "/api/settings")).status).toBe(401);
});

test("other websites cannot use the app through the user's browser", async () => {
  const { call, login } = site();
  await login();
  for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { origin: "http://localhost:9999" }, { "sec-fetch-site": "cross-site" }] as Record<string, string>[]) expect((await call("POST", "/api/posts", draft, headers)).status, JSON.stringify(headers)).toBe(403);
  expect((await call("POST", "/api/posts", draft, { origin: "http://localhost:4600" })).status).toBe(200);
  // A name that an attacker points at 127.0.0.1
  expect((await call("GET", "/api/state", undefined, { host: "evil.example:4600" })).status).toBe(403);
});

test("on a server the cookie is https only behind the proxy, and other names are accepted", async () => {
  const { ctx, auth, call } = site({ APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" });
  expect((await call("GET", "/api/state")).json).toMatchObject({ needsCode: true, mode: "server" });
  const headers = { host: "desk.example.com", origin: "https://desk.example.com", "x-forwarded-proto": "https" };
  expect((await call("POST", "/api/auth/setup", { name: "Eve", password: "long-enough-1" }, headers)).status).toBeGreaterThanOrEqual(400);
  const ok = await call("POST", "/api/auth/setup", { name: "Owner", password: "long-enough-1", code: auth.setupCode }, headers);
  expect(ok.status).toBe(200);
  expect(ok.set).toMatch(/Secure/i);
  expect(ctx.env.trustProxy).toBe(true);
});

test("pages carry strict security headers", async () => {
  const { call } = site();
  const { headers } = await call("GET", "/");
  expect(headers.get("content-security-policy")).toMatch(/default-src 'self'.*frame-ancestors 'none'/);
  expect(headers.get("content-security-policy")).not.toMatch(/script-src[^;]*unsafe/);
  expect(headers.get("x-content-type-options")).toBe("nosniff");
});

test("uploads: the file itself decides its type, and parts of a video can be read", async () => {
  const { call, login } = site();
  await login();
  const upload = (bytes: Uint8Array | string, name: string, type: string) => {
    const form = new FormData();
    form.set("file", new File([bytes as BlobPart], name, { type }));
    return call("POST", "/api/media", form);
  };
  const good = await upload(new Uint8Array(PNG), "../../Ciorbă <1>.html", "text/html");
  expect(good.json).toMatchObject({ mime: "image/png", name: "Ciorbă -1-.png" });
  for (const bad of ["<svg onload=alert(1)>", "<html>", "MZ..."]) expect((await upload(bad, "a.png", "image/png")).status).toBe(400);
  const file = await call("GET", `/api/media/${good.json.id}`);
  expect(file.headers.get("content-type")).toBe("image/png");
  const part = await call("GET", `/api/media/${good.json.id}`, undefined, { range: "bytes=0-9" });
  expect([part.status, part.headers.get("content-length"), part.headers.get("content-range")]).toEqual([206, "10", `bytes 0-9/${PNG.length}`]);
});

test("approving needs the version the person saw", async () => {
  const { ctx, call, login } = site();
  await login();
  const p = (await call("POST", "/api/posts", { ...draft, submit: true })).json;
  ctx.clock.now += 1000;
  await call("PUT", `/api/posts/${p.id}`, { ...draft, text: "Different", submit: true });
  expect((await call("POST", `/api/posts/${p.id}/approve`, { updatedAt: p.updatedAt })).status).toBe(409);
  const now = (await call("GET", `/api/posts/${p.id}`)).json;
  expect((await call("POST", `/api/posts/${p.id}/approve`, { updatedAt: now.updatedAt })).json.status).toMatch(/approved/);
});

test("wrong input gets a clear answer, never a crash", async () => {
  const { call, login } = site();
  await login();
  expect((await call("POST", "/api/posts", { nonsense: true })).status).toBe(400);
  expect((await call("GET", "/api/posts/abc")).status).toBe(404);
  expect((await call("GET", "/api/posts/99")).status).toBe(404);
  expect((await call("PUT", "/api/settings", { timezone: "Mars/Base" })).status).toBe(400);
  expect((await call("PUT", "/api/brain", { name: "x" })).status).toBe(400);
  expect((await call("POST", "/api/llm/connections", { provider: "nope", model: "x", effort: "auto" })).status).toBe(400);
  expect((await call("POST", "/api/chats/1", { text: "hi" })).status).toBe(404);
  expect((await call("POST", "/api/write", { brief: "Soup day", targets: [{ network: "constructor" }] })).json).toEqual({ error: "The network “constructor” does not exist." });
});

test("two copies on one computer keep separate logins", async () => {
  const name = async (env: Record<string, string>) => (await site(env).login()).set!.split("=")[0];
  expect(await name({})).toBe("md_session");
  expect(await name({ PORT: "4610" })).toBe("md_session_4610");
});

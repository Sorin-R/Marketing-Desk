import fs from "node:fs";
import path from "node:path";
import { Auth } from "../../src/server/auth.ts";
import { Desk } from "../../src/server/desk.ts";
import { createApp } from "../../src/server/http.ts";
import { Moves } from "../../src/server/move.ts";
import { Updates } from "../../src/server/updates.ts";
import { Wifi } from "../../src/server/wifi.ts";
import { later, testHub } from "./app.ts";

/** Addresses that belong to the app as a whole. All others belong to one business. */
const SHARED = /^\/api\/(b\/|state|health|auth|move|link|devices?|pair|businesses|wifi|update)/;

/** The whole app behind its web address, without opening a port. */
export function site(env: Record<string, string> = {}, net?: typeof fetch, addresses?: () => string[]) {
  const hub = testHub({ env, fetch: net, allowPrivatePages: true });
  const auth = new Auth(hub);
  const desk = new Desk(hub);
  const webDir = path.join(hub.env.dataDir, "web");
  fs.mkdirSync(webDir);
  fs.writeFileSync(path.join(webDir, "index.html"), "<title>app</title>");
  const moves = new Moves(hub, auth, desk);
  moves.waits = [0, 0, 0];
  const wifi = new Wifi(hub, addresses);
  later(async () => {
    await Promise.all([desk.stop(), moves.stop(), wifi.stop()]);
    for (const c of desk.all()) c.db.close();
  });
  const updates = new Updates(hub, { root: hub.env.dataDir, way: "hand", again: () => undefined }, desk.all);
  const app = createApp({ hub, auth, desk, moves, wifi, updates, webDir });
  let cookie = "";
  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const form = body instanceof FormData || body instanceof Uint8Array;
    const full = url.startsWith("/api/") && !SHARED.test(url) ? url.replace("/api/", `/api/b/${desk.first().ctx.business}/`) : url;
    const r = await app.request(`http://localhost:4600${full}`, { method, body: form ? (body as FormData) : body === undefined ? undefined : JSON.stringify(body), headers: { host: "localhost:4600", ...(cookie && { cookie }), ...(!form && body !== undefined && { "content-type": "application/json" }), ...headers } });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    const json = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
    // A file that nobody reads to the end would stay open.
    if (!r.bodyUsed) await r.body?.cancel();
    return { status: r.status, headers: r.headers, set, json };
  };
  return {
    hub, clock: hub.clock, auth, desk, moves, wifi, app, call,
    /** The first business and its parts. After a move, it is another one. */
    get ctx() { return Object.assign(desk.first().ctx, { clock: hub.clock }); },
    get llm() { return desk.first().llm; },
    get tools() { return desk.first().tools; },
    get studio() { return desk.first().studio; },
    get planner() { return desk.first().planner; },
    get inbox() { return desk.first().inbox; },
    get publisher() { return desk.first().publisher; },
    get followups() { return desk.first().followups; },
    get phone() { return desk.first().phone; },
    get checker() { return desk.first().checker; },
    forget: () => (cookie = ""),
    login: () => call("POST", "/api/auth/setup", { name: "Owner", password: "long-enough-1", timezone: "Europe/Bucharest" }),
  };
}

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { run } from "../src/server/db.ts";
import { ABOUT, back, forward, keepDatabases, NEXT, OLD, PENDING } from "../src/server/swap.ts";
import { type Machine, machineOf, Updates } from "../src/server/updates.ts";
import { APP_VERSION, SOURCE_URL } from "../src/shared/app.ts";
import { isNewer } from "../src/shared/update.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { site } from "./helpers/site.ts";

const ZIP = Buffer.from("pretended package");
const sum = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const folder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketing-desk-update-"));
  later(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 50 }));
  return dir;
};
const put = (root: string, f: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
const text = (...f: string[]) => fs.readFileSync(path.join(...f), "utf8");
const github = (version: string, change: object = {}) => {
  const name = `marketing-desk-${version}-windows-x64.zip`;
  return {
    tag_name: `v${version}`, body: "- **New:** a button", html_url: "https://elsewhere.example/", published_at: "2026-12-22T10:00:00Z",
    assets: [{ name, size: ZIP.length, digest: `sha256:${sum(ZIP)}`, browser_download_url: `${SOURCE_URL}/releases/download/v${version}/${name}`, ...change }],
  };
};
/** An app in the ready-made package, and a pretended GitHub. */
function setup(answer: unknown = github("99.0.0"), machine: Partial<Machine> = {}, file: Buffer = ZIP) {
  const net = fakeFetch((c) => (c.url.host === "api.github.com" ? answer : new Response(new Uint8Array(file))));
  const ctx = testApp({ fetch: net.fetch });
  const root = folder();
  let ended = 0;
  const updates = new Updates(ctx.hub, { root, way: "windows", again: () => ended++, ...machine }, () => [ctx]);
  updates.unpack = async (_, to) => {
    for (const f of ["node/node.exe", "start.cmd", "src/server/main.ts", "src/server/swap.ts", "dist/index.html", "node_modules/hono/index.js"]) put(to, f, "new");
    put(to, "src/shared/app.ts", 'export const APP_VERSION = "99.0.0";');
  };
  return { ctx, net, root, updates, ended: () => ended };
}

test("compares versions by number", () => {
  expect(isNewer("0.10.0", "0.9.9")).toBe(true);
  expect(isNewer("0.1.1", "0.1.1")).toBe(false);
  expect(isNewer("0.1.9", "0.2.0")).toBe(false);
});

test("only the ready-made package and a prepared server can update themselves", () => {
  const root = folder();
  const way = (e: Record<string, string>, platform = "win32") => machineOf(root, () => undefined, e, platform).way;
  expect(way({ STARTS_AGAIN: "1" })).toBe("hand");
  put(root, "node/node.exe", "");
  expect(way({ STARTS_AGAIN: "1" })).toBe("windows");
  expect(way({})).toBe("hand");
  expect(way({ UPDATE_ASK: "/a", UPDATE_SAID: "/b" }, "linux")).toBe("server");
});

describe("looking for a new version", () => {
  test("tells about a newer one, and sends nothing about the owner", async () => {
    const { updates, net } = setup();
    await updates.look();
    expect(updates.view()).toMatchObject({ version: APP_VERSION, ready: true, next: { version: "99.0.0", notes: "- **New:** a button", url: `${SOURCE_URL}/releases/tag/v99.0.0` } });
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]!.url.search).toBe("");
    expect([...net.calls[0]!.headers.keys()].sort()).toEqual(["accept", "user-agent"]);
  });
  test("is quiet about the same or an older one, and about a strange answer", async () => {
    for (const v of [APP_VERSION, "0.0.1"]) {
      const { updates } = setup(github(v));
      await updates.look();
      expect(updates.view().next).toBeNull();
    }
    const strange = setup(github("99.0.0-../../x"));
    await expect(strange.updates.look()).rejects.toThrow("does not understand");
    expect(strange.updates.view().next).toBeNull();
  });
});

describe("on Windows", () => {
  test("gets, checks and unpacks the new version, then ends the app", async () => {
    const { updates, root, ended } = setup();
    await updates.begin();
    await updates.idle();
    expect(updates.view().stage).toBe("Starting the new version");
    expect(JSON.parse(text(root, NEXT, ABOUT))).toMatchObject({ from: APP_VERSION, to: "99.0.0" });
    expect(fs.existsSync(path.join(root, `${NEXT}.zip`))).toBe(false);
    await expect.poll(ended, { timeout: 4_000 }).toBe(1);
  });
  test("does not take a file that was changed on the way, or one without a fingerprint", async () => {
    for (const file of [Buffer.from("pretended packagE"), Buffer.from("short"), Buffer.concat([ZIP, ZIP])]) {
      const { updates, root, ended } = setup(github("99.0.0"), {}, file);
      await updates.begin();
      await updates.idle();
      expect(updates.view()).toMatchObject({ stage: null, problem: expect.stringContaining("one piece") });
      expect(fs.readdirSync(root)).toEqual([]);
      expect(ended()).toBe(0);
    }
    for (const change of [{ digest: null }, { browser_download_url: "https://elsewhere.example/a.zip" }]) await expect(setup(github("99.0.0", change)).updates.begin()).rejects.toThrow("not complete");
  });
  test("waits for a post that goes out now or soon", async () => {
    const { ctx, updates } = setup();
    run(ctx.db, "INSERT INTO posts (status, scheduled_at, created_at, updated_at) VALUES ('approved', ?, 0, 0)", ctx.clock.now + 5 * 60_000);
    await expect(updates.begin()).rejects.toThrow("next 10 minutes");
    run(ctx.db, "UPDATE posts SET scheduled_at = ?", ctx.clock.now + 60 * 60_000);
    await updates.begin();
    await expect(updates.begin()).rejects.toThrow("running already");
    await updates.idle();
  });
  test("puts the new version in place, and the old one back with its data", () => {
    const root = folder(), data = folder();
    for (const [where, what] of [[root, "old"], [path.join(root, NEXT), "new"]] as const) for (const f of ["node/node.exe", "src/a.ts", "start.cmd"]) put(where, f, what);
    put(root, "mine.txt", "mine"); put(path.join(root, NEXT), "added.txt", "new");
    put(path.join(root, NEXT), ABOUT, JSON.stringify({ from: "1.0.0", to: "2.0.0", dataDir: data }));
    put(data, "shared.db", "before"); put(data, "b1/app.db", "before");
    keepDatabases(data);
    forward(root);
    expect([text(root, "node/node.exe"), text(root, "src/a.ts"), text(root, "start.cmd"), text(root, "added.txt"), text(root, "mine.txt")]).toEqual(["new", "new", "new", "new", "mine"]);
    expect(fs.existsSync(path.join(root, OLD, PENDING))).toBe(true);

    put(data, "shared.db", "after"); put(data, "b1/app.db", "after"); put(data, "b1/app.db-wal", "after");
    back(root);
    expect([text(root, "node/node.exe"), text(root, "src/a.ts"), text(root, "start.cmd"), text(root, "mine.txt")]).toEqual(["old", "old", "old", "mine"]);
    expect([text(data, "shared.db"), text(data, "b1/app.db"), fs.existsSync(path.join(data, "b1/app.db-wal"))]).toEqual(["before", "before", false]);
    expect(fs.existsSync(path.join(root, OLD, PENDING))).toBe(false);
    expect(JSON.parse(text(data, "last-update.json"))).toMatchObject({ ok: false, from: "1.0.0", to: "2.0.0" });
  });
  test("counts the new version as good once it runs", () => {
    const { ctx, updates, root } = setup();
    put(root, `${OLD}/${PENDING}`, JSON.stringify({ from: "0.0.1", to: APP_VERSION, dataDir: ctx.hub.env.dataDir }));
    updates.start();
    updates.stop();
    expect(fs.existsSync(path.join(root, OLD, PENDING))).toBe(false);
    expect(updates.view().last).toMatchObject({ ok: true, from: "0.0.1", to: APP_VERSION });
  });
});

describe("on a server", () => {
  const server = () => {
    const ask = folder(), said = folder();
    return { ask, said, ...setup(github("99.0.0"), { way: "server", ask, said }) };
  };
  test("the app only asks, and shows what the helper says", async () => {
    const { ctx, updates, ask, said, net } = server();
    await updates.look();
    expect(updates.view().ready).toBe(false);
    await expect(updates.begin()).rejects.toThrow("by hand");
    put(said, "ready", "");
    await updates.begin();
    expect(text(ask, "request")).toBe("");
    expect(net.calls.every((c) => c.url.host === "api.github.com")).toBe(true);
    expect(updates.view().stage).toContain("Asking");
    ctx.clock.now += 5_000;
    put(said, "status.json", JSON.stringify({ stage: "Getting version 99.0.0", at: ctx.clock.now / 1000 }));
    expect(updates.view().stage).toBe("Getting version 99.0.0");
    await expect(updates.begin()).rejects.toThrow("running already");
    put(said, "status.json", JSON.stringify({ ok: false, from: APP_VERSION, to: "99.0.0", said: "It did not start.", at: ctx.clock.now / 1000 }));
    expect(updates.view()).toMatchObject({ stage: null, problem: null, last: { ok: false, said: "It did not start." } });
  });
  test("says so when the helper is silent", async () => {
    const { ctx, updates, said } = server();
    put(said, "ready", "");
    await updates.begin();
    ctx.clock.now += 3 * 60_000;
    expect(updates.view()).toMatchObject({ stage: null, problem: expect.stringContaining("does not answer") });
  });
});

test("only the signed-in owner can look and update", async () => {
  const s = site();
  await s.login();
  expect((await s.call("GET", "/api/update")).json).toMatchObject({ version: APP_VERSION, way: "hand", ready: false });
  expect((await s.call("PUT", "/api/update", { daily: false })).json.daily).toBe(false);
  expect((await s.call("POST", "/api/update")).status).toBe(409);
  s.forget();
  for (const [method, url] of [["GET", "/api/update"], ["POST", "/api/update"], ["POST", "/api/update/look"], ["PUT", "/api/update"]] as const) expect((await s.call(method, url, method === "GET" ? undefined : {})).status).toBe(401);
});

/** deploy/update.sh with a pretended Docker and a pretended GitHub. */
const sh = process.platform === "linux" ? "/bin/sh" : process.platform === "win32" ? ["C:/Program Files/Git/bin/sh.exe"].find((f) => fs.existsSync(f)) : undefined;
describe.skipIf(!sh)("the helper on the server", { timeout: 60_000 }, () => {
  function helper(o: { broken?: "sum" | "build" | "start"; to?: string } = {}) {
    const dir = folder(), app = path.join(dir, "app"), web = path.join(dir, "web"), bin = path.join(dir, "bin"), to = o.to ?? "0.2.0";
    const version = (root: string, v: string) => {
      put(root, "src/shared/app.ts", `export const APP_VERSION = "${v}";\n`);
      put(root, "deploy/Caddyfile", "same"); put(root, "docker-compose.yml", v);
      fs.copyFileSync(path.resolve(import.meta.dirname, "../deploy/update.sh"), path.join(root, "deploy/update.sh"));
    };
    version(app, "0.1.1"); version(path.join(web, "new"), to);
    put(app, ".env", "DOMAIN=desk.example.com\n"); put(app, "only-old.txt", "old"); put(path.join(web, "new"), "only-new.txt", "new");
    put(app, "updates/ask/request", ""); fs.mkdirSync(path.join(app, "updates/said"));
    const name = `marketing-desk-${to}-server.tar.gz`;
    const slash = (p: string) => p.replaceAll("\\", "/");
    execFileSync(sh!, ["-c", `cd "$1" && tar czf ${name} new`, "sh", slash(web)]);
    put(web, "SHA256SUMS.txt", `${sum(o.broken === "sum" ? ZIP : fs.readFileSync(path.join(web, name)))}  ${name}\n`);
    put(bin, "curl", `#!/bin/sh\nfor a; do case "$p" in -o) out=$a ;; esac; p=$a; url=$a; done\ncase "$url" in */latest) printf %s "\${url%/latest}/tag/v${to}" ;; *) cp "$WEB/\${url##*/}" "$out" ;; esac\n`);
    put(bin, "docker", `#!/bin/sh\necho "$*" >> "$WEB/log"\ncase "$*" in\n"compose ps -q app") echo c1 ;;\n"inspect -f {{.Image}} c1") echo i1 ;;\ninspect*) echo marketing-desk_data ;;\n"compose build app") [ "$BROKEN" != build ] ;;\n"compose exec"*) [ "$BROKEN" != start ] || ! grep -q '${to}' docker-compose.yml ;;\nesac\n`);
    fs.chmodSync(path.join(bin, "curl"), 0o755); fs.chmodSync(path.join(bin, "docker"), 0o755);
    // Windows cannot move a folder with an open file in it. On a server, which is never Windows, the file runs from where it is.
    const script = process.platform === "win32" ? path.resolve(import.meta.dirname, "../deploy/update.sh") : path.join(app, "deploy/update.sh");
    let failed = false;
    try {
      execFileSync(sh!, ["-c", 'PATH="$(cd "$1" && pwd):$PATH"; export PATH; exec sh "$3" "$2"', "sh", slash(bin), slash(app), slash(script)], { stdio: "pipe", env: { ...process.env, WEB: slash(web), BROKEN: o.broken ?? "", WAIT: "0", TRIES: "3", NEEDED_KB: "1" } });
    } catch { failed = true; }
    const log = fs.existsSync(path.join(web, "log")) ? text(web, "log") : "";
    return { app, failed, log, status: JSON.parse(text(app, "updates/said/status.json")), door: fs.readdirSync(path.join(app, "deploy")).sort().join(), version: /"(.*)"/.exec(text(app, "src/shared/app.ts"))![1], files: fs.readdirSync(app).sort() };
  }
  test("brings the new version and keeps the settings", () => {
    const r = helper();
    expect(r.status).toMatchObject({ ok: true, from: "0.1.1", to: "0.2.0" });
    expect(r).toMatchObject({ failed: false, door: "Caddyfile,update.sh", version: "0.2.0", files: [".env", "deploy", "docker-compose.yml", "only-new.txt", "only-old.txt", "src", "updates"] });
    expect(text(r.app, ".env")).toBe("DOMAIN=desk.example.com\n");
    expect(fs.existsSync(path.join(r.app, "updates/ask/request"))).toBe(false);
    // The copy of the data comes after the app has stopped, and before the new version runs.
    const at = (s: string) => r.log.indexOf(s);
    expect(at("compose build app")).toBeLessThan(at("compose stop app"));
    expect(at("compose stop app")).toBeLessThan(at("before-update"));
    expect(at("before-update")).toBeLessThan(at("compose up -d --no-build"));
  });
  test("goes back when the new version does not start", () => {
    const r = helper({ broken: "start" });
    expect(r.status).toMatchObject({ ok: false, said: expect.stringContaining("went back") });
    expect(r).toMatchObject({ failed: true, door: "Caddyfile,update.sh", version: "0.1.1", files: [".env", "deploy", "docker-compose.yml", "only-old.txt", "src", "updates"] });
    expect(r.log).toContain("cd /data/before-update");
    expect(r.log.trim().split("\n").at(-1)).toContain("compose exec");
  });
  test("changes nothing when the file is wrong, cannot be built, or is not newer", () => {
    for (const [o, said] of [[{ broken: "sum" }, "one piece"], [{ broken: "build" }, "could not be built"], [{ to: "0.1.0" }, "newest version already"]] as const) {
      const r = helper(o);
      expect(r.status).toMatchObject({ ok: false, said: expect.stringContaining(said) });
      expect(r).toMatchObject({ failed: true, version: "0.1.1", files: [".env", "deploy", "docker-compose.yml", "only-old.txt", "src", "updates"] });
      expect(r.log).not.toContain("compose stop");
    }
  });
});

test("nothing looks for a new version any more once the app is closed", () => {
  vi.useFakeTimers();
  try {
    const { updates } = setup();
    const look = vi.spyOn(updates, "look").mockResolvedValue();
    updates.start();
    updates.stop();
    vi.advanceTimersByTime(2 * 3_600_000);
    expect(look).not.toHaveBeenCalled();
    updates.start();
    vi.advanceTimersByTime(61_000);
    expect(look).toHaveBeenCalledTimes(1);
    updates.stop();
  } finally {
    vi.useRealTimers();
  }
});

import http from "node:http";
import net from "node:net";
import os from "node:os";
import { expect, test } from "vitest";
import { all, one, run } from "../src/server/db.ts";
import { savePlace } from "../src/server/place.ts";
import { homeAddresses } from "../src/server/wifi.ts";
import { site } from "./helpers/site.ts";

// A Mac knows only one address of its own for tests. The checks of names need a second one.
const second = process.platform !== "darwin";
const WIFI = second ? "127.0.0.2" : "127.0.0.1";

const freePort = () => new Promise<number>((done) => {
  const s = net.createServer().listen(0, WIFI, () => {
    const { port } = s.address() as net.AddressInfo;
    s.close(() => done(port));
  });
});
/** Like a browser on another device. */
const knock = (port: number, path = "/api/health", host = `${WIFI}:${port}`) => new Promise<number>((done) => {
  http.get({ host: WIFI, port, path, headers: { host }, agent: false }, (r) => { r.resume(); done(r.statusCode!); }).on("error", () => done(0));
});
const v4 = (address: string, internal = false) => ({ address, internal, family: "IPv4" as const, netmask: "", mac: "", cidr: null });

async function open(addresses = [WIFI]) {
  const s = site({}, undefined, () => addresses);
  await s.login();
  const port = await freePort();
  await s.wifi.start(s.app.fetch, port);
  return { ...s, port, addresses };
}

test("only addresses of a home or an office count", () => {
  expect(homeAddresses({
    WiFi: [v4("192.168.1.20"), { address: "fe80::1", internal: false, family: "IPv6", netmask: "", mac: "", cidr: null, scopeid: 1 }],
    Ethernet: [v4("10.0.0.5")], en0: [v4("172.20.1.2")], outside: [v4("203.0.113.9"), v4("172.32.0.1"), v4("169.254.3.4"), v4("100.64.1.1")],
    lo: [v4("127.0.0.1", true)], "vEthernet (WSL)": [v4("172.21.0.1")], docker0: [v4("172.17.0.1")], "br-12ab": [v4("172.18.0.1")], utun3: [v4("10.8.0.2")], "My VPN": [v4("10.9.0.2")], Tailscale: [v4("10.1.1.1")],
  })).toEqual(["192.168.1.20", "10.0.0.5", "172.20.1.2"]);
});

test("nobody else can open the app until the owner switches it on", async () => {
  const s = await open();
  expect((await s.call("GET", "/api/wifi")).json).toEqual({ on: false, addresses: [], problem: null, seen: null });
  expect(await knock(s.port)).toBe(0);
  if (second) expect((await s.call("GET", "/api/state", undefined, { host: `${WIFI}:${s.port}` })).status).toBe(403);

  const on = await s.call("PUT", "/api/wifi", { on: true });
  expect(on.json).toMatchObject({ on: true, addresses: [`http://${WIFI}:${s.port}`], problem: null });
  expect(await knock(s.port)).toBe(200);
  // Signing in is still needed, and a website that points its own name at this address gets nothing.
  expect(await knock(s.port, "/api/businesses")).toBe(401);
  expect(await knock(s.port, "/api/health", `evil.example:${s.port}`)).toBe(403);

  expect((await s.call("PUT", "/api/wifi", { on: false })).json).toMatchObject({ on: false, addresses: [] });
  expect(await knock(s.port)).toBe(0);
  if (second) expect((await s.call("GET", "/api/state", undefined, { host: `${WIFI}:${s.port}` })).status).toBe(403);
  expect(all<{ action: string }>(s.hub.db, "SELECT action FROM audit WHERE action LIKE 'wifi%' ORDER BY id").map((a) => a.action)).toEqual(["wifi.on", "wifi.off"]);
});

test("the switch needs a sign-in, and does nothing on a server", async () => {
  const s = await open();
  s.forget();
  expect((await s.call("GET", "/api/wifi")).status).toBe(401);
  expect((await s.call("PUT", "/api/wifi", { on: true })).status).toBe(401);

  const server = site({ APP_MODE: "server" }, undefined, () => [WIFI]);
  await server.wifi.start(server.app.fetch, await freePort());
  await expect(server.wifi.set(true)).rejects.toThrow("opened from everywhere");
});

test("another device is noticed", async () => {
  const s = await open();
  await s.call("PUT", "/api/wifi", { on: true });
  expect(s.wifi.look().seen).toBeNull();
  if (!second) return;
  await new Promise<void>((done) => void http.get({ host: WIFI, port: s.port, path: "/api/health", localAddress: "127.0.0.1", agent: false }, (r) => { r.resume(); done(); }));
  expect(s.wifi.look().seen).toBe(s.clock.now);
});

test("a new address in the Wi-Fi is followed, and none is said clearly", async () => {
  const s = await open([]);
  await s.call("PUT", "/api/wifi", { on: true });
  expect(s.wifi.look().problem).toContain("not in a home or office network");
  s.addresses.push(WIFI);
  await s.wifi.refresh();
  expect(await knock(s.port)).toBe(200);
  s.addresses.pop();
  await s.wifi.refresh();
  expect(await knock(s.port)).toBe(0);
});

test("a port that is taken is a clear problem, and is tried again", async () => {
  const s = await open();
  const other = net.createServer();
  await new Promise<void>((done) => void other.listen(s.port, WIFI, done));
  await s.call("PUT", "/api/wifi", { on: true });
  expect(s.wifi.look()).toMatchObject({ on: true, addresses: [], problem: `Another program already uses the port ${s.port} at ${WIFI}.` });
  await new Promise((done) => other.close(done));
  await s.wifi.refresh();
  expect(s.wifi.look()).toMatchObject({ addresses: [`http://${WIFI}:${s.port}`], problem: null });
});

test("it stays on after a restart, but not in a copy on another computer or while another place does the work", async () => {
  const s = await open();
  await s.call("PUT", "/api/wifi", { on: true });
  await s.wifi.stop();
  expect(await knock(s.port)).toBe(0);
  await s.wifi.start(s.app.fetch, s.port);
  expect(await knock(s.port)).toBe(200);

  savePlace(s.hub, { at: "there", id: "x", name: "Server", url: "https://desk.example.com", since: 1 });
  await s.wifi.refresh();
  expect(await knock(s.port)).toBe(0);
  savePlace(s.hub, { at: "here" });

  expect(JSON.parse(one<{ value: string }>(s.hub.db, "SELECT value FROM settings WHERE key = 'wifi'")!.value)).toEqual({ computer: os.hostname() });
  run(s.hub.db, "UPDATE settings SET value = ? WHERE key = 'wifi'", JSON.stringify({ computer: "another one" }));
  await s.wifi.refresh();
  expect(s.wifi.look().on).toBe(false);
  expect(await knock(s.port)).toBe(0);
});

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { Auth } from "../src/server/auth.ts";
import { toHtml } from "../src/server/connectors/wordpress.ts";
import { all, run } from "../src/server/db.ts";
import { unproven } from "../src/server/inbox.ts";
import { parsePage } from "../src/server/page.ts";
import { openVault, Vault } from "../src/server/vault.ts";
import { ADDRESS } from "../src/shared/contacts.ts";
import { findProblems, textLength } from "../src/shared/limits.ts";
import { ALL_TOPICS, arrange, composeUrl, network, NETWORKS, TYPES, WORLDWIDE } from "../src/shared/networks.ts";
import { localToUtc, utcToLocal } from "../src/shared/time.ts";
import { testApp } from "./helpers/app.ts";

test("planned times follow the clock of the business, also when daylight saving changes", () => {
  expect(new Date(localToUtc("2026-07-01T09:00", "Europe/Bucharest")).toISOString()).toBe("2026-07-01T06:00:00.000Z");
  expect(new Date(localToUtc("2026-12-01T09:00", "Europe/Bucharest")).toISOString()).toBe("2026-12-01T07:00:00.000Z");
  expect(utcToLocal(localToUtc("2027-03-28T03:30", "Europe/Bucharest"), "Europe/Bucharest")).toBe("2027-03-28T04:30"); // this half hour does not exist
  expect(utcToLocal(localToUtc("2026-10-25T03:30", "Europe/Bucharest"), "Europe/Bucharest")).toBe("2026-10-25T03:30"); // this one happens twice
  for (const zone of ["Asia/Kolkata", "America/St_Johns", "Australia/Lord_Howe", "Pacific/Kiritimati"]) expect(utcToLocal(localToUtc("2027-04-04T12:15", zone), zone)).toBe("2027-04-04T12:15");
  expect(() => localToUtc("2026-02-30T10:00", "UTC")).toThrow();
});

test("saved secrets are unreadable without the key and cannot be changed unnoticed", () => {
  const vault = new Vault(Buffer.alloc(32, 7));
  const sealed = vault.encrypt("sk-very-secret-ключ");
  expect(sealed).not.toContain("secret");
  expect(vault.decrypt(sealed)).toBe("sk-very-secret-ключ");
  expect(vault.encrypt("same")).not.toBe(vault.encrypt("same"));
  expect(() => new Vault(Buffer.alloc(32, 8)).decrypt(sealed)).toThrow(/cannot be read/);
  const parts = sealed.split(".");
  parts[3] = Buffer.from("changed").toString("base64url");
  expect(() => vault.decrypt(parts.join("."))).toThrow();
  const { env } = testApp();
  expect(openVault(env).decrypt(openVault(env).encrypt("x"))).toBe("x");
});

test("on a server only someone with the setup code can create the login", async () => {
  const ctx = testApp({ env: { APP_MODE: "server" } });
  const auth = new Auth(ctx.hub);
  const code = fs.readFileSync(path.join(ctx.hub.env.dataDir, "setup-code.txt"), "utf8").trim();
  await expect(auth.setup({ name: "Eve", password: "long-enough-1" }, "1.1.1.1")).rejects.toThrow(/code/i);
  await expect(auth.setup({ name: "Eve", password: "long-enough-1", code: "WRONG" }, "1.1.1.1")).rejects.toThrow(/code/i);
  const user = await auth.setup({ name: "Owner", password: "long-enough-1", code }, "2.2.2.2");
  expect(user.name).toBe("Owner");
  expect(fs.existsSync(path.join(ctx.hub.env.dataDir, "setup-code.txt"))).toBe(false);
  await expect(auth.setup({ name: "Second", password: "long-enough-1", code }, "2.2.2.2")).rejects.toThrow();
});

test("login: passwords and session tokens are stored hashed, guessing is slowed down, sessions end", async () => {
  const ctx = testApp();
  const auth = new Auth(ctx.hub);
  const user = await auth.setup({ name: "Owner", password: "correct-horse" }, "local");
  expect(JSON.stringify(all(ctx.hub.db, "SELECT * FROM users"))).not.toContain("correct-horse");
  const { token } = auth.startSession(user);
  expect(JSON.stringify(all(ctx.hub.db, "SELECT * FROM sessions"))).not.toContain(token);
  expect(auth.readSession(token)?.name).toBe("Owner");
  expect(auth.readSession(`${token}x`)).toBeNull();
  expect((await auth.login({ name: "Owner", password: "correct-horse" }, "a")).name).toBe("Owner");
  let blocked = "";
  for (let i = 0; i < 12 && !/wait|too many|again in/i.test(blocked); i++) blocked = await auth.login({ name: "Owner", password: `guess-${i}` }, "b").then(() => "", (e: Error) => e.message);
  expect(blocked).toMatch(/wait|too many|again in/i);
  await expect(auth.login({ name: "Owner", password: "correct-horse" }, "b")).rejects.toThrow();
  ctx.clock.now += 31 * 86_400_000;
  expect(auth.readSession(token)).toBeNull();
}, 20_000);

test("text length is counted the way each network counts", () => {
  expect(textLength("👨‍👩‍👧‍👦é", { count: "graphemes" })).toBe(2);
  expect(textLength("👨‍👩‍👧‍👦", {})).toBe(11);
  expect(textLength(`Look: https://example.com/${"a".repeat(200)}`, { linkLength: 23 })).toBe(29);
  const limits = { text: 10, textWithMedia: 5, media: 1, mediaTypes: ["image/png"], mediaSize: 100, needsTitle: true };
  const problems = findProblems("Shop", limits, { title: "", text: "1234567", media: [{ name: "a.gif", mime: "image/gif", size: 5 }, { name: "b.png", mime: "image/png", size: 500 }] });
  expect(problems.join(" ")).toMatch(/2 characters too long.*title is needed.*at most 1 file\..*a\.gif.*b\.png/);
  expect(findProblems("Shop", { ...limits, needsTitle: false }, { title: "", text: "fine", media: [] })).toEqual([]);
});

test("the network list in the app and NETWORKS.md say the same", () => {
  // Worldwide has one table for each type. The other countries share one table, which names country and type.
  let heading = "";
  const doc: string[] = [];
  for (const line of fs.readFileSync("NETWORKS.md", "utf8").split("\n")) {
    heading = /^#+ (.+)/.exec(line)?.[1]!.trim() ?? heading;
    const m = /^\| (?:([^|]+) \| ([^|]+) \| )?([^|]+) \| ([^|]+) \| ([ABCD])(?: ✔)? \| (\d) \|/.exec(line);
    if (m) doc.push([m[1] ?? WORLDWIDE, m[2] ?? heading, m[3], m[4], m[5], m[6]].join("|"));
  }
  const app = NETWORKS.map((n) => [n.country, TYPES[n.type][0], n.name, n.theme, n.grade, n.wave].join("|"));
  expect(app.filter((x) => !doc.includes(x))).toEqual([]);
  expect(doc.filter((x) => !app.includes(x))).toEqual([]);
  expect(new Set(NETWORKS.map((n) => n.id)).size).toBe(NETWORKS.length);
});

test("the networks can be sorted by country, type and theme", () => {
  const byCountry = arrange(NETWORKS, "country");
  const titles = byCountry.map((g) => g.title);
  expect(titles[0]).toBe(WORLDWIDE);
  expect(titles.slice(1)).toEqual([...titles.slice(1)].sort((a, b) => a.localeCompare(b, "en")));
  const byType = arrange(NETWORKS, "type");
  expect(byType.map((g) => g.title)).toEqual(Object.values(TYPES).map((t) => t[0]).filter((t) => t !== TYPES.tool[0]));
  const byTheme = arrange(NETWORKS, "theme");
  expect(byTheme[0]!.title).toBe(ALL_TOPICS);
  expect(NETWORKS.filter((n) => !n.theme.trim() || n.theme.length > 32)).toEqual([]);
  for (const groups of [byCountry, byType, byTheme]) expect(groups.flatMap((g) => g.list.map((n) => n.id)).sort()).toEqual(NETWORKS.map((n) => n.id).sort());
  // Inside a country the types keep their order, and the well-known networks stay first.
  const order = Object.keys(TYPES);
  for (const g of byCountry) expect(g.list.map((n) => order.indexOf(n.type))).toEqual(g.list.map((n) => order.indexOf(n.type)).sort((a, b) => a - b));
  expect(byCountry[0]!.list[0]!.id).toBe("facebook");
  // Networks where sanctions rules may apply stay off until the owner allows them, also the new ones.
  expect(NETWORKS.filter((n) => ["Russia", "Iran"].includes(n.country) && !n.restricted)).toEqual([]);
});

test("addresses for posting by hand carry the text safely", () => {
  for (const n of NETWORKS) {
    const url = composeUrl(n, { text: 'Tea & cake? 50% "off" #now', title: "Ä & B" });
    if (n.grade === "D") expect(url, n.id).toBeTruthy();
    if (url) expect(new URL(url).protocol, n.id).toMatch(/^https?:$/);
  }
  const x = new URL(composeUrl(network("x")!, { text: "Tea & cake #now", title: "" })!);
  expect(x.searchParams.get("text")).toBe("Tea & cake #now");
  expect(composeUrl(network("x")!, { text: "a".repeat(9000), title: "" })!.length).toBeLessThan(200);
});

test("a damaged database step is undone completely", async () => {
  const ctx = testApp();
  const { transaction } = await import("../src/server/db.ts");
  expect(() => transaction(ctx.db, () => {
    run(ctx.db, "INSERT INTO settings VALUES ('a', '1')");
    throw new Error("stop");
  })).toThrow("stop");
  expect(all(ctx.db, "SELECT * FROM settings WHERE key = 'a'")).toEqual([]);
});

test("many guesses at the same moment count one by one, and the right password still works later", async () => {
  const ctx = testApp();
  const auth = new Auth(ctx.hub);
  const user = await auth.setup({ name: "Owner", password: "correct-horse" }, "local");
  const words = async (tries: Promise<unknown>[]) => (await Promise.allSettled(tries)).map((r) => (r.status === "rejected" ? (r.reason as Error).message : "in"));
  const all20 = await words(Array.from({ length: 20 }, (_, i) => auth.login({ name: "Owner", password: `guess-${i}` }, "far away")));
  expect(all20.filter((m) => /not correct/.test(m))).toHaveLength(5);
  expect(all20.filter((m) => /Too many attempts/.test(m))).toHaveLength(15);
  ctx.clock.now += 3_600_000;
  expect(await words([auth.login({ name: "Owner", password: "correct-horse" }, "far away")])).toEqual(["in"]);
  // Somebody at an open screen cannot try out passwords either.
  const changes = await words(Array.from({ length: 8 }, (_, i) => auth.changePassword(user, `guess-${i}`, "a-new-password")));
  expect(changes.filter((m) => /not correct/.test(m))).toHaveLength(5);
  ctx.clock.now += 3_600_000;
  expect(await words([auth.changePassword(user, "correct-horse", "a-new-password")])).toEqual(["in"]);
}, 20_000);

test("texts made to keep the app busy are done at once", () => {
  const start = performance.now();
  const n = 400_000;
  expect(ADDRESS.test(`${"a".repeat(n)}@`)).toBe(false);
  expect(ADDRESS.test("ana@shop.example")).toBe(true);
  expect(unproven("a".repeat(n) + "!".repeat(n) + "x", "")).toEqual([]);
  expect(unproven("Write to ana@shop.example, or call 555.", "")).toEqual(["ana@shop.example", "555"]);
  expect(toHtml("[".repeat(100_000)).length).toBeGreaterThan(100_000);
  toHtml(" *a".repeat(30_000));
  for (const bad of ["<", "<meta ", "<a ", "<a href=x>", "<!--", "<script", "<script>", "<title ", "<title>", "<head>", "</", " content=\"", "<img src='", "&", "<svg><"]) parsePage(bad.repeat(n / bad.length), "https://a.example/");
  expect(performance.now() - start).toBeLessThan(6_000);
}, 20_000);

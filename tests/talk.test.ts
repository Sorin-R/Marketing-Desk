import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { all, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { isCommon, jumps, speaksOf } from "../src/shared/talk.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks, fakeWebsite } from "./helpers/fake-competitors.ts";

const DAY = 86_400_000;
interface Post { id: string; by: string; text: string; at: number }

test("a name is found whole, with accents, as a hashtag, and not inside other words", () => {
  for (const yes of ["Lunch at the Café Zoë's place!", "I love CAFE ZOE", "#CafeZoe is open", "café   zoë"]) expect(speaksOf(yes, ["Café Zoë"]), yes).toBe(true);
  for (const yes of ["Zoë's Kitchen", "zoes kitchen is nice", "ZOE’S KITCHEN’s bread"]) expect(speaksOf(yes, ["Zoë's Kitchen"]), yes).toBe(true);
  for (const no of ["Zoe has a cafe", "cafe zoeller", "", "cafe"]) expect(speaksOf(no, ["Café Zoë"]), no).toBe(false);
  expect(speaksOf("スープ屋 is great", ["スープ屋"])).toBe(true);
  expect([isCommon(["Ladle"]), isCommon(["The Ladle"]), isCommon(["Harboursoups"])]).toEqual([true, false, false]);
  expect([jumps(4, 0), jumps(5, 0), jumps(5, 2), jumps(9, 3), jumps(9, null)]).toEqual([false, true, false, true, false]);
});

async function start(said: Post[], toots: Post[] = []) {
  const net = fakeNetworks(), asked: string[] = [];
  const state = { said, toots, maySearch: true };
  net.onRequest = (url) => {
    const q = url.searchParams;
    if (url.pathname.endsWith("createSession")) return Response.json({ did: "did:plc:me", handle: "corner.example", accessJwt: "jwt" });
    if (url.pathname.endsWith("app.bsky.feed.searchPosts")) {
      asked.push(`${url.host} ${q.get("q")} ${q.get("since")!.slice(0, 10)}`);
      const word = q.get("q")!.replaceAll('"', "").toLowerCase();
      return Response.json({ posts: state.said.filter((p) => p.at >= Date.parse(q.get("since")!) && p.text.toLowerCase().includes(word.split(" ")[0]!)).map((p) => ({ uri: `at://did:plc:${p.by}/app.bsky.feed.post/${p.id}`, author: { handle: p.by }, record: { text: p.text, createdAt: new Date(p.at).toISOString() } })) });
    }
    const toot = (p: Post) => ({ id: p.id, uri: `https://m.example/${p.id}`, created_at: new Date(p.at).toISOString(), content: `<p>${p.text}</p>`, url: `https://m.example/@${p.by}/${p.id}`, account: { acct: p.by } });
    const tag = /timelines\/tag\/(.+)$/.exec(url.pathname)?.[1];
    if (tag) { asked.push(`${url.host} #${decodeURIComponent(tag)}`); return Response.json(state.toots.filter((p) => p.text.toLowerCase().includes(`#${tag}`)).map(toot)); }
    if (url.pathname.endsWith("/api/v2/search")) return state.maySearch ? Response.json({ statuses: state.toots.map(toot) }) : Response.json({ error: "This action is outside the authorized scopes" }, { status: 403 });
    if (url.pathname.endsWith("verify_credentials")) return Response.json({ id: "1", acct: "corner" });
    if (url.pathname.endsWith("/api/v2/instance")) return Response.json({});
    return undefined;
  };
  const ctx = testApp({ fetch: net.fetch, allowPrivatePages: true });
  ctx.clock.now = Date.parse("2026-12-20T09:00:00Z");
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen" });
  const c = new Competitors(ctx, new Llm(ctx));
  c.visitor.gap = 0;
  // Without an own Mastodon, the app would ask the largest server.
  const data = c.visitor.data;
  c.visitor.data = (async (address: string) => (address.startsWith("https://mastodon.social/") ? (await net.fetch(address)).json() : data.call(c.visitor, address))) as typeof data;
  later(() => c.stop());
  const id = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('Soup House', '', '', 1)").id;
  run(ctx.db, "INSERT INTO competitor_places (competitor_id, kind, handle, url, next_at) VALUES (?, 'bluesky', 'souphouse.example', 'https://bsky.app/profile/souphouse.example', ?)", id, ctx.clock.now + 900 * DAY);
  return { ctx, c, id, state, asked };
}
const talk = (n: number, at: number, text = "I had lunch at Soup House today", by = `guest${n}.example`): Post => ({ id: `p${n}`, by, text, at });

test("nothing is asked before the owner wants it, and then mentions are counted for each name", async () => {
  const now = Date.parse("2026-12-20T09:00:00Z");
  const { ctx, c, id, state, asked } = await start([
    talk(1, now - DAY), talk(2, now - 9 * DAY), talk(3, now - 20 * DAY, "Corner Kitchen has the best bread"),
    // Their own post, one about other soup, and one that is too old.
    talk(4, now - DAY, "Soup House is open on Sunday", "souphouse.example"), talk(5, now - DAY, "Soup in my house"), talk(6, now - 40 * DAY),
  ], [talk(7, now - 2 * DAY, "Lunch! #souphouse")]);
  await c.tick();
  expect([asked, c.talk.view(5).on, c.view().talk]).toEqual([[], false, null]);
  c.talk.turn(true);
  await c.talk.idle();
  // Without an own channel: hashtags on Mastodon only, and a note says what is missing.
  expect(asked).toEqual(["mastodon.social #cornerkitchen", "mastodon.social #souphouse"]);
  expect(c.talk.view(5).notes).toEqual([{ source: "bluesky", connect: true, text: expect.stringContaining("Connect your own Bluesky") }, { source: "mastodon", connect: true, text: expect.stringContaining("#cornerkitchen") }]);
  expect(c.talk.view(5).mentions).toEqual([expect.objectContaining({ who: id, source: "mastodon", text: "Lunch! #souphouse", author: "guest7.example" })]);

  await connectAccount(ctx, "bluesky", { handle: "corner.example", password: "app-password-1" });
  await c.talk.read(true);
  expect(asked.at(-3)).toMatch(/^bsky\.social "(Corner Kitchen|Soup House)" 2026-12-13$/);
  // The names are new again after the switch was off, so the app looks back four weeks.
  c.talk.turn(false);
  c.talk.turn(true);
  await c.talk.idle();
  expect(asked.at(-3)).toMatch(/2026-11-22$/);
  const { rows, mentions, weeks } = c.talk.view(5);
  expect(weeks).toHaveLength(5);
  expect(rows.map((r) => [r.who, r.name, r.week, r.month, Math.round(r.share!), r.weeks, r.jump])).toEqual([[0, "Corner Kitchen", 0, 1, 25, [null, 0, 1, 0, 0], false], [id, "Soup House", 2, 3, 75, [null, 0, 0, 1, 2], false]]);
  expect(mentions.map((m) => m.text)).not.toContain("Soup House is open on Sunday");

  // Deleted there is deleted here, and what is about somebody else stays away.
  state.said = state.said.filter((p) => p.id !== "p1");
  c.talk.hide(c.talk.view(5).mentions.find((m) => m.source === "mastodon")!.id);
  await c.talk.read(true);
  expect(c.talk.view(5).rows[1]).toMatchObject({ week: 0, month: 1 });
  // With another word, old finds that no longer fit go, and the search goes back again.
  c.talk.setWords(id, "Soup House London, Souphouse Ltd");
  await c.talk.idle();
  expect(c.talk.view(5).rows[1]).toMatchObject({ words: ["Soup House London", "Souphouse Ltd"], month: 0 });
  expect(() => c.talk.setWords(id, " , ")).toThrow("at least one name");
  c.remove(id);
  expect(all(ctx.db, "SELECT * FROM talk_mentions WHERE who = ?", id)).toEqual([]);
});

test("a jump is told once: an event for a competitor, a message for the own business", async () => {
  const now = Date.parse("2026-12-20T09:00:00Z");
  const { ctx, c, id, state } = await start([talk(1, now - 10 * DAY), talk(2, now - 17 * DAY)]);
  await connectAccount(ctx, "bluesky", { handle: "corner.example", password: "app-password-1" });
  c.events.set({ quiet: [], wish: "", ai: false, limit: 5, phone: "now" });
  c.talk.turn(true);
  await c.talk.idle();
  expect(c.events.of(id)).toEqual([]);
  state.said.push(...[10, 11, 12, 13, 14, 15].map((n) => talk(n, now + n * 60_000)), ...[20, 21, 22, 23, 24].map((n) => talk(n, now + n * 60_000, "Corner Kitchen gives away bread")));
  ctx.clock.now += 7 * 3_600_000;
  await c.tick();
  expect(c.events.of(id)).toMatchObject([{ kind: "talk", title: "People talk about them: 6 times in seven days, in a usual week about once", after: "Bluesky: 6" }]);
  // What private people wrote is in no event.
  expect(JSON.stringify([c.events.of(id), c.material()])).not.toContain("I had lunch");
  expect(c.view().talk).toEqual({ week: 5, usual: 0 });
  const mine = c.forPhone(0).filter((m) => m.about.startsWith("talk:"));
  expect(mine).toEqual([{ about: expect.stringMatching(/^talk:own:\d+$/), text: expect.stringContaining("5 times in seven days") }]);
  ctx.clock.now += DAY;
  await c.tick();
  expect([c.events.of(id).length, c.forPhone(0).filter((m) => m.about.startsWith("talk:"))]).toEqual([1, mine]);
  // A competitor that is added later is no jump, although everything about it is new.
  state.said.push(...[30, 31, 32, 33, 34, 35, 36].map((n) => talk(n, ctx.clock.now - (n - 29) * 3 * DAY, "The Ladle was good")));
  const ladle = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('The Ladle', '', '', 1)").id;
  await c.tick();
  expect(c.talk.view(5).rows.find((r) => r.who === ladle)).toMatchObject({ month: 7, jump: false });
  // After 90 days only the numbers stay.
  ctx.clock.now += 95 * DAY;
  await c.tick();
  expect(all(ctx.db, "SELECT * FROM talk_mentions WHERE text <> '' OR author <> ''")).toEqual([]);
  expect(c.talk.view(52).rows.find((r) => r.who === id)!.weeks.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(8);
});

test("news lists of the owner, a Mastodon key without the right to search, and a wrong address", async () => {
  const now = Date.parse("2026-12-20T09:00:00Z");
  const { ctx, c, id, state, asked } = await start([], [talk(7, now - 2 * DAY, "Soup House again"), talk(8, now - 2 * DAY, "Our place #souphouse", "souphouse")]);
  run(ctx.db, "INSERT INTO competitor_places (competitor_id, kind, handle, url, next_at) VALUES (?, 'mastodon', 'souphouse@m.example', 'https://m.example/@souphouse', ?)", id, now + 900 * DAY);
  await connectAccount(ctx, "mastodon", { server: "https://m.example", token: "toot-key" });
  c.talk.turn(true);
  await c.talk.idle();
  expect(asked).toContain("m.example #souphouse");
  expect(c.talk.view(5)).toMatchObject({ notes: [{ source: "bluesky" }], mentions: [{ text: "Soup House again" }] });
  state.maySearch = false;
  await c.talk.read(true);
  expect(c.talk.view(5).notes[1]).toMatchObject({ source: "mastodon", text: expect.stringContaining("read:search") });

  const paper = await fakeWebsite();
  later(paper.close);
  paper.news = [{ title: "Soup House opens in the old town", at: now - DAY }, { title: "Rain on Sunday", at: now - DAY }];
  await expect(c.talk.addFeed(`${paper.url}/none`)).rejects.toThrow();
  await c.talk.addFeed(`${paper.url}/feed/`);
  await c.talk.idle();
  await c.talk.read(true);
  expect(c.talk.view(5).mentions.filter((m) => m.source === "news")).toMatchObject([{ who: id, where: "127.0.0.1", text: "Soup House opens in the old town" }]);
  await expect(c.talk.addFeed(`${paper.url}/feed/`)).rejects.toThrow("here already");
  c.talk.removeFeed(c.talk.view(5).feeds[0]!.id);
  expect(c.talk.view(5).mentions.filter((m) => m.source === "news")).toEqual([]);
});

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { saveBrain } from "../src/server/brain.ts";
import { Competitors } from "../src/server/competitors.ts";
import { one, run } from "../src/server/db.ts";
import { assetFor, Downloader } from "../src/server/downloader.ts";
import { whyNot } from "../src/server/fetched.ts";
import { Llm } from "../src/server/llm/service.ts";
import { isProfile, keywordsIn, linksIn, networkOf } from "../src/shared/fetched.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { fakeFetch, later, testApp, testHub } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";

const FAKE = path.resolve("tests/helpers/fake-downloader.mjs");
const TIKTOK = "https://www.tiktok.com/@souphouse/video/123";
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WATCHED = {
  whose: "none", shown: "", kind: "video", title: "A soup riddle", summary: "Somebody asks which soup it is.", date: "", prices: [{ name: "Lunch", price: "£4.90", was: "" }], offers: [], matters: "yes", why: "It got 91000 views and 4200 likes. Another one got 555000.", move: "Ask your guests a riddle.", people: [], faces: false,
  opening: "A question.", parts: ["A question", "The answer"], screen: [], worked: "People may wait for the answer.", sound: "none",
};

async function setup(o: { helper?: false } = {}) {
  const asked: string[] = [], state = { answer: WATCHED };
  const server = await serve(likeOpenAi((req, res) => {
    const content = req.json.messages.at(-1).content;
    asked.push(typeof content === "string" ? content : content.filter((c: any) => c.text).map((c: any) => c.text).join("\n"));
    streamAnswer(res, { text: JSON.stringify(state.answer) });
  }));
  later(server.close);
  const ctx = testApp({ fetch: fakeNetworks().fetch, allowPrivatePages: true }), log = path.join(ctx.hub.env.dataDir, "started.txt");
  if (o.helper !== false) ctx.hub.helper = [process.execPath, FAKE, log, "-"];
  const llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1 });
  run(ctx.hub.db, "UPDATE llm_connections SET capabilities = ?", JSON.stringify({ vision: true }));
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "A soup shop in Leith." });
  const c = new Competitors(ctx, llm);
  later(() => c.stop());
  c.links.start();
  const started = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; env: string[]; cwd: string }) : []);
  const get = async (url: string) => { const { id } = c.links.get(url); await c.links.idle(); return c.links.one(id); };
  const search = async (words: string, where = "") => { c.links.search(words, where); await c.links.idle(); return c.links.view(); };
  const rival = (name: string, kind: string, handle: string) => { const id = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES (?, '', '', ?)", name, ctx.now()).id; run(ctx.db, "INSERT INTO competitor_places (competitor_id, kind, handle, url, seen, next_at) VALUES (?, ?, ?, '', '[]', 0)", id, kind, handle); return id; };
  return { ctx, c, asked, state, started, get, search, rival };
}
const add = (c: Competitors, linkId: string, more: object = {}) => c.finds.add({ about: { name: "A video", form: "video", competitorId: null, note: "", seconds: 24, postId: null, linkId, ...more }, views: [JPG], sound: null, file: null });

test("addresses: what is a link, a profile, a keyword", () => {
  expect(linksIn(` ${TIKTOK} `)).toEqual([TIKTOK]);
  expect(linksIn("https://youtu.be/abc\nwww.instagram.com/reel/xyz/")).toEqual(["https://youtu.be/abc", "https://www.instagram.com/reel/xyz/"]);
  for (const no of ["", "Hello guests", `Look at ${TIKTOK}`, "javascript:alert(1)", "file:///c:/x", "souphouse.example"]) expect(linksIn(no)).toEqual([]);
  for (const yes of ["https://www.tiktok.com/@a", "https://www.youtube.com/@a/videos", "https://www.youtube.com/channel/UC1", "https://www.youtube.com/playlist?list=1", "https://www.instagram.com/a/", "https://x.com/a", "https://www.facebook.com/a"]) expect([yes, isProfile(yes)]).toEqual([yes, true]);
  for (const no of [TIKTOK, "https://vm.tiktok.com/ZM123/", "https://youtu.be/abc", "https://www.youtube.com/watch?v=1", "https://www.youtube.com/shorts/1", "https://www.instagram.com/reel/a/", "https://x.com/a/status/1", "https://www.facebook.com/watch?v=1", "https://fb.watch/abc/", "https://www.facebook.com/a/videos/1", "https://vimeo.com/1"]) expect([no, isProfile(no)]).toEqual([no, false]);
  expect([TIKTOK, "https://youtu.be/a", "https://fb.watch/a", "https://www.dailymotion.com/video/a", "https://nottiktok.com/a"].map(networkOf)).toEqual(["TikTok", "YouTube", "Facebook", "dailymotion.com", "nottiktok.com"]);
  expect(keywordsIn("Soup,  lunch  deals\nsoup; ")).toEqual(["soup", "lunch deals"]);
});

test("a link becomes a file, with everything that stands beside the video, and the app knows whose it is", async () => {
  const { ctx, c, started, get, rival, asked } = await setup();
  const house = rival("Soup House", "tiktok", "SoupHouse");
  const v = await get(TIKTOK);
  expect(v).toMatchObject({ state: "ready", problem: null, competitorId: house, files: [{ kind: "video", type: "video/mp4" }], info: { network: "TikTok", by: "Soup House", byUrl: "https://www.tiktok.com/@souphouse", views: 91_000, likes: 4_200, comments: 31, seconds: 24, at: Date.parse("2026-12-20T09:00:00Z") } });
  // The title only repeats the beginning of the text.
  expect(v.info!.title).toBe("Which soup is this? #soup Lunch for £4.90 until Friday.");
  const file = c.links.file(v.id, 0);
  expect(fs.readFileSync(file.path, "utf8")).toBe(`h264-1.mp4 of ${TIKTOK}`);
  expect(path.relative(ctx.env.dataDir, file.path)).toMatch(/^fetched/);

  // It gets no logins, no settings and nothing secret, stays with the networks that it knows, and the address can never be an option.
  const [first] = started();
  expect(first!.args.slice(-2)).toEqual(["--", TIKTOK]);
  for (const o of ["--ignore-config", "--no-cookies", "--no-cookies-from-browser", "--no-plugin-dirs", "--no-remote-components", "--no-playlist"]) expect(first!.args).toContain(o);
  expect(first!.args[first!.args.indexOf("--ies") + 1]).toBe("default,-generic");
  const ours = first!.env.filter((k) => !/^(path|systemroot|windir|comspec|lang|te?mp|tmpdir|pythonutf8|.*_proxy|systemdrive|homedrive|homepath|logonserver|userdomain|username|userprofile|programfiles|pathext|os|__.*|pwd|shlvl|_)$/i.test(k));
  expect(ours).toEqual([]);
  expect(fs.existsSync(first!.cwd)).toBe(false);

  const id = add(c, v.id);
  await c.finds.idle();
  const find = c.finds.view().finds.find((f) => f.id === id)!;
  // The channel says whose it is, although the AI could not tell.
  expect(find).toMatchObject({ state: "done", competitorId: house, link: { url: TIKTOK, network: "TikTok", by: "Soup House" } });
  expect(find.read!.date).toBe("2026-12-20");
  expect(find.read!.prices).toEqual([expect.objectContaining({ name: "Lunch", amount: 4.9, currency: "GBP" })]);
  // Numbers that stand beside the video may be named. An invented one may not.
  expect(find.read!.why).toContain("91000");
  expect(find.read!.why).not.toContain("555000");
  expect(asked[0]).toContain("in the channel “Soup House”");
  expect(asked[0]).toContain('"views": 91000');
  c.links.remove(v.id);
  await c.links.idle();
  await expect.poll(() => fs.existsSync(file.path)).toBe(false);
  expect(() => c.links.one(v.id)).toThrow("no longer here");
});

test("picture and sound can come in two files, and Instagram gives no address of the channel", async () => {
  const { c, get } = await setup();
  const v = await get("https://www.instagram.com/reel/apart/");
  expect(v.files.map((f) => [f.kind, f.type])).toEqual([["video", "video/mp4"], ["sound", "audio/mp4"]]);
  expect(v.info).toMatchObject({ network: "Instagram", by: "the.ladle", byUrl: "https://www.instagram.com/the.ladle/", name: "Video by the.ladle", title: "", views: null, at: Date.parse("2026-12-20") });
  expect(v.competitorId).toBeNull();
  expect(() => c.links.file(v.id, 2)).toThrow("no longer here");
});

test("the name of a video is short, and never a number or a piece of an address", async () => {
  const { c, get, asked } = await setup();
  const none = await get("https://www.tiktok.com/@souphouse/video/no-words"), some = await get("https://www.tiktok.com/@souphouse/video/address");
  expect([none.info!.name, none.info!.title]).toEqual(["Video by Soup House", ""]);
  expect([some.info!.name, some.info!.title]).toEqual(["Before/after #soup", "Before/after #soup Book at https://souphouse.example/ Our chef cooks for you"]);
  add(c, none.id, { name: "TikTok video" });
  add(c, some.id, { name: "TikTok video" });
  await c.finds.idle();
  expect(c.finds.view().finds.map((f) => f.name).sort()).toEqual(["Before/after #soup", "Video by Soup House"]);
  expect(asked.some((a) => a.includes("#7047596209028074758"))).toBe(false);
});

test("a video of somebody who is not on the list yet: the owner can add the channel with it", async () => {
  const { c, get } = await setup();
  // There is no competitor at all. With a link that is no reason to say no.
  const v = await get(TIKTOK), id = add(c, v.id);
  await c.finds.idle();
  expect(c.finds.view().finds[0]).toMatchObject({ id, state: "asks", competitorId: null, link: { by: "Soup House", byUrl: "https://www.tiktok.com/@souphouse" } });
  expect(() => add(c, "nothing")).toThrow("no longer here");
  expect(() => c.finds.add({ about: { name: "x", form: "video", competitorId: null, note: "", seconds: 2, postId: null, linkId: null }, views: [JPG], sound: null, file: null })).toThrow("Add a competitor first");
});

test("the channel of a video counts more than a name that can be seen in it", async () => {
  const { c, get, rival, state } = await setup();
  const ladle = rival("The Ladle", "instagram", "theladle"), house = rival("Soup House Leith", "bluesky", "souphouse.example");
  const see = async () => { const v = await get(TIKTOK), id = add(c, v.id); await c.finds.idle(); return c.finds.view().finds.find((f) => f.id === id)!; };
  // Somebody else shows the logo of The Ladle.
  state.answer = { ...WATCHED, whose: "c2", shown: "The Ladle" };
  expect(await see()).toMatchObject({ state: "asks", competitorId: null, read: { guess: ladle } });
  // A channel that the app did not know yet, but with the name of a competitor.
  state.answer = { ...WATCHED, whose: "c1", shown: "" };
  expect(await see()).toMatchObject({ state: "done", competitorId: house });
});

test("when there is no video, the owner reads why, and what to do instead", async () => {
  const { c, get, started } = await setup();
  const failed = async (url: string) => { const v = await get(url); expect(v.state).toBe("failed"); return v.problem; };
  expect(await failed("https://www.instagram.com/reel/signed-in/")).toContain("Instagram does not hand out videos to this computer right now");
  expect(await failed("https://www.facebook.com/watch/sign-in-only")).toContain("only to people who are signed in");
  expect(await failed("https://www.tiktok.com/@a/video/gone")).toContain("no longer there");
  expect(await failed("https://souphouse.example/unknown")).toContain("does not know this address");
  expect(await failed("https://vimeo.com/too-long")).toContain("longer than ten minutes");
  const before = started().length;
  expect(() => c.links.get("https://www.tiktok.com/@souphouse")).toThrow("not of one video");
  for (const bad of ["hello", "https://a:b@tiktok.com/x/y", "http://localhost/x", `${TIKTOK} ${TIKTOK}4`]) expect(() => c.links.get(bad)).toThrow(/Paste the link/);
  expect(started()).toHaveLength(before);
  expect(whyNot("ERROR: Sign in to confirm you're not a bot", "YouTube").say).toContain("does not hand out videos to this computer right now");
  expect(whyNot("ERROR: This video is DRM protected", "X").say).toContain("locked");
  expect(whyNot("ERROR: something nobody has seen", "TikTok")).toMatchObject({ again: true });
});

test("closing the window stops a download, and nothing stays behind", async () => {
  const { ctx, c, started } = await setup();
  const { id } = c.links.get("https://www.tiktok.com/@a/video/slow");
  await expect.poll(() => started().length, { timeout: 5_000 }).toBe(1);
  const t = Date.now();
  c.links.remove(id);
  await expect.poll(() => fs.readdirSync(path.join(ctx.env.dataDir, "fetched")), { timeout: 8_000 }).toEqual([]);
  await expect.poll(() => fs.readdirSync(path.join(ctx.hub.env.dataDir, "downloader")), { timeout: 8_000 }).toEqual([]);
  expect(Date.now() - t).toBeLessThan(10_000);
}, 20_000);

test("keywords: the videos about them, and who makes them", async () => {
  const { c, search, started, rival, ctx } = await setup();
  const bowl = rival("Bowl Town", "youtube", `UC${"c".repeat(22)}`);
  const v = await search("soup, lunch deals", "Leith");
  expect(v).toMatchObject({ working: null, problem: null, last: { words: "soup, lunch deals", where: "Leith" } });
  expect(started().map((s) => s.args.at(-1))).toEqual(["ytsearch25:soup Leith", "ytsearch25:lunch deals Leith"]);
  // The most watched first, each only once. Live ones and broken entries are left out.
  expect(v.last!.videos.map((x) => [x.title, x.views, x.words.length])).toEqual([["Three soups in ten minutes", 48_200, 2], ["The mistake that everybody makes with stock", 9_100, 2], ["A day in our kitchen", 3_300, 2], ["Cheap lunch ideas", null, 1]]);
  expect(v.last!.channels.map((x) => [x.name, x.videos, x.views, x.competitorId])).toEqual([["Soup Lab", 2, 57_300, null], ["Leith Lunch Club", 1, 3_300, null], ["Bowl Town", 1, null, bowl]]);
  expect(v.last!.channels[0]!.best).toEqual({ url: "https://www.youtube.com/watch?v=a1", title: "Three soups in ten minutes" });

  c.links.dismiss(v.last!.channels[0]!.url);
  expect(c.links.view().last!.channels.map((x) => x.name)).toEqual(["Leith Lunch Club", "Bowl Town"]);
  // The own channel is no competitor, and who was dismissed stays away.
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Leith Lunch Club", summary: "Soup" });
  const again = await search("lunch");
  expect(again.last!.channels.map((x) => x.name)).toEqual(["Bowl Town"]);
  expect((await search("nothing")).last).toMatchObject({ words: "nothing", channels: [], videos: [] });
});

test("a keyword search that fails or is stopped says so and can be done again", async () => {
  const { c, search, started } = await setup();
  await search("soup");
  const broken = await search("broken");
  expect(broken.problem).toContain("YouTube did not hand out");
  expect(broken.last!.words).toBe("soup");
  c.links.search("slow", "");
  expect(c.links.view().working).toContain("Looking on YouTube for “slow”");
  expect(() => c.links.search("soup", "")).toThrow("still busy");
  await expect.poll(() => started().length, { timeout: 5_000 }).toBe(3);
  c.links.cancel();
  await c.links.idle();
  expect(c.links.view()).toMatchObject({ working: null, problem: null });
  for (const [words, said] of [[" , ", "at least one"], ["a,b,c,d,e,f", "5 keywords"], ["x".repeat(81), "very long"]] as const) expect(() => c.links.search(words, "")).toThrow(said);
}, 20_000);

test("without the downloader nothing starts, and the page can offer it", async () => {
  const { c } = await setup({ helper: false });
  expect(c.links.view().helper).toMatchObject({ here: false, version: null, working: null, problem: null });
  expect(() => c.links.get(TIKTOK)).toThrow("Get yt-dlp");
  expect(() => c.links.search("soup", "")).toThrow("Get yt-dlp");
});

test("the downloader comes from its own page on GitHub, and only if it is exactly the right file", async () => {
  const name = assetFor(process.platform, process.arch, false) ?? assetFor(process.platform, process.arch, true)!;
  const program = Buffer.from("the program"), sum = createHash("sha256").update(program).digest("hex");
  const state = { version: "2026.12.12", sum, from: "https://github.com/yt-dlp/yt-dlp/releases/download/x/", body: program };
  const net = fakeFetch(({ url }) => (url.host === "api.github.com"
    ? Response.json({ tag_name: state.version, assets: ["yt-dlp.exe", "yt-dlp_arm64.exe", "yt-dlp_linux", "yt-dlp_linux_aarch64", "yt-dlp_musllinux", "yt-dlp_musllinux_aarch64", "yt-dlp_macos"].map((n) => ({ name: n, size: 11, digest: `sha256:${state.sum}`, browser_download_url: `${state.from}${n}` })) })
    : new Response(state.body)));
  const hub = testHub({ fetch: net.fetch }), d = new Downloader(hub), dir = path.join(hub.env.dataDir, "downloader");
  const files = () => fs.readdirSync(dir).filter((f) => f !== "about.json");
  const install = async () => { d.install(); expect(d.view().working).toBeTruthy(); await d.idle(); await new Promise((r) => setTimeout(r)); return d.view(); };

  state.sum = "0".repeat(64);
  expect(await install()).toMatchObject({ here: false, problem: expect.stringContaining("did not arrive in one piece") });
  expect(files()).toEqual([]);
  Object.assign(state, { sum, from: "https://elsewhere.example/" });
  expect(await install()).toMatchObject({ here: false, problem: expect.stringContaining("looks different") });
  state.from = "https://github.com/yt-dlp/yt-dlp/releases/download/x/";
  expect(await install()).toMatchObject({ here: true, version: "2026.12.12", problem: null, working: null });
  expect(files()).toHaveLength(1);
  expect(fs.readFileSync(path.join(dir, files()[0]!), "utf8")).toBe("the program");
  expect(net.calls.at(-1)!.url.pathname).toMatch(new RegExp(`/${name.replace(".", "\\.")}$`));

  // After a failure it looks for a newer one, but only after half a day.
  const before = net.calls.length;
  expect(await d.renew()).toBe(false);
  expect(net.calls).toHaveLength(before);
  hub.clock.now += 13 * 3_600_000;
  expect(await d.renew()).toBe(false);
  expect(net.calls).toHaveLength(before + 1);
  hub.clock.now += 13 * 3_600_000;
  state.version = "2027.01.02";
  expect(await d.renew()).toBe(true);
  expect(d.view().version).toBe("2027.01.02");
  expect(files()).toEqual([expect.stringContaining("2027.01.02")]);
  // It belongs to the app, not to a business, so nothing of it is in a database.
  expect(one(hub.db, "SELECT 1 FROM settings WHERE value LIKE '%yt-dlp%'")).toBeUndefined();
});

test("every kind of computer gets its own file, or none", () => {
  expect([["win32", "x64", false], ["win32", "arm64", false], ["linux", "x64", false], ["linux", "x64", true], ["linux", "arm64", true], ["darwin", "arm64", false], ["linux", "mips", false], ["freebsd", "x64", false]].map(([p, a, m]) => assetFor(p as string, a as string, m as boolean)))
    .toEqual(["yt-dlp.exe", "yt-dlp_arm64.exe", "yt-dlp_linux", "yt-dlp_musllinux", "yt-dlp_musllinux_aarch64", "yt-dlp_macos", null, null]);
});

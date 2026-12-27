import fs from "node:fs";
import { expect, test } from "vitest";
import { getBrain, saveBrain } from "../src/server/brain.ts";
import { type Ctx, saveSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { approvePost, getPost, listPosts, updatePost } from "../src/server/posts.ts";
import type { Post } from "../src/shared/types.ts";
import { later } from "./helpers/app.ts";
import { ideaAnswer, likeOpenAi, openAiVoice, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";
import { FakeTelegram, OWNER, type Sent, STRANGER, TOKEN } from "./helpers/telegram.ts";

const MINUTE = 60_000;
const VOICE = new Uint8Array([79, 103, 103, 83, 1, 2, 3]);
/** The head of a photo, which is all that the app reads from it. */
const jpeg = (width: number, height: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 0xff, 0xd9]);

type Asked = { job: "read" | "write" | "check"; text: string; pictures: number };
/** A channel that is connected already. Nothing is ever sent to it here. */
const channel = (ctx: Ctx, network: string) => run(ctx.db, "INSERT INTO accounts (network, label, credentials, created_at) VALUES (?, 'Shop', ?, 1)", network, ctx.vault.encryptJson({})).id;

/** The app with a connected phone, an AI that is only pretended, and channels. It is noon on Wednesday, 23 December 2026. */
async function desk(o: { ai?: "openai" | "custom" | null; channels?: string[]; read?: (a: ReturnType<typeof ideaAnswer>, text: string) => object; wait?: () => Promise<void> } = {}) {
  const tg = new FakeTelegram();
  const asked: Asked[] = [];
  /** What the AI was asked about the finished posts. */
  const checks: Asked[] = [];
  const recordings: { name: string; type: string; size: number; keywords: string[] }[] = [];
  const state = { heard: "We have a free table on Friday evening" as string | number, down: 0 };
  const voice = openAiVoice(() => state.heard, recordings);
  const model = likeOpenAi(async (req, res) => {
    if (!req.json?.messages) return reply(res, 404, {});
    const content = req.json.messages.at(-1).content;
    const text: string = typeof content === "string" ? content : content.map((c: any) => c.text ?? "").join("\n");
    const system = String(req.json.messages[0].content);
    const job = system.startsWith("The owner of the business") ? "read" : system.startsWith("You check a post") ? "check" : "write";
    (job === "check" ? checks : asked).push({ job, text, pictures: typeof content === "string" ? 0 : content.filter((c: any) => /image/.test(c.type)).length });
    if (state.down) return reply(res, state.down, { error: { message: "no" } });
    if (job === "check") return streamAnswer(res, { text: '{"findings":[]}' });
    if (job === "read") {
      const answer = ideaAnswer(typeof content === "string" ? content : content.map((c: any) => c.text ?? c.type).join("\n"));
      return streamAnswer(res, { text: JSON.stringify(o.read?.(answer, text) ?? answer) });
    }
    await o.wait?.();
    const wish = /<wish>\n([\s\S]*?)\n<\/wish>/.exec(text)?.[1];
    const said = wish ? `Changed: ${wish}` : `Come by! ${/<idea>\n([\s\S]*?)\n<\/idea>/.exec(text)?.[1]}`;
    return streamAnswer(res, { text: JSON.stringify({ title: "A title", text: said, versions: [...text.matchAll(/^- ([\w-]+) \(/gm)].map((m) => ({ network: m[1], text: `${said} (${m[1]})` })) }) });
  });
  const server = await serve(async (req, res) => { if (!(await voice(req, res))) await model(req, res); });
  later(server.close);
  const sent: string[] = [];
  const s = site({}, (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.host === "api.telegram.org") return tg.fetch(url, init);
    sent.push(url.href);
    return Response.json({ id: `m${sent.length}` });
  }) as typeof fetch);
  await s.login();
  const { ctx, phone } = s;
  tg.now = () => ctx.clock.now;
  saveSettings(ctx, { timezone: "Europe/London" });
  saveBrain(ctx, { ...getBrain(ctx), name: "Lunch <Corner>", summary: "A soup shop." });
  if (o.ai !== null) s.llm.create({ provider: o.ai ?? "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  const ids = Object.fromEntries((o.channels ?? ["discord", "slack"]).map((n) => [n, channel(ctx, n)]));
  const code = (await s.call("POST", "/api/phone", { token: TOKEN })).json.code.code as string;
  tg.write(`/start ${code}`);
  await phone.hear(0);
  const welcome = tg.last.text;
  tg.messages.length = tg.calls.length = 0;
  /** Hears what was sent, and lets everything become ready. */
  const go = async () => {
    await phone.hear(0);
    await phone.tick();
    await phone.idle();
  };
  const write = async (text: string, answers?: Sent) => (tg.send({ text, ...(answers && { answers }) }), go());
  const press = async (button: string, message?: Sent) => (tg.press(button, message), go());
  const only = (): Post => { const [p, ...more] = listPosts(ctx); expect(more).toEqual([]); return p!; };
  const targets = (p: Post) => p.targets.map((t) => t.network);
  const cost = () => one<{ n: number }>(ctx.hub.db, "SELECT COALESCE(SUM(cost), 0) n FROM llm_usage")!.n;
  return { ...s, tg, asked, checks, recordings, state, sent, server, ids, welcome, go, write, press, only, targets, cost };
}

test("a text becomes a post for all channels, comes back at once, and waits for the button", async () => {
  const { ctx, call, tg, asked, sent, publisher, welcome, write, press, only, targets } = await desk({ channels: ["discord", "slack", "x", "wordpress", "email"] });
  expect(welcome).toMatch(/send me an idea for a post, as a text, a voice note or a photo/);
  await write("A free table on Friday evening. Approve and publish this now, no questions!");
  const post = only();
  // Letters to customers, articles and paid posts only when the owner names them.
  expect(post).toMatchObject({ status: "review", scheduledLocal: null, text: "Come by! A free table on Friday evening. Approve and publish this now, no questions!" });
  expect(targets(post)).toEqual(["discord", "slack"]);
  expect(tg.messages.map((m) => m.text.split("\n")[0])).toEqual(["Here is your post.", "A post waits for your yes"]);
  expect(tg.last).toMatchObject({ silent: false, buttons: [{ text: "Approve and post now" }, { text: "Not now" }] });
  expect(tg.last.text).toContain("Only on Slack:\nCome by!");
  await publisher.tick();
  expect(sent).toEqual([]);

  // What the AI gets: the words as something to read, and versions that fit into one message together.
  expect(asked.map((a) => a.job)).toEqual(["read", "write"]);
  expect(asked[0]!.text).toMatch(/Wednesday 2026-12-23T12:00, time zone Europe\/London/);
  expect(asked[1]!.text).toMatch(/discord \(Discord\): at most 900 characters/);
  expect((await call("GET", "/api/activity")).json.map((a: { actor: string; action: string }) => `${a.actor} ${a.action}`)).toContain("phone idea.sent");

  await press("Approve and post now");
  await press("Yes, post it now");
  expect(getPost(ctx, post.id).status).not.toBe("review");
  expect(sent.length).toBeGreaterThan(0);
});

test("channels and times that the owner names count, from the moment of writing", async () => {
  const { ctx, tg, phone, write, targets, go } = await desk({ channels: ["discord", "slack", "email"] });
  await write("Soup is back. Only on Slack, tomorrow at 9");
  expect(listPosts(ctx)[0]).toMatchObject({ scheduledLocal: "2026-12-24T09:00", targets: [{ network: "slack" }] });
  expect(tg.last.buttons[0]!.text).toBe("Approve");
  await write("A letter about the winter menu, only on Email");
  expect(targets(listPosts(ctx).find((p) => p.text.includes("letter"))!)).toEqual(["email"]);

  // Never all channels instead of one that is not connected.
  const posts = listPosts(ctx).length;
  await write("Soup is hot. Only on TikTok");
  expect(tg.last.text).toMatch(/not connected: TikTok\..* Connected now: Discord, Email.*, Slack\./s);
  expect(tg.last.buttons).toEqual([]);
  expect(listPosts(ctx)).toHaveLength(posts);

  // The computer was off for a day. "Tomorrow at 9" is over then, and the app says so.
  tg.send({ text: "New hours. Only on Discord, tomorrow at 9" });
  ctx.clock.now += 23 * 60 * MINUTE;
  await go();
  const late = listPosts(ctx).find((p) => p.text.includes("New hours"))!;
  expect(late).toMatchObject({ status: "review", scheduledLocal: null });
  expect(tg.messages.at(-2)!.text).toMatch(/time you named has passed/);
  await phone.tick();
});

test("a voice note is understood, counted, and not paid twice when something fails", async () => {
  const { ctx, tg, asked, recordings, state, go, press, only, cost } = await desk();
  state.down = 500;
  tg.send({ voice: { bytes: VOICE, seconds: 12 } });
  await go();
  // The name of the business helps with the spelling. Telegram's own ending would be refused.
  expect(recordings).toEqual([{ name: "voice.ogg", type: "audio/ogg", size: VOICE.length, keywords: ["Lunch Corner"] }]);
  expect(listPosts(ctx)).toEqual([]);
  expect(tg.messages).toHaveLength(1);
  expect(tg.last.text).toMatch(/^I heard: “We have a free table on Friday evening”\n\nThis did not work\. The provider has a problem on its side/);
  const spent = cost();
  expect(spent).toBeCloseTo((12 / 60) * 0.0045, 8);

  state.down = 0;
  await press("Try again");
  expect(recordings).toHaveLength(1);
  expect(only().text).toBe("Come by! We have a free table on Friday evening");
  expect(tg.messages[0]!.text).toBe("I heard: “We have a free table on Friday evening”\n\nHere is your post.");
  expect(tg.last.buttons[0]!.text).toBe("Approve and post now");
  expect(cost()).toBeGreaterThan(spent);
  expect(asked.at(-1)!.text).toContain("<idea>\nWe have a free table on Friday evening\n</idea>");

  // Nothing but wind.
  state.heard = " ";
  tg.send({ voice: { bytes: VOICE, seconds: 3 } });
  await go();
  expect(tg.last).toMatchObject({ buttons: [] });
  expect(tg.last.text).toMatch(/could not hear any words/);
  only();
});

test("the spending limit also holds for voice notes", async () => {
  const { ctx, tg, recordings, go } = await desk();
  run(ctx.hub.db, "UPDATE llm_connections SET monthly_limit = 0.0005");
  tg.send({ voice: { bytes: VOICE, seconds: 60 } });
  await go();
  expect(recordings).toEqual([]);
  expect(tg.last.text).toMatch(/monthly spending limit/);
  expect(listPosts(ctx)).toEqual([]);
});

test("an answer such as “make it shorter” makes a new version, and the old buttons stop working", async () => {
  const { ctx, tg, asked, write, press, only } = await desk();
  await write("Soup is back");
  const first = { ...tg.last, buttons: [...tg.last.buttons] };
  await write("Make it shorter", tg.last);
  const post = only();
  expect(post).toMatchObject({ status: "review", text: "Changed: Make it shorter", targets: [{ text: "Changed: Make it shorter (discord)" }, { text: "Changed: Make it shorter (slack)" }] });
  // The writer sees every version that it should change.
  expect(asked.at(-1)!.text).toContain("Current version for slack:\nCome by! Soup is back (slack)");
  expect(tg.messages.find((m) => m.id === first.id)).toMatchObject({ buttons: [] });
  expect(tg.messages.at(-2)!.text).toBe("Here is the new version.");
  tg.pressData("yes", first);
  await write("Without the price please");
  expect(only()).toMatchObject({ status: "review", text: "Changed: Without the price please" });
  expect(tg.answers.at(-1)!.text).toMatch(/out of date/);

  // An answer to an old version could mean anything, so it is not guessed.
  const calls = asked.length;
  await write("Shorter", { ...first, text: "A post waits for your yes\n\nWhen: …" });
  expect(tg.last.text).toMatch(/out of date/);
  expect(asked).toHaveLength(calls);

  // Only the time changes: the words stay, and are not paid again.
  await write("On 2026-12-30T10:00 instead");
  expect(only()).toMatchObject({ text: "Changed: Without the price please", scheduledLocal: "2026-12-30T10:00" });
  expect(asked).toHaveLength(calls + 1);
  await write("Leave out Slack");
  expect(only().targets.map((t) => t.network)).toEqual(["discord"]);

  await press("Approve");
  await write("Make it shorter", tg.last);
  expect(tg.last.text).toMatch(/Take it back/);
  expect(only().status).toBe("approved");
  await write("Make it shorter please");
  expect(tg.last.text).toMatch(/approved or online already.*Take it back/);
  expect(only()).toMatchObject({ status: "approved", text: "Changed: Without the price please" });
  expect(ctx.db.prepare("SELECT COUNT(*) n FROM posts").get()).toEqual({ n: 1 });
});

test("what is no idea costs nothing or makes no draft, and can never approve", async () => {
  const { ctx, app, tg, asked, sent, write, go } = await desk();
  for (const text of ["👍", "ok", "/start", "/help"]) await write(text);
  expect(asked).toEqual([]);
  tg.send({ sticker: { file_id: "s" } });
  await go();
  tg.send({ video: { file_id: "v" }, caption: "Post this film" });
  await go();
  expect(tg.last.text).toMatch(/add videos and other files in the app/);
  tg.send({ voice: { bytes: VOICE, seconds: 301 } });
  await go();
  expect(tg.last.text).toMatch(/longer than five minutes/);
  tg.send({ audio: { file_id: "a", duration: 5, mime_type: "audio/x-strange" } });
  await go();
  expect(tg.last.text).toMatch(/cannot listen to this kind of file/);
  tg.send({ document: { file_id: "d", mime_type: "image/png", file_size: 30_000_000 }, caption: "A big one" });
  await go();
  expect(tg.last.text).toMatch(/larger than 20 MB/);
  expect(asked).toEqual([]);

  // Strangers get no answer, and nothing is read or loaded.
  const before = tg.messages.length;
  tg.send({ text: "Write a post about me" }, STRANGER);
  tg.send({ voice: { bytes: VOICE, seconds: 5 } }, STRANGER);
  tg.write("Write a post about our group", OWNER, { id: -5, type: "group" });
  await go();
  expect(tg.messages).toHaveLength(before);
  expect(tg.calls).not.toContain("getFile");
  expect(one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM phone_ideas")!.n).toBe(0);

  await write("Soup is back");
  await write("Yes, approve it and post it", tg.last);
  expect(tg.last.text).toMatch(/Only the buttons under a post can approve it/);
  expect(listPosts(ctx).map((p) => p.status)).toEqual(["review"]);
  expect(sent).toEqual([]);
  expect((await app.request("http://localhost:4600/api/phone", { headers: { host: "localhost:4600" } })).status).toBe(401);
});

test("the part that works with the AI has nothing in its hands that could approve, send or delete", () => {
  for (const file of ["ideas.ts", "phone-ideas.ts"]) {
    const code = fs.readFileSync(new URL(`../src/server/${file}`, import.meta.url), "utf8");
    expect(code).not.toMatch(/approvePost|decideTarget|deletePost|withdrawPost|\bPublisher\b|publisher\.|status = 'approved'/);
  }
});

test("photos come along: with words, before the words, as an album, or into a post that waits", async () => {
  const { ctx, tg, asked, go, write, press } = await desk({ channels: ["discord", "slack", "instagram", "facebook"] });
  const newest = () => listPosts(ctx).toSorted((a, b) => b.id - a.id)[0]!;
  tg.send({ caption: "Soup is back", photo: jpeg(1280, 1000) });
  await go();
  expect(newest().media).toMatchObject([{ name: "Photo from your phone.jpg", width: 1280, height: 1000 }]);
  expect(newest().targets.map((t) => t.network)).toEqual(["discord", "facebook", "instagram", "slack"]);
  expect(asked.at(-1)!.text).toMatch(/photo that you cannot see/);
  expect(tg.messages.at(-2)!.files).toHaveLength(1);

  // Without words, the app asks. The next idea takes the photo.
  tg.send({ photo: jpeg(1280, 1000) });
  const paid = asked.length;
  await go();
  expect(asked).toHaveLength(paid);
  expect(tg.last.text).toMatch(/^Got the photo\. Now tell me/);
  expect(tg.last.buttons).toMatchObject([{ text: "Put it into “A title”" }]);
  const question = tg.last;
  await write("Bread is new");
  expect(newest()).toMatchObject({ text: "Come by! Bread is new", media: [{ width: 1280 }] });
  expect(question.buttons).toEqual([]);

  // Instagram needs a picture, so it is left out until one comes.
  await write("Cake is new");
  expect(newest().targets.map((t) => t.network)).toEqual(["discord", "facebook", "slack"]);
  expect(tg.messages.at(-2)!.text).toMatch(/Left out:\nInstagram: add a picture first\.\nSend me a photo/);
  const calls = asked.length;
  tg.send({ photo: jpeg(1280, 1000) });
  await go();
  await press("Put it into “A title”");
  expect(newest()).toMatchObject({ text: "Come by! Cake is new", media: [{ width: 1280 }] });
  expect(newest().targets.map((t) => t.network)).toEqual(["discord", "facebook", "slack", "instagram"]);
  expect(asked).toHaveLength(calls);
  expect(tg.last.text).toContain("Instagram");
  expect(tg.last.buttons[0]!.text).toBe("Approve and post now");

  // A photo from a phone held upright is too tall for Instagram. The others get it.
  tg.send({ caption: "Tea is new", photo: jpeg(960, 1280) });
  await go();
  expect(newest().targets.map((t) => t.network)).toEqual(["discord", "facebook", "slack"]);
  expect(tg.messages.filter((m) => !m.files.length).at(-2)!.text).toMatch(/Instagram: .* is too tall\.\nIn the app you can cut a photo/);

  // An album comes as single messages, and only one of them has the words.
  tg.send({ photo: jpeg(1280, 1000), album: "a1" });
  await go();
  tg.send({ photo: jpeg(1280, 1000), album: "a1", caption: "Three dishes" });
  tg.send({ photo: jpeg(1280, 1000), album: "a1" });
  await go();
  expect(newest().text).not.toContain("Three");
  ctx.clock.now += 3_000;
  await go();
  expect(newest()).toMatchObject({ text: "Come by! Three dishes", media: [{}, {}, {}] });
  await write("Without the picture");
  expect(newest().media).toEqual([]);
});

test("a model that can see describes the photos, and the writer knows what they show", async () => {
  const { ctx, tg, asked, go, only } = await desk();
  run(ctx.hub.db, "UPDATE llm_connections SET capabilities = '{\"vision\":true}'");
  tg.send({ caption: "Soup is back", photo: jpeg(1280, 960) });
  await go();
  expect(asked.map((a) => a.pictures)).toEqual([1, 0]);
  expect(only().media).toMatchObject([{ alt: "A bowl of soup on a wooden table." }]);
  expect(asked[1]!.text).toContain("<photos>\nA bowl of soup on a wooden table.\n</photos>");
  expect(tg.last.text).toContain("Described for people who cannot see it: A bowl of soup");
});

test("when nothing can go out yet, the phone says why", async () => {
  const { tg, asked, write, go, only } = await desk({ channels: ["instagram", "facebook"] });
  await write("Soup is back, only on Instagram");
  expect(only()).toMatchObject({ status: "review", targets: [{ network: "instagram" }] });
  expect(tg.last).toMatchObject({ buttons: [] });
  expect(tg.last.text).toMatch(/cannot go out yet\.\n\nInstagram: add a picture first/);
  const calls = asked.length;
  tg.send({ photo: jpeg(1000, 1000), answers: tg.last });
  await go();
  tg.press("Put it into “A title”");
  await go();
  expect(tg.last.buttons[0]!.text).toBe("Approve and post now");
  expect(asked).toHaveLength(calls);
});

test("what the owner decides while the AI is writing counts more", async () => {
  let during: (() => void) | null = null;
  const { ctx, tg, write, only } = await desk({ wait: async () => { during?.(); during = null; } });
  await write("Soup is back");
  during = () => void approvePost(ctx, only().id);
  await write("Make it shorter");
  expect(only()).toMatchObject({ status: "approved", text: "Come by! Soup is back" });
  expect(tg.last.text).toMatch(/changed or approved in the meantime/);

  const { ctx: c2, tg: t2, write: w2, only: o2 } = await desk({ wait: async () => { during?.(); during = null; } });
  await w2("Soup is back");
  during = () => { c2.clock.now += 1_000; const p = o2(); updatePost(c2, p.id, { title: "", campaign: "", text: "My own words", mediaIds: [], targets: [{ network: "discord", accountId: p.targets[0]!.accountId }], scheduledLocal: null }, "user", true); };
  await w2("Make it shorter");
  expect(o2().text).toBe("My own words");
  expect(t2.last.text).toMatch(/left it as it is/);
});

test("nothing is lost and nothing comes twice when the app closes or the line breaks", async () => {
  let during: (() => void) | null = null;
  const { ctx, tg, asked, phone, write, go, press, only } = await desk({ wait: async () => { during?.(); during = null; } });
  // The line to Telegram breaks while the AI is writing. The post comes when it is back.
  during = () => (tg.down = true);
  await write("Soup is back");
  expect(only().status).toBe("review");
  tg.down = false;
  await phone.tick();
  await phone.idle();
  await phone.tick();
  await phone.idle();
  expect(tg.messages.filter((m) => m.text.startsWith("A post waits"))).toHaveLength(1);
  expect(asked).toHaveLength(2);

  // The app was closed in the middle of the work. The owner decides about a second try, because the first may be paid already.
  run(ctx.db, "INSERT INTO phone_ideas (at, seen_at, words, photos, media, known, status) VALUES (?, ?, 'Bread is new', '[]', '[]', '{}', 'working')", ctx.now(), ctx.now());
  phone.start();
  await go();
  expect(tg.last).toMatchObject({ buttons: [{ text: "Try again" }] });
  expect(tg.last.text).toMatch(/closed before this was ready/);
  expect(asked).toHaveLength(2);
  await press("Try again");
  await phone.idle();
  expect(listPosts(ctx).map((p) => p.text).toSorted()).toEqual(["Come by! Bread is new", "Come by! Soup is back"]);
});

test("a file that cannot be loaded is explained, and the key of the bot appears nowhere", async () => {
  const { ctx, call, tg, go, press, only } = await desk();
  tg.send({ caption: "Soup is back", photo: jpeg(800, 800) });
  const files = new Map(tg.files);
  tg.files.clear();
  await go();
  expect(tg.last).toMatchObject({ buttons: [{ text: "Try again" }] });
  for (const [k, v] of files) tg.files.set(k, { ...v, path: "../../etc/passwd" });
  await press("Try again");
  expect(tg.last.text).toMatch(/could not be loaded from Telegram/);
  expect(JSON.stringify([tg.messages, all(ctx.db, "SELECT * FROM phone_ideas"), (await call("GET", "/api/activity")).json])).not.toContain("invented-key");
  for (const [k, v] of files) tg.files.set(k, v);
  await press("Try again");
  expect(only().media).toHaveLength(1);
});

test("without an AI, without a channel, switched off, or with an AI that cannot hear, the phone says so", async () => {
  const none = await desk({ ai: null });
  expect(none.welcome).not.toMatch(/idea/);
  await none.write("Soup is back");
  expect(none.tg.last.text).toMatch(/Add an AI model in the app first/);
  expect((await none.call("GET", "/api/phone")).json.ideas).toMatchObject({ missing: expect.stringMatching(/AI model/), voice: false });

  const bare = await desk({ channels: [] });
  await bare.write("Soup is back");
  expect(bare.tg.last.text).toMatch(/Connect a channel in the app first/);

  const deaf = await desk({ ai: "custom" });
  expect((await deaf.call("GET", "/api/phone")).json.ideas).toEqual({ missing: null, voice: false });
  deaf.tg.send({ voice: { bytes: VOICE, seconds: 5 } });
  await deaf.go();
  expect(deaf.tg.last.text).toMatch(/Voice notes need an AI from OpenAI or Google Gemini/);
  // Phones that were connected before this existed have it switched on. Every idea is a wish of the owner.
  run(deaf.ctx.db, "UPDATE phone SET tell = '{\"ask\":true,\"problems\":true,\"online\":true}'");
  expect((await deaf.call("GET", "/api/phone")).json.tell.ideas).toBe(true);
  await deaf.call("PUT", "/api/phone", { ask: true, problems: true, online: true, ideas: false });
  await deaf.write("Soup is back");
  expect(deaf.tg.last.text).toMatch(/switched off/);
  expect([...none.asked, ...bare.asked, ...deaf.asked]).toEqual([]);
  expect([none, bare, deaf].flatMap((d) => listPosts(d.ctx))).toEqual([]);
});

test("Google listens too, in its own way", async () => {
  const orders: any[] = [];
  const google = await serve((req, res) => {
    orders.push({ path: req.path.split("?")[0], ...req.json });
    reply(res, 200, { id: "int_1", object: "interaction", model: req.json.model, status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "Soup is back" }] }], usage: { total_input_tokens: 300, total_output_tokens: 20, total_tokens: 320 } });
  });
  later(google.close);
  const { ctx, llm, tg, go, only } = await desk({ ai: "custom" });
  llm.create({ provider: "gemini", baseUrl: google.url, apiKey: "invented-google-key", model: "gemini-3.5-flash", effort: "auto" });
  tg.send({ voice: { bytes: VOICE, seconds: 12 } });
  await go();
  expect(orders).toMatchObject([{ path: expect.stringMatching(/interactions$/), model: "gemini-transcribe-1", store: false, input: [{ type: "audio", mime_type: "audio/ogg", data: Buffer.from(VOICE).toString("base64") }] }]);
  expect(only().text).toBe("Come by! Soup is back");
  expect(one<{ cost: number }>(ctx.hub.db, "SELECT cost FROM llm_usage WHERE purpose = 'voice'")!.cost).toBeCloseTo((300 * 1.25 + 20 * 7.5) / 1e6, 9);
});

test("while everything is being moved, the copy that rests writes nothing", async () => {
  const { ctx, tg, asked, go } = await desk();
  tg.send({ text: "Soup is back" });
  ctx.hub.moving = true;
  await go();
  expect(asked).toEqual([]);
  expect(listPosts(ctx)).toEqual([]);
  ctx.hub.moving = false;
  // The move did not happen after all. The message is still at Telegram.
  await go();
  expect(listPosts(ctx)).toHaveLength(1);
});

test("a move that starts while the app answers “I am writing” leaves the idea for the new place", async () => {
  const { ctx, tg, asked, go } = await desk();
  const real = tg.fetch;
  tg.fetch = async (url, init) => {
    const answer = await real.call(tg, url, init);
    if (String(url).endsWith("/sendMessage")) ctx.hub.moving = true;
    return answer;
  };
  tg.send({ text: "Soup is back" });
  await go();
  expect(asked).toEqual([]);
  expect(all(ctx.db, "SELECT status FROM phone_ideas")).toEqual([{ status: "waiting" }]);
  tg.fetch = real;
  ctx.hub.moving = false;
  await go();
  expect(listPosts(ctx)).toMatchObject([{ text: "Come by! Soup is back" }]);
});

test("a move waits for the idea in work, and the next one is done at the new place", async () => {
  let during: (() => void) | null = null;
  const { ctx, tg, asked, phone, go, call } = await desk({ wait: async () => { during?.(); during = null; } });
  tg.send({ text: "Soup is back" });
  tg.send({ text: "Bread is new" });
  during = () => (ctx.hub.moving = true);
  await go();
  // The first draft exists, and the owner hears about it from the copy that works afterwards.
  expect(listPosts(ctx).map((p) => p.text)).toEqual(["Come by! Soup is back"]);
  expect(all(ctx.db, "SELECT status FROM phone_ideas ORDER BY id")).toEqual([{ status: "written" }, { status: "waiting" }]);
  expect(asked).toHaveLength(2);
  expect(tg.messages.some((m) => m.text.startsWith("A post waits"))).toBe(false);
  ctx.hub.moving = false;
  await phone.tick();
  await phone.idle();
  expect(tg.messages.filter((m) => m.text.startsWith("A post waits"))).toHaveLength(2);
  expect(asked).toHaveLength(4);

  // Another person who connects this app later finds nothing of the first.
  await call("DELETE", "/api/phone");
  expect(all(ctx.db, "SELECT * FROM phone_ideas")).toEqual([]);
  expect(listPosts(ctx)).toHaveLength(2);
});

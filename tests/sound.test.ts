import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { Agent } from "../src/server/agent.ts";
import { saveBrain } from "../src/server/brain.ts";
import type { Ctx } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { readWav, writeWav } from "../src/server/llm/voice.ts";
import { addMedia, describeMedia } from "../src/server/media.ts";
import { soundKind } from "../src/server/music.ts";
import { FILE, mediaFiles } from "../src/server/parcel.ts";
import { Planner } from "../src/server/plan.ts";
import { approvePost, createPost, getPost } from "../src/server/posts.ts";
import { Results } from "../src/server/results.ts";
import { Videos } from "../src/server/videos.ts";
import { writeMp4 } from "../src/web/video/mp4.ts";
import { cleanVoice, evenOut, levelAt, loudnessOf, musicLine, quietTimes, UNDER_FILM, UNDER_WORDS, wavOf } from "../src/shared/sound.ts";
import { EMPTY_BRAIN, type ChatEvent } from "../src/shared/types.ts";
import { EMPTY_PLAN, emptyScene, timeline, type Video, type VideoPlan, voiceIn, voiceProblems, withoutVoice } from "../src/shared/videos.ts";
import { fakeFetch, later, PNG, testApp } from "./helpers/app.ts";
import { cleverEnough, likeOpenAi, serve } from "./helpers/fake-services.ts";
import { hum, openAiLine } from "./helpers/fake-voice.ts";
import { site } from "./helpers/site.ts";

const film = () => writeMp4(
  { width: 1080, height: 1920, fps: 30, config: Uint8Array.of(1, 100, 0, 40, 255, 225, 0, 0, 1, 0, 0), samples: Array.from({ length: 60 }, (_, i) => ({ key: i === 0, data: new Uint8Array(12).fill(1) })) },
  { rate: 48_000, channels: 2, bitrate: 128_000, config: Uint8Array.of(0x11, 0x90), samples: Array.from({ length: 94 }, () => new Uint8Array(6).fill(2)) },
);
const mp3 = (fill = 7) => new Uint8Array(4000).fill(fill).map((x, i) => [0x49, 0x44, 0x33][i] ?? x);
const speech = (words = "one two three") => new Uint8Array(writeWav({ rate: 24_000, bytes: hum(words, 0) }));

async function setup() {
  const asked: string[] = [];
  const clever = cleverEnough();
  const server = await serve(likeOpenAi((req, res) => { asked.push(JSON.stringify(req.json?.messages ?? "")); return clever(req, res); }), 0, openAiLine());
  later(server.close);
  const ctx = testApp({ fetch: fakeFetch(() => ({})).fetch });
  const llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", summary: "A soup shop.", website: "https://www.corner.example" });
  const files = () => { const dir = path.join(ctx.env.dataDir, "media"); return fs.existsSync(dir) ? fs.readdirSync(dir) : []; };
  return { ctx, llm, videos: new Videos(ctx, llm), asked, files };
}
const channel = (ctx: Ctx, id: number, network: string) => run(ctx.db, "INSERT INTO accounts (id, network, label, credentials, meta, created_at) VALUES (?, ?, 'Shop', ?, '{}', ?)", id, network, ctx.vault.encryptJson({}), ctx.now());

test("music comes and goes softly, and makes room for words and for films with a sound", () => {
  const line = musicLine([{ from: 4, to: 6, level: UNDER_WORDS }, { from: 6.8, to: 9, level: UNDER_WORDS }, { from: 14, to: 16, level: UNDER_FILM }], 24);
  const at = (t: number) => levelAt(line, t);
  expect(at(0)).toBe(0);
  expect(at(2)).toBeCloseTo(1);
  expect(at(5)).toBeCloseTo(UNDER_WORDS);
  // A short pause between two sentences is no reason to get loud.
  expect(at(6.4)).toBeCloseTo(UNDER_WORDS);
  expect(at(11)).toBeCloseTo(1);
  expect(at(15)).toBeCloseTo(UNDER_FILM);
  expect(at(20)).toBeCloseTo(1);
  expect(at(23.2)).toBeCloseTo(0.5);
  expect(at(24)).toBe(0);
  expect(line.every((p, i) => p.level >= 0 && p.level <= 1 && (i === 0 || p.at > line[i - 1]!.at))).toBe(true);
  expect(musicLine([], 0)).toEqual([]);
  expect(levelAt([], 3)).toBe(0);
  for (const total of [3, 3.4, 90]) expect(musicLine([{ from: 0.3, to: total, level: UNDER_WORDS }], total).every((p) => Number.isFinite(p.level))).toBe(true);

  const scenes = timeline({ voice: true, scenes: [emptyScene("a", { say: "x" }), emptyScene("b", { picture: 1, clip: { from: 0, length: 5, sound: true } }), emptyScene("c", { picture: 2, clip: { from: 0, length: 5, sound: false } })] }, (s) => (s.id === "a" ? 2 : 0)).scenes;
  expect(quietTimes(scenes, (id) => (id === "a" ? 2 : 0), () => true)).toEqual([{ from: 0.3, to: 2.3, level: UNDER_WORDS }, { from: 3, to: 8, level: UNDER_FILM }]);
  expect(quietTimes(scenes, () => 0, () => false)).toEqual([]);
  // A quiet and a loud song end up at the same level, and silence is not blown up.
  expect(evenOut(0.05) * 0.05).toBeCloseTo(evenOut(0.4) * 0.4);
  expect(evenOut(0)).toBe(1);
  expect(loudnessOf(new Float32Array(1000).fill(0.5), 0, 500)).toBeCloseTo(0.5);
});

test("a recording loses the silence and the click of the mouse, and gets as loud as the others", () => {
  const rate = 48_000;
  const said = (loud: number) => Float32Array.from({ length: rate * 4 }, (_, i) => (i > rate && i < rate * 3 ? loud * Math.sin(i / 20) : 0.0004 * Math.sin(i)));
  for (const loud of [0.02, 0.9]) {
    const raw = said(loud);
    raw[200] = 0.9;
    raw[rate * 4 - 300] = 0.9;
    const clean = cleanVoice(raw, rate)!;
    expect(clean.length / rate).toBeGreaterThan(2);
    expect(clean.length / rate).toBeLessThan(2.5);
    expect(loudnessOf(clean, rate, rate * 1.5)).toBeCloseTo(0.12, 1);
    expect(clean.reduce((n, x) => Math.max(n, Math.abs(x)), 0)).toBeLessThanOrEqual(0.95);
  }
  expect(cleanVoice(new Float32Array(rate), rate)).toBeNull();
  expect(cleanVoice(new Float32Array(3), rate)).toBeNull();
  const file = readWav(Buffer.from(wavOf(Float32Array.of(0, 1, -1, 5), rate)));
  expect([file.rate, ...new Int16Array(new Uint8Array(file.bytes).buffer)]).toEqual([rate, 0, 32767, -32767, 32767]);
});

test("the owner's own voice: kept with its scene, free, without a note about AI", async () => {
  const { ctx, videos, files } = await setup();
  const v = videos.create({ title: "Soup" });
  const plan: VideoPlan = { ...v.plan, voice: true, own: true, scenes: [emptyScene("a", { text: "Soup", say: "Fresh soup" }), emptyScene("b", { text: "Bread" })] };
  let now = videos.save(v.id, { title: "Soup", plan });
  expect(now.plan.own).toBe(true);
  expect(voiceProblems(now.plan, now.sounds)).toEqual(["Scene 1: record what you say, or empty the field “What you say”."]);
  await expect(videos.finish(v.id, now.updatedAt, film())).rejects.toThrow("Scene 1: record what you say");
  // No computer speaks here, so nothing is ordered.
  expect((await videos.speak(v.id)).video.sounds).toEqual([]);

  await expect(videos.keepVoice(v.id, "x", speech())).rejects.toThrow("changed in the meantime");
  await expect(videos.keepVoice(v.id, "a", mp3())).rejects.toThrow("did not arrive");
  await expect(videos.keepVoice(v.id, "a", new Uint8Array(writeWav({ rate: 8000, bytes: Buffer.alloc(8000 * 2 * 65) })))).rejects.toThrow("at most 60 seconds");
  now = await videos.keepVoice(v.id, "a", speech());
  // A scene without words to read can have a voice too.
  now = await videos.keepVoice(v.id, "b", speech("five"));
  expect(now.plan.scenes.map((s) => voiceIn(now.plan, s, now.sounds)!.seconds)).toEqual([expect.closeTo(1.2), expect.closeTo(0.4)]);
  expect(withoutVoice(now.plan, now.sounds)).toEqual([]);
  now = await videos.finish(v.id, now.updatedAt, film());
  expect(now).toMatchObject({ fresh: true, cost: 0, file: { ai: false } });

  // Spoken again: the film is not the newest any more, and the old recording is gone.
  now = await videos.keepVoice(v.id, "a", speech("one two three four"));
  expect(now.fresh).toBe(false);
  expect(files().filter((f) => f.endsWith(".wav"))).toHaveLength(2);
  // A computer voice instead: the recordings wait, in case the owner goes back.
  now = videos.save(v.id, { title: "Soup", plan: { ...now.plan, own: false } });
  now = (await videos.speak(v.id)).video;
  expect(now.sounds).toHaveLength(3);
  expect(videos.save(v.id, { title: "Soup", plan: { ...now.plan, own: true } }).plan.scenes.every((s) => voiceIn({ ...now.plan, own: true }, s, now.sounds)!.key === `own:${s.id}`)).toBe(true);
  // With its scene, the recording goes too.
  now = videos.save(v.id, { title: "Soup", plan: { ...now.plan, own: true, scenes: now.plan.scenes.slice(1) } });
  now = await videos.keepVoice(v.id, "b", speech("two words"));
  expect(now.sounds.map((s) => s.key).filter((k) => k.startsWith("own:"))).toEqual(["own:b"]);
  expect((await videos.dropVoice(v.id, "b")).sounds.some((s) => s.key === "own:b")).toBe(false);
  await videos.remove(v.id);
  expect(files().filter((f) => f.endsWith(".wav"))).toEqual([]);
  expect(all(ctx.db, "SELECT id FROM sounds")).toEqual([]);
});

test("music: kept once, for this business only, and a video whose music is gone says so", async () => {
  expect([mp3(), Uint8Array.of(0xff, 0xfb, 0x90, 0), speech(), new TextEncoder().encode("OggS...."), new TextEncoder().encode("fLaC...."), new TextEncoder().encode("\0\0\0 ftypM4A "), PNG, new TextEncoder().encode("<html>")].map(soundKind))
    .toEqual(["mp3", "mp3", "wav", "ogg", "flac", "m4a", null, null]);
  const { ctx, videos, files } = await setup();
  const song = await videos.addMusic("C:\\Music\\My <song>.mp3", 95.5, mp3());
  expect(song).toEqual({ id: expect.any(Number), name: "My song", seconds: 95.5, size: 4000 });
  expect((await videos.addMusic("Again.mp3", 95.5, mp3())).id).toBe(song.id);
  expect(files()).toHaveLength(1);
  await expect(videos.addMusic("a.png", 5, PNG)).rejects.toThrow("not a music file");
  await expect(videos.addMusic("a.mp3", 5000, mp3(1))).rejects.toThrow("15 minutes");
  await expect(videos.addMusic("a.mp3", Number.NaN, mp3(1))).rejects.toThrow("15 minutes");

  let v = videos.create({ title: "Soup" });
  v = videos.save(v.id, { title: "Soup", plan: { ...v.plan, scenes: [emptyScene("a", { text: "Soup" })], music: { track: song.id, from: 12, loud: "soft" } } });
  v = await videos.finish(v.id, v.updatedAt, film());
  expect(v).toMatchObject({ fresh: true, plan: { music: { track: song.id, from: 12, loud: "soft" } } });
  expect(videos.save(v.id, { title: "Soup", plan: { ...v.plan, music: { ...v.plan.music!, loud: "strong" } } }).fresh).toBe(false);
  await videos.removeMusic(song.id);
  expect(videos.music()).toEqual([]);
  // The finished film stays.
  expect(videos.get(v.id).file).not.toBeNull();
  await expect(videos.finish(v.id, videos.get(v.id).updatedAt, film())).rejects.toThrow("The music was deleted");
  expect(one(ctx.db, "SELECT action FROM audit WHERE action = 'music.deleted'")).toBeTruthy();
});

test("through the web: music and voices only with a login, in parts for a player, and they move to a server", async () => {
  const s = site();
  expect((await s.call("GET", "/api/videos/music")).status).toBe(401);
  await s.login();
  const big = new Uint8Array(5_000_000).fill(3);
  big.set(mp3().slice(0, 3));
  const song = (await s.call("POST", "/api/videos/music?name=Soft.mp3&seconds=60", big)).json as { id: number };
  expect((await s.call("GET", "/api/videos/music")).json).toEqual([{ id: song.id, name: "Soft", seconds: 60, size: 5_000_000 }]);
  const heard = await s.call("GET", `/api/videos/music/${song.id}`);
  expect([heard.status, heard.headers.get("content-type"), heard.headers.get("accept-ranges")]).toEqual([200, "audio/mpeg", "bytes"]);
  const v = (await s.call("POST", "/api/videos", { title: "Soup" })).json as Video;
  const plan: VideoPlan = { ...EMPTY_PLAN, voice: true, own: true, scenes: [emptyScene("one", { say: "Hello" })] };
  expect((await s.call("PUT", `/api/videos/${v.id}`, { title: "Soup", plan: { ...plan, music: { track: song.id, from: -1, loud: "soft" } } })).status).toBe(400);
  expect((await s.call("PUT", `/api/videos/${v.id}`, { title: "Soup", plan })).json.plan).toEqual(plan);
  const spoken = await s.call("POST", `/api/videos/${v.id}/voice/one`, new Uint8Array(writeWav({ rate: 48_000, bytes: Buffer.alloc(48_000 * 2 * 30, 5) })));
  expect([spoken.status, spoken.json.sounds.length]).toEqual([200, 1]);
  const files = mediaFiles(s.desk.all());
  expect(files.map((f) => path.extname(f.name)).sort()).toEqual([".mp3", ".wav"]);
  expect(files.every((f) => FILE.test(f.name))).toBe(true);
  const other = (await s.call("POST", "/api/businesses", { name: "Bike Shop" })).json as { id: string };
  expect((await s.call("GET", `/api/b/${other.id}/videos/music`)).json).toEqual([]);
  expect((await s.call("GET", `/api/b/${other.id}/videos/music/${song.id}`)).status).toBe(404);
  expect((await s.call("DELETE", `/api/b/${other.id}/videos/music/${song.id}`)).status).toBe(404);
  expect((await s.call("DELETE", `/api/videos/${v.id}/voice/one`)).json.sounds).toEqual([]);
  expect((await s.call("DELETE", `/api/videos/music/${song.id}`)).status).toBe(200);
  expect(mediaFiles(s.desk.all())).toEqual([]);
});

test("the chat plans a video for the owner to make, and changes only what they ask for", async () => {
  const { ctx, llm, videos, asked } = await setup();
  const soup = await addMedia(ctx, "soup.png", PNG);
  describeMedia(ctx, soup.id, "A bowl of soup");
  const agent = new Agent(ctx, llm);
  const chat = agent.create().id;
  const say = async (text: string) => { const events: ChatEvent[] = []; await agent.send(chat, text, (e) => events.push(e)); return events; };
  const events = await say("Make a video about our winter soups");
  const id = events.flatMap((e) => (e.type === "tool" && e.state === "done" ? (e.videos ?? []) : []))[0]!;
  let v = videos.get(id);
  expect(v).toMatchObject({ title: "Winter soups", file: null, plan: { voice: false, frame: "story" } });
  expect(v.plan.scenes.map((s) => [s.kind, s.picture])).toEqual([["picture", soup.id], ["picture", null], ["picture", null], ["end", null]]);
  // Shown again when the chat is opened later.
  expect(agent.open(chat).messages.at(-1)!.tools.flatMap((t) => t.videos ?? [])).toEqual([id]);
  // Nothing of it can go online: there is no film, and no post.
  expect(all(ctx.db, "SELECT id FROM posts")).toEqual([]);

  // The owner has put a logo on the last card and chosen how long the first scene stays.
  v = videos.save(id, { title: v.title, plan: { ...v.plan, look: "clear", scenes: v.plan.scenes.map((s, i) => (i === 0 ? { ...s, seconds: 7 } : s.kind === "end" ? { ...s, picture: soup.id } : s)) } });
  await say(`Change the first words in video ${id}`);
  const next = videos.get(id);
  expect(asked.at(-2)).toContain("Come in today");
  expect(next.title).toBe("Winter soups");
  expect(next.plan.look).toBe("clear");
  expect(next.plan.scenes[0]).toEqual({ ...v.plan.scenes[0], text: "Hot soup, today" });
  expect(next.plan.scenes.slice(1).map((s) => ({ ...s, id: "" }))).toEqual(v.plan.scenes.slice(1).map((s) => ({ ...s, id: "" })));
  expect(next.plan.scenes.at(-1)!.picture).toBe(soup.id);
  expect(videos.list()).toHaveLength(1);
});

test("a video for a post: only one that still waits, never a second one, and with the owner's music", async () => {
  const { ctx, videos } = await setup();
  const post = createPost(ctx, { title: "Soup", campaign: "", text: "Fresh soup today.", mediaIds: [], targets: [{ network: "reddit", accountId: null }], scheduledLocal: null }, "agent", true);
  const song = await videos.addMusic("Soft.mp3", 60, mp3());
  const order = { idea: "Our soup", post: post.id, pictures: [], scenes: 2, voice: true, frame: "square", music: { track: song.id, from: 0, loud: "medium" } } as const;
  await expect(videos.plan({ ...order, pictures: [], music: { ...order.music, track: 99 } })).rejects.toThrow("does not exist");
  const v = await videos.plan({ ...order, pictures: [] });
  expect(v).toMatchObject({ post: { id: post.id }, plan: { frame: "square", voice: true, music: { track: song.id } } });
  expect(videos.ofPost(post.id)).toBe(v.id);
  await expect(videos.plan({ ...order, pictures: [] })).rejects.toThrow(`has a video already, number ${v.id}`);
  const made = await videos.finish(v.id, (await videos.speak(v.id)).video.updatedAt, film());
  expect(videos.place(v.id).media.map((m) => m.id)).toEqual([made.file!.id]);
  approvePost(ctx, post.id);
  expect(() => videos.place(v.id)).toThrow("cannot be changed any more");
});

test("the weekly plan: one of three with a video, only for channels that take one, and only if the owner wants it", async () => {
  const { ctx, llm, videos, asked } = await setup();
  const planner = new Planner(ctx, llm, new Results(ctx));
  later(() => planner.stop());
  for (const [id, network] of [[11, "facebook"], [12, "threads"], [13, "tiktok"]] as const) channel(ctx, id, network);
  expect(planner.view()).toMatchObject({ takesVideos: true, weekly: { videos: true } });
  await planner.make("user");
  const { ideas, cost } = planner.view().plan!;
  const idea = ideas.find((i) => i.video)!;
  expect(ideas.filter((i) => i.video || i.videoId !== null)).toEqual([idea]);
  expect(idea).toMatchObject({ picture: "", videoId: expect.any(Number), post: { status: "review", media: [] } });
  expect(idea.post!.targets.map((t) => t.network)).toEqual(["facebook"]);
  // TikTok takes nothing but videos, so no other draft goes there.
  expect(ideas.filter((i) => i !== idea).flatMap((i) => i.post!.targets.map((t) => t.network))).not.toContain("tiktok");
  expect(videos.get(idea.videoId!)).toMatchObject({ post: { id: idea.post!.id }, file: null, plan: { frame: "story" } });
  expect(asked.filter((a) => a.includes("You plan short upright videos"))).toHaveLength(1);
  expect(cost).toBeGreaterThan(0);
  // Thrown away: a video that nobody made goes with the draft.
  planner.drop(idea.id);
  await expect.poll(() => videos.list().length).toBe(0);

  planner.setWeekly({ on: false, weekday: 1, at: "08:00", videos: false });
  await planner.make("user");
  expect(planner.view().plan!.ideas.every((i) => !i.video && i.videoId === null)).toBe(true);
  expect(planner.view().plan!.ideas.flatMap((i) => i.post!.targets.map((t) => t.network))).not.toContain("tiktok");
  expect(asked.filter((a) => a.includes("You plan short upright videos"))).toHaveLength(1);
});

test("the weekly plan: when the video could not be planned, the draft stays and one click tries again", async () => {
  const { ctx, llm, videos } = await setup();
  const planner = new Planner(ctx, llm, new Results(ctx));
  later(() => planner.stop());
  channel(ctx, 11, "facebook");
  const real = videos.plan;
  videos.plan = async () => { throw new Error("broken on purpose"); };
  const said = console.error;
  console.error = () => undefined;
  await planner.make("user");
  console.error = said;
  const idea = planner.view().plan!.ideas.find((i) => i.video)!;
  expect(idea).toMatchObject({ videoId: null, post: { status: "review" } });
  videos.plan = real;
  await planner.film(idea.id);
  expect(planner.view().plan!.ideas.find((i) => i.id === idea.id)!.videoId).toEqual(expect.any(Number));
  const other = planner.view().plan!.ideas.find((i) => !i.video)!;
  await expect(planner.film(other.id)).rejects.toThrow("no video to plan");
  expect(getPost(ctx, idea.post!.id).media).toEqual([]);
});

import fs from "node:fs";
import path from "node:path";
import { ReadableStream } from "node:stream/web";
import { expect, test } from "vitest";
import type { Ctx } from "../src/server/context.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addFitted, addMedia, addReady, allClips, allPictures, describeMedia, forPosts, getMedia, removeUpload, uploads } from "../src/server/media.ts";
import { FILE, mediaFiles } from "../src/server/parcel.ts";
import { approvePost, createPost, deletePost } from "../src/server/posts.ts";
import { Videos } from "../src/server/videos.ts";
import { aimFor, type Film, fitsPosts, MAX_CLIP, readFilm } from "../src/shared/film.ts";
import { type Clip, EMPTY_PLAN, emptyScene, firstCut, sceneTime, timeline, type Video, type VideoPlan, videoProblems } from "../src/shared/videos.ts";
import { writeMp4 } from "../src/web/video/mp4.ts";
import { later, PNG, testApp } from "./helpers/app.ts";
import { cleverEnough, likeOpenAi, serve } from "./helpers/fake-services.ts";
import { HEVC, phoneFilm, type Wish } from "./helpers/films.ts";
import { site } from "./helpers/site.ts";

const read = (b: Uint8Array, seen?: (n: number) => void): Promise<Film> => readFilm(async (at, n) => { seen?.(n); return b.subarray(at, at + n); }, b.length);
const stream = (...parts: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(c) { for (const p of parts) c.enqueue(p); c.close(); } });
const files = (ctx: Ctx) => { const dir = path.join(ctx.env.dataDir, "media"); return fs.existsSync(dir) ? fs.readdirSync(dir) : []; };
/** Every picture and every piece of sound holds its own number. */
const inPlace = (b: Uint8Array, f: Film) => f.pictures.every((p, i) => p.size === 20 + (i % 9) && b.subarray(p.at, p.at + p.size).every((x) => x === i)) && (f.sound?.pieces ?? []).every((p, i) => p.size === 6 + (i % 4) && b.subarray(p.at, p.at + p.size).every((x) => x === 100 + i));

test("a film from a phone: every picture and every sound is found, whichever way the file is written", async () => {
  const wishes: Wish[] = [{}, { wide: true, brand: "qt  ", sound: "quicktime", turn: 90 }, { entry: { type: "hvc1", config: "hvcC", bytes: HEVC }, turn: 270 }, { sound: "pcm", turn: 180 }, { sound: null, width: 720, height: 1280 }];
  const films = await Promise.all(wishes.map(async (w) => { const b = phoneFilm(w); const f = await read(b); expect(inPlace(b, f)).toBe(true); return f; }));
  expect(films.map((f) => [f.codec, f.width, f.height, f.turn, f.sound?.codec ?? null])).toEqual([
    ["avc1.640028", 1920, 1080, 0, "mp4a.40"], ["avc1.640028", 1080, 1920, 90, "mp4a.40"], ["hvc1.1.6.L93.b0", 1080, 1920, 270, "mp4a.40"], ["avc1.640028", 1920, 1080, 180, "sowt"], ["avc1.640028", 720, 1280, 0, null],
  ]);
  for (const f of films) {
    expect(f.seconds).toBeCloseTo(2);
    expect(f.pictures.length).toBe(60);
    expect(f.pictures.flatMap((p, i) => (p.key ? [i] : []))).toEqual([0, 30]);
    expect(f.pictures[45]!.time).toBeCloseTo(1.5);
  }
  expect([...films[1]!.sound!.config!]).toEqual([0x11, 0x90]);
  expect(films[1]!.sound!.pieces[93]!.time).toBeCloseTo((93 * 1024) / 48_000);

  // What this app writes itself.
  const own = await read(writeMp4({ width: 1080, height: 1920, fps: 30, config: Uint8Array.of(1, 77, 0, 31, 255, 225, 0), samples: Array.from({ length: 45 }, (_, i) => ({ key: i === 0, data: new Uint8Array(9) })) }, null));
  expect([own.codec, own.width, own.height, own.seconds, own.sound]).toEqual(["avc1.4d001f", 1080, 1920, 1.5, null]);
});

test("a film from a phone: pictures that are stored in another order, and films that start later", async () => {
  // Stored as 0, 3, 1, 2: the third one is needed by the two before it.
  const mixed = await read(phoneFilm({ delays: [2, 4, 1, 1], skip: 2 }));
  expect(mixed.pictures.slice(0, 5).map((p) => Math.round(p.time * 30))).toEqual([0, 3, 1, 2, 4]);
  expect(mixed.seconds).toBeGreaterThan(1.9);
  const waits = await read(phoneFilm({ wait: 500 }));
  expect(waits.pictures[0]!.time).toBeCloseTo(0.5);
  expect((await read(phoneFilm({ wait: 500, wide: true, skip: 3 }))).pictures[3]!.time).toBeCloseTo(0.5);
});

test("a film that cannot be used: the reason stands there in plain words", async () => {
  const good = phoneFilm();
  const why = (b: Uint8Array) => read(b).then(() => "works", (e: Error) => e.message);
  const moov = Buffer.from(good).indexOf("moov") - 4;
  expect(await why(good.slice(0, moov))).toMatch(/may be incomplete/);
  expect(await why(good.slice(0, good.length - 200))).toMatch(/may be incomplete/);
  expect(await why(phoneFilm({ pieces: true }))).toMatch(/many small pieces/);
  expect(await why(phoneFilm({ entry: { type: "mp4v", config: "esds", bytes: new Uint8Array(30) } }))).toMatch(/not supported.*H\.264/);
  expect(await why(PNG)).toMatch(/Only MP4 and MOV/);
  expect(await why(phoneFilm({ brand: "heic" }))).toMatch(/Only MP4 and MOV/);
  expect(await why(new Uint8Array(3))).toMatch(/Only MP4 and MOV/);
  // The table promises pictures behind the end of the file.
  const table = good.slice();
  const at = Buffer.from(table).indexOf("stco") + 12;
  new DataView(table.buffer).setUint32(at, 0x7fffffff);
  expect(await why(table)).toMatch(/may be incomplete/);
  // Nonsense in any place ends with an answer, never with a crash or a long wait.
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i++) {
    const b = good.slice();
    for (let n = 0; n < 3; n++) b[moov + next(b.length - moov)] = next(256);
    expect(await why(b)).toMatch(/^works$|may be incomplete|small pieces|not supported|no moving pictures/);
  }
  // A large film is not read as a whole.
  let most = 0;
  await read(phoneFilm({ count: 60 }), (n) => (most = Math.max(most, n)));
  expect(most).toBeLessThan(good.length);
});

test("an uploaded film: kept as it is, listed as a clip, and nothing stays behind when it does not work", async () => {
  const ctx = testApp();
  const videos = new Videos(ctx, new Llm(ctx));
  const b = phoneFilm({ brand: "qt  ", wide: true });
  const m = await videos.addClip("..\\Our <kitchen>/IMG_0001.MOV", stream(b.subarray(0, 50), b.subarray(50)));
  expect([m.name, m.mime, m.size, m.ai, m.width, m.height]).toEqual(["IMG_0001.mov", "video/quicktime", b.length, false, 1920, 1080]);
  expect(m.seconds).toBeCloseTo(2);
  const kept = files(ctx);
  expect(kept).toHaveLength(1);
  expect(FILE.test(kept[0]!)).toBe(true);
  expect(Buffer.compare(fs.readFileSync(path.join(ctx.env.dataDir, "media", kept[0]!)), b)).toBe(0);

  await expect(videos.addClip("x.mp4", stream(b.subarray(0, 900)))).rejects.toThrow("may be incomplete");
  await expect(videos.addClip("x.mp4", stream(PNG))).rejects.toThrow("Only MP4 and MOV");
  await expect(videos.addClip("x.mp4", stream(new Uint8Array(MAX_CLIP + 1)))).rejects.toThrow("larger than 300 MB");
  await expect(videos.addClip("x.mp4", new ReadableStream({ start(c) { c.enqueue(b.subarray(0, 90)); c.error(Object.assign(new Error("gone"), { code: "ECONNRESET" })); } }))).rejects.toThrow("broke off");
  await expect(videos.addClip("x.mp4", null)).rejects.toThrow("Choose a file");
  expect(files(ctx)).toEqual(kept);
  // What a closed app left behind a day ago goes away with the next upload.
  const part = path.join(ctx.env.dataDir, "media", "old.part");
  fs.writeFileSync(part, "x");
  fs.utimesSync(part, new Date(), new Date(Date.now() - 2 * 86_400_000));

  const picture = await addMedia(ctx, "a.png", PNG), short = await addMedia(ctx, "b.mp4", phoneFilm({ count: 30 }));
  expect([picture.seconds, short.seconds]).toEqual([null, 1]);
  // A finished video of this app is no clip.
  await addMedia(ctx, "film.mp4", phoneFilm(), { made: { ai: false } });
  expect(allClips(ctx, 9).map((x) => x.id)).toEqual([short.id, m.id]);
  expect(allPictures(ctx, 9).map((x) => x.id)).toEqual([picture.id]);
  expect(videos.pictures().map((x) => x.id)).toEqual([short.id, picture.id, m.id]);
  await videos.addClip("again.mov", stream(b));
  expect(fs.existsSync(part)).toBe(false);

  const post = createPost(ctx, { title: "", campaign: "", text: "Hi", mediaIds: [short.id], targets: [], scheduledLocal: null }, "user", false);
  expect(post.media[0]!.seconds).toBe(1);
  await expect(removeUpload(ctx, short.id)).rejects.toThrow("This video is used in a post");
  await removeUpload(ctx, m.id);
  expect(() => getMedia(ctx, m.id)).toThrow("no longer exists");
  expect(files(ctx)).not.toContain(kept[0]);
});

test("a scene with a film lasts as long as its cut, or as long as the voice", () => {
  const cut: Clip = { from: 3, length: 4.5, sound: true };
  const s = emptyScene("a", { picture: 7, clip: cut, text: "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen", seconds: 12 });
  expect(sceneTime(s, 0)).toBe(4.5);
  expect(sceneTime(s, 6)).toBeCloseTo(6.7);
  expect(timeline({ voice: false, scenes: [s, { ...s, id: "b", clip: { ...cut, length: 1.23 } }] }, () => 0).total).toBeCloseTo(5.733);
  expect([firstCut(12.34), firstCut(400), firstCut(0.2), firstCut(12, 5)].map((c) => [c.from, c.length, c.sound])).toEqual([[0, 12.3, true], [0, 30, true], [0, 0.5, true], [0, 5, true]]);
  expect(videoProblems({ ...EMPTY_PLAN, scenes: [s] }, 4.5, () => false)).toEqual(["Scene 1: its video was deleted. Choose another one."]);
  expect(videoProblems({ ...EMPTY_PLAN, scenes: [s] }, 4.5, () => true)).toEqual([]);
});

test("a video with clips: the cut is needed, the AI may choose clips, and the film counts as the owner's own", async () => {
  const server = await serve(likeOpenAi(cleverEnough()));
  later(server.close);
  const ctx = testApp();
  const llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "gpt-6-sol", effort: "auto", priceIn: 2, priceOut: 10 });
  const videos = new Videos(ctx, llm);
  const [photo, clip] = [await addMedia(ctx, "a.png", PNG, { alt: "Soup" }), await videos.addClip("cook.mp4", stream(phoneFilm({ count: 240 })))];
  let v = videos.create({ title: "Kitchen", pictures: [clip.id, photo.id] });
  expect(v.plan.scenes.map((s) => [s.picture, s.clip])).toEqual([[clip.id, { from: 0, length: 8, sound: true }], [photo.id, undefined]]);
  expect(v.pictures.map((p) => p.seconds)).toEqual([8, null]);
  expect(videos.list()[0]!.cover!.id).toBe(clip.id);

  const save = (scenes: VideoPlan["scenes"]) => videos.save(v.id, { title: "Kitchen", plan: { ...v.plan, scenes } });
  const [film, still] = v.plan.scenes as [VideoPlan["scenes"][number], VideoPlan["scenes"][number]];
  expect(() => save([{ ...film, clip: undefined }])).toThrow("The cut of a video is missing");
  expect(() => save([{ ...still, clip: film.clip }])).toThrow("The cut of a video is missing");
  expect(() => save([{ ...film, picture: null }])).toThrow("The cut of a video is missing");
  // A film that was deleted in the meantime does not stop the owner from saving.
  save([{ ...film, picture: 999 }, still]);
  v = save([{ ...film, clip: { from: 2, length: 3, sound: false } }, still]);
  const done = await videos.finish(v.id, v.updatedAt, phoneFilm());
  expect([done.fresh, done.file!.ai, done.file!.name]).toEqual([true, false, "Kitchen.mp4"]);
  // Another cut is another film.
  expect(save([{ ...film, clip: { from: 2.1, length: 3, sound: false } }, still]).fresh).toBe(false);

  const plan = await videos.suggest({ idea: "Our kitchen", post: null, pictures: [clip.id], scenes: 3, voice: false });
  expect(plan.scenes.map((s) => [s.picture, s.clip])).toEqual([[clip.id, { from: 0, length: 5, sound: true }], [null, undefined], [null, undefined], [null, undefined]]);
  expect(server.requests.at(-1)!.body).toContain("1. (film, 8 seconds) cook.mp4");
});

test("through the web: a clip larger than a usual request, only for its own business, and it moves to a server", async () => {
  const s = site();
  const b = phoneFilm({ brand: "qt  " });
  expect((await s.call("POST", "/api/videos/clips?name=a.mov", b)).status).toBe(401);
  await s.login();
  const large = new Uint8Array(3_000_000);
  large.set(b);
  new DataView(large.buffer).setUint32(b.length, large.length - b.length);
  large.set(new TextEncoder().encode("free"), b.length + 4);
  const sent = await s.call("POST", `/api/videos/clips?name=${encodeURIComponent("Küche & Co.mov")}`, large);
  expect([sent.status, sent.json.name, sent.json.mime, sent.json.size]).toEqual([200, "Küche - Co.mov", "video/quicktime", 3_000_000]);
  expect((await s.call("POST", "/api/videos/clips?name=x.mp4", new Uint8Array(500))).json.error).toMatch(/Only MP4 and MOV/);
  expect((await s.call("GET", "/api/videos")).json.clips).toHaveLength(1);
  const v = (await s.call("POST", "/api/videos", { pictures: [sent.json.id] })).json as Video;
  for (const bad of [{ from: -1, length: 3, sound: true }, { from: 0, length: 0.1, sound: true }, { from: 0, length: 91, sound: true }, { from: 0, length: 3 }]) {
    expect((await s.call("PUT", `/api/videos/${v.id}`, { title: "x", plan: { ...v.plan, scenes: v.plan.scenes.map((x) => ({ ...x, clip: bad })) } })).status).toBe(400);
  }
  expect((await s.call("PUT", `/api/videos/${v.id}`, { title: "x", plan: v.plan })).json.plan).toEqual(v.plan);
  const part = await s.call("GET", `/api/media/${sent.json.id}`, undefined, { range: "bytes=4-11" });
  expect([part.status, part.headers.get("content-range")]).toEqual([206, "bytes 4-11/3000000"]);
  expect(mediaFiles(s.desk.all()).map((f) => [path.extname(f.name), FILE.test(f.name)])).toEqual([[".mov", true]]);

  const other = (await s.call("POST", "/api/businesses", { name: "Bike Shop" })).json as { id: string };
  expect((await s.call("GET", `/api/b/${other.id}/videos`)).json.clips).toEqual([]);
  expect((await s.call("DELETE", `/api/b/${other.id}/media/${sent.json.id}`)).status).toBe(404);
  expect((await s.call("DELETE", `/api/media/${sent.json.id}`)).status).toBe(200);
  expect((await s.call("GET", "/api/videos/pictures")).json).toEqual([]);
});

test("a film for posts: only made when it is needed, in a size that networks take", () => {
  expect([["video/mp4", 50_000_000], ["video/mp4", 50_000_001], ["video/quicktime", 900], ["image/png", 900]].map(([mime, size]) => fitsPosts({ mime: mime as string, size: size as number }))).toEqual([true, false, false, true]);
  const aim = (width: number, height: number, fps: number, seconds = 10) => { const a = aimFor({ width, height, seconds, pictures: { length: Math.round(fps * seconds) } }); return [a.width, a.height, a.fps]; };
  expect(aim(1920, 1080, 29.97)).toEqual([1920, 1080, 30]);
  expect(aim(2160, 3840, 60)).toEqual([1080, 1920, 30]);
  expect(aim(1280, 720, 25)).toEqual([1280, 720, 25]);
  expect(aim(1080, 1920, 50)).toEqual([1080, 1920, 25]);
  expect(aim(640, 480, 240)).toEqual([640, 480, 30]);
  // A recording of a screen, with few pictures.
  expect(aim(801, 601, 4)).toEqual([800, 600, 30]);
  // Square and nearly square films have more points than the format allows at this width.
  for (const [w, h] of [[3000, 3000], [1440, 1920], [4032, 3024]] as const) {
    const [a, b] = aim(w, h, 30) as [number, number, number];
    expect([a % 2, b % 2, a * b <= 1920 * 1080, Math.abs(a / b - w / h) < 0.01]).toEqual([0, 0, true, true]);
  }
  expect(() => aim(1920, 1080, 30, 400)).toThrow("up to 5 minutes");
});

test("a film for posts belongs to the uploaded one: made once, not listed, and deleted with it", async () => {
  const ctx = testApp();
  const videos = new Videos(ctx, new Llm(ctx));
  const m = await videos.addClip("IMG_1.mov", stream(phoneFilm({ brand: "qt  " })));
  const other = await videos.addClip("two.mp4", stream(phoneFilm()));
  describeMedia(ctx, m.id, "The cook");
  expect(videos.ready(m.id)).toBeNull();
  await expect(videos.addReady(m.id, phoneFilm({ brand: "qt  " }))).rejects.toThrow("must be an MP4");
  await expect(videos.addReady(m.id, phoneFilm({ count: 200 }))).rejects.toThrow("not as long as your video");
  await expect(videos.addReady(m.id, phoneFilm().slice(0, 900))).rejects.toThrow("may be incomplete");
  const copy = await videos.addReady(m.id, phoneFilm());
  expect([copy.name, copy.mime, copy.alt, copy.ai]).toEqual(["IMG_1.mp4", "video/mp4", "The cook", false]);
  expect((await videos.addReady(m.id, phoneFilm())).id).toBe(copy.id);
  expect([videos.ready(m.id)!.id, videos.ready(other.id)]).toEqual([copy.id, null]);
  expect(() => videos.ready(copy.id)).toThrow("not a video that you uploaded");
  await expect(addReady(ctx, 999, phoneFilm())).rejects.toThrow("no longer exists");
  // The owner sees one video, not two.
  expect((await videos.uploads()).map((x) => [x.id, x.posts])).toEqual([[other.id, 0], [m.id, 0]]);
  expect(forPosts(ctx, 9).map((x) => x.id)).toEqual([other.id, m.id]);
  expect(videos.pictures().map((x) => x.id)).toEqual([other.id, m.id]);

  const post = createPost(ctx, { title: "", campaign: "", text: "Hi", mediaIds: [copy.id], targets: [{ network: "xing", accountId: null }], scheduledLocal: null }, "user", true);
  expect((await videos.uploads()).map((x) => x.posts)).toEqual([0, 1]);
  await expect(removeUpload(ctx, m.id)).rejects.toThrow("This video is used in a post");
  // “Make a video” in that post starts with the original.
  expect(videos.create({ post: post.id }).plan.scenes[0]).toMatchObject({ picture: m.id, clip: { from: 0, length: 2, sound: true } });
  await expect(removeUpload(ctx, copy.id)).rejects.toThrow("not a file that you uploaded");
  const draft = createPost(ctx, { title: "", campaign: "", text: "Two", mediaIds: [other.id], targets: [], scheduledLocal: null }, "user", false);
  await expect(removeUpload(ctx, other.id)).rejects.toThrow("used in a post");
  deletePost(ctx, draft.id);
  await removeUpload(ctx, other.id);
  describeMedia(ctx, m.id, "The cook and the soup");
  expect(getMedia(ctx, copy.id).alt).toBe("The cook and the soup");
  approvePost(ctx, post.id);
  // What was approved stays as it is.
  describeMedia(ctx, m.id, "Something else");
  expect([getMedia(ctx, m.id).alt, getMedia(ctx, copy.id).alt]).toEqual(["Something else", "The cook and the soup"]);
  expect(() => describeMedia(ctx, copy.id, "x")).toThrow("approved post");

  const third = await videos.addClip("three.mov", stream(phoneFilm({ brand: "qt  " })));
  await videos.addReady(third.id, phoneFilm());
  expect(files(ctx)).toHaveLength(4);
  await removeUpload(ctx, third.id);
  expect(files(ctx)).toHaveLength(2);
});

test("everything the owner uploads is kept in its place, in posts too", async () => {
  const s = site();
  expect((await s.call("GET", "/api/media")).status).toBe(401);
  await s.login();
  const add = async (name: string, bytes: Uint8Array) => { const form = new FormData(); form.set("file", new File([bytes as Uint8Array<ArrayBuffer>], name)); return (await s.call("POST", "/api/media", form)).json as { id: number }; };
  const photo = await add("soup.png", PNG), film = await add("cook.mp4", phoneFilm());
  // A film in many pieces can be posted as it is, but not cut.
  const strange = await add("screen.mp4", phoneFilm({ pieces: true }));
  const drawn = await addMedia(s.ctx, "drawn.png", PNG, { made: { idea: "Soup", cost: 0.05 } });
  await addMedia(s.ctx, "finished.mp4", phoneFilm(), { made: { ai: false } });
  // Another shape of the photo is not a second photo.
  await addFitted(s.ctx, photo.id, Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 2));
  const pictures = (await s.call("GET", "/api/pictures")).json as { pictures: { id: number }[]; photos: { id: number; posts: number; createdAt: number }[] };
  expect([pictures.pictures.map((x) => x.id), pictures.photos.map((x) => [x.id, x.posts])]).toEqual([[drawn.id], [[photo.id, 0]]]);
  expect(pictures.photos[0]!.createdAt).toBe(s.clock.now);
  expect(((await s.call("GET", "/api/videos")).json.clips as { id: number; seconds: number | null }[]).map((x) => [x.id, x.seconds === null])).toEqual([[strange.id, true], [film.id, false]]);
  expect(((await s.call("GET", "/api/videos/pictures")).json as { id: number }[]).map((x) => x.id)).toEqual([drawn.id, film.id, photo.id]);
  expect(((await s.call("GET", "/api/media")).json as { id: number }[]).map((x) => x.id)).toEqual([drawn.id, strange.id, film.id, photo.id]);

  // The file for posts may be larger than a usual request.
  const large = new Uint8Array(3_000_000), b = phoneFilm();
  large.set(b);
  new DataView(large.buffer).setUint32(b.length, large.length - b.length);
  large.set(new TextEncoder().encode("free"), b.length + 4);
  const apple = (await s.call("POST", "/api/videos/clips?name=a.mov", phoneFilm({ brand: "qt  " }))).json as { id: number };
  expect((await s.call("GET", `/api/videos/clips/${apple.id}/ready`)).json).toEqual({ ready: null });
  const ready = await s.call("POST", `/api/videos/clips/${apple.id}/ready`, large);
  expect([ready.status, ready.json.name, ready.json.size]).toEqual([200, "a.mp4", 3_000_000]);
  expect((await s.call("GET", `/api/videos/clips/${apple.id}/ready`)).json.ready.id).toBe(ready.json.id);
  expect((await s.call("GET", `/api/videos/clips/${photo.id}/ready`)).status).toBe(404);

  // Nothing of it shows up in another business.
  const other = (await s.call("POST", "/api/businesses", { name: "Bike Shop" })).json as { id: string };
  const there = async (at: string) => (await s.call("GET", `/api/b/${other.id}${at}`)).json;
  expect([await there("/media"), (await there("/pictures")).photos, (await there("/videos")).clips]).toEqual([[], [], []]);
  expect((await s.call("DELETE", `/api/b/${other.id}/media/${photo.id}`)).status).toBe(404);

  expect((await s.call("DELETE", `/api/media/${drawn.id}`)).status).toBe(404);
  for (const x of [photo, film, strange, apple]) expect((await s.call("DELETE", `/api/media/${x.id}`)).status).toBe(200);
  expect(uploads(s.ctx, "image", 9).concat(uploads(s.ctx, "video", 9))).toEqual([]);
  expect(files(s.ctx)).toHaveLength(2);
});

test("videos from before the app looked at their length are measured once", async () => {
  const ctx = testApp();
  const m = await addMedia(ctx, "old.mp4", phoneFilm()), broken = await addMedia(ctx, "strange.mp4", phoneFilm({ pieces: true }));
  ctx.db.exec("UPDATE media SET seconds = NULL");
  expect(allClips(ctx, 9)).toEqual([]);
  const videos = new Videos(ctx, new Llm(ctx));
  expect((await videos.uploads()).map((x) => [x.id, x.seconds && Math.round(x.seconds)])).toEqual([[broken.id, null], [m.id, 2]]);
  expect(allClips(ctx, 9).map((x) => x.id)).toEqual([m.id]);
});

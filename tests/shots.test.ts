import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { beforeEach, expect, test } from "vitest";
import type { ShotOrder } from "../src/shared/shots.ts";
import { createBusiness, openBusiness } from "../src/server/businesses.ts";
import type { Ctx, Hub } from "../src/server/context.ts";
import { getSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { routerPrice } from "../src/server/llm/filming.ts";
import { publicProviders } from "../src/server/llm/providers.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addMedia, forPosts, getMedia, removeUpload } from "../src/server/media.ts";
import { mp3Seconds } from "../src/server/music.ts";
import { Shots } from "../src/server/shots.ts";
import { Videos } from "../src/server/videos.ts";
import { later, PNG, testApp } from "./helpers/app.ts";
import { filming, mp3, studio, type Studio } from "./helpers/fake-filming.ts";
import { reply, serve } from "./helpers/fake-services.ts";
import { phoneFilm } from "./helpers/films.ts";

const FILM = phoneFilm({ width: 720, height: 1280, count: 150 });
const order = (more: Partial<ShotOrder> = {}): ShotOrder => ({ idea: "Steam rises from a bowl of pumpkin soup", shape: "story", seconds: 5, size: "720p", photo: null, ...more });
type App = Ctx & { clock: { now: number } };

let s: Studio;
let url: string;
beforeEach(async () => {
  s = studio(FILM);
  const server = await serve(async (req, res) => { if (!(await filming(s)(req, res))) reply(res, 404, {}); });
  later(server.close);
  url = server.url;
});
const begin = (ctx: Ctx) => { const shots = new Shots(ctx, new Llm(ctx)); shots.house = url; later(async () => { await shots.idle(); }); return shots; };
const add = (ctx: Ctx, provider: "gemini" | "openrouter", more: { key?: string; limit?: number } = {}) =>
  new Llm(ctx).create({ provider, baseUrl: provider === "gemini" ? url : `${url}/api/v1`, apiKey: more.key ?? "right-key", model: "text-model", effort: "auto", priceIn: 1, priceOut: 1, monthlyLimit: more.limit ?? null });
const app = (): App => testApp({ fetch });
const wait = async (ctx: App, shots: Shots, times = 1) => { for (let i = 0; i < times; i++) { ctx.clock.now += 61_000; await shots.tick(); } };
const used = (ctx: Ctx) => all<{ purpose: string; cost: number; business: string }>(ctx.hub.db, "SELECT purpose, cost, business FROM llm_usage ORDER BY id");

test("without an AI for videos, the page says what is missing and nothing can be ordered", async () => {
  const ctx = app(), shots = begin(ctx);
  expect(await shots.view()).toMatchObject({ makers: [], setup: null, problem: null, limit: 10, spent: 0, shots: [] });
  await expect(shots.make(order(), 1)).rejects.toThrow("Google Gemini, OpenRouter or Higgsfield");
});

test("Google makes an upright video, and its real cost is counted", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "gemini");
  const view = await shots.view();
  // A newer model whose price the app does not know is not offered.
  expect(view.models.map((m) => m.id)).toEqual(["gemini-omni-1.2-flash"]);
  const price = await shots.price(order());
  expect(price).toBeCloseTo(0.3475, 3);
  expect(s.orders).toHaveLength(0);
  expect(await shots.make(order(), price)).toMatchObject({ state: "making", media: null });
  await shots.idle();
  expect(s.orders[0]!.body).toMatchObject({ store: false, response_format: { type: "video", aspect_ratio: "9:16", resolution: "720p", duration: "5s" } });
  const [done] = shots.list();
  expect(done).toMatchObject({ state: "ready", error: null });
  const film = getMedia(ctx, done!.media!);
  expect(film).toMatchObject({ mime: "video/mp4", ai: true, width: 720, height: 1280, alt: order().idea });
  expect(used(ctx)).toMatchObject([{ purpose: "video", business: ctx.business }]);
  expect(used(ctx)[0]!.cost).toBeCloseTo((100 * 1.5 + 5 * 5792 * 12) / 1e6, 5);
  // It can be cut, put into a video and into a post, like a film of the owner.
  expect(new Videos(ctx, new Llm(ctx)).clips().map((m) => m.id)).toEqual([film.id]);
  expect(forPosts(ctx, 10).map((m) => m.id)).toEqual([film.id]);
  await removeUpload(ctx, film.id);
  expect(shots.list()).toEqual([]);
});

test("a photo comes to life, and the order says that it must stay true", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "gemini");
  const photo = await addMedia(ctx, "soup.png", PNG);
  const o = order({ photo: photo.id });
  await shots.make(o, await shots.price(o));
  await shots.idle();
  const input = s.orders[0]!.body.input;
  expect(input[0]).toEqual({ type: "image", mime_type: "image/png", data: PNG.toString("base64") });
  expect(input[1].text).toContain("as they really are");
  expect(input[1].text).toContain("No famous people");
  const film = await shots.list()[0]!.media!;
  await expect(shots.make(order({ photo: film }), 1)).rejects.toThrow("JPG, PNG or WebP");
});

test("what Google refuses costs nothing, and the owner reads why", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "gemini");
  await shots.make(order({ idea: "something forbidden" }), 1);
  await shots.idle();
  expect(shots.list()).toMatchObject([{ state: "failed", cost: 0, media: null }]);
  expect(shots.list()[0]!.error).toContain("did not want to make this video");
  expect(used(ctx)[0]!.cost).toBe(0);
  // After a fault on the other side nobody knows, so the money stays counted.
  await shots.make(order({ idea: "broken" }), 1);
  await shots.idle();
  expect(shots.list()[0]).toMatchObject({ state: "unknown" });
  expect(shots.list()[0]!.error).toContain("may have cost you money");
  expect(used(ctx)[1]!.cost).toBeGreaterThan(0.3);
});

test("the prices of OpenRouter are read from its list, and models without a clear price are left out", async () => {
  const p = (pricing_skus: Record<string, string>, size = "720p", photo = false, supported_qualities: string[] | null = null) => routerPrice({ pricing_skus, supported_qualities }, { size, seconds: 10, shape: "wide", photo });
  expect(p({ duration_seconds_with_audio: "0.12", duration_seconds_with_audio_720p: "0.10", duration_seconds_without_audio: "0.08" })).toBeCloseTo(1);
  expect(p({ duration_seconds_with_audio: "0.12", duration_seconds_with_audio_720p: "0.10" }, "1080p")).toBeCloseTo(1.2);
  expect(p({ cents_per_video_output_second_720p: "3", cents_per_image_input: "1" }, "720p", true)).toBeCloseTo(0.31);
  expect(p({ cents_per_second_output_low_720p: "10", cents_per_second_output_high_720p: "12" }, "720p", false, ["low", "high"])).toBeCloseTo(1.2);
  expect(p({ duration_seconds_480p: "0.02", long_duration_seconds_480p: "0.03" }, "480p")).toBeCloseTo(0.3);
  expect(p({ cents_per_second_output: "1", minimum_cents_per_generation: "56" })).toBeCloseTo(0.56);
  expect(p({ video_tokens: "0.0000117" })).toBeNull();
  const ctx = app(), shots = begin(ctx);
  add(ctx, "openrouter");
  const { models } = await shots.view();
  expect(models.map((m) => m.id)).toEqual(["google/gemini-omni-1.2-flash", "runway/gen-4.5"]);
  expect(models[0]).toMatchObject({ sizes: ["360p", "720p", "1080p", "4K"], lengths: [3, 5, 8, 10, 15], photo: true, sound: true });
});

test("OpenRouter works on it while the app may be closed, and the video comes afterwards", async () => {
  const ctx = app();
  let shots = begin(ctx);
  add(ctx, "openrouter");
  s.patience = 1;
  const photo = await addMedia(ctx, "soup.png", PNG);
  const o = order({ photo: photo.id });
  await shots.make(o, await shots.price(o));
  await wait(ctx, shots);
  expect(shots.list()).toMatchObject([{ state: "making" }]);
  // The app is started again.
  await shots.stop();
  shots = begin(ctx);
  shots.start();
  later(() => shots.stop());
  await wait(ctx, shots);
  expect(shots.list()).toMatchObject([{ state: "ready", cost: 0.31 }]);
  expect(used(ctx)).toMatchObject([{ cost: 0.31 }]);
  expect(s.orders).toHaveLength(1);
});

test("a video that fails at OpenRouter is not counted, and no money there is said clearly", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "openrouter");
  await shots.make(order({ idea: "something forbidden" }), 1);
  await shots.make(order({ idea: "broken" }), 1);
  await wait(ctx, shots);
  expect(shots.list().map((x) => [x.state, x.cost])).toEqual([["failed", 0], ["failed", 0]]);
  expect(shots.list()[0]!.error).toContain("Provider error");
  await expect(shots.make(order({ idea: "penniless" }), 1)).rejects.toThrow("no credit left");
  expect(shots.list()).toHaveLength(2);
  expect(used(ctx).every((u) => u.cost === 0)).toBe(true);
  // The line breaks right after the order: nobody knows, and the app says so.
  await expect(shots.make(order({ idea: "vanish" }), 1)).rejects.toThrow("Nobody knows");
  expect(shots.list()[0]).toMatchObject({ state: "unknown" });
});

test("while the service cannot be reached, the app goes on trying", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "openrouter");
  await shots.make(order(), 1);
  s.down = true;
  await wait(ctx, shots, 2);
  expect(shots.list()).toMatchObject([{ state: "making", error: expect.stringContaining("could not be reached") }]);
  await expect(shots.remove(shots.list()[0]!.id)).rejects.toThrow("still being made");
  s.down = false;
  await wait(ctx, shots);
  expect(shots.list()).toMatchObject([{ state: "ready", error: null }]);
});

test("Higgsfield: a key in one piece, a price before each order, and no key for strangers", async () => {
  const ctx = app(), shots = begin(ctx), llm = new Llm(ctx);
  await expect(shots.connect("my-id:wrong")).rejects.toThrow("paste all of it here");
  expect(llm.every()).toEqual([]);
  await shots.connect("my-id:my-secret");
  // It cannot write, so it is no model for text, and no main model.
  expect(llm.list()).toEqual([]);
  expect(getSettings(ctx).roles).toEqual({});
  expect(publicProviders().some((p) => p.id === "higgsfield")).toBe(false);
  expect(JSON.stringify(all(ctx.hub.db, "SELECT * FROM llm_connections"))).not.toContain("my-secret");
  const photo = await addMedia(ctx, "soup.png", PNG);
  for (const model of ["alibaba/wan-3.0-prime", "kling-video/v4.5-preview", "bytedance/seedance-2.5", "minimax/h3"]) {
    await shots.choose({ connectionId: llm.every()[0]!.id, model });
    const size = (await shots.view()).setup!.model.sizes[0]!;
    for (const p of [null, photo.id]) {
      const o = order({ size, photo: p }), price = await shots.price(o);
      expect(price).toBe(0.5);
      await shots.make(o, price);
      await wait(ctx, shots);
      expect(shots.list()[0], `${model} ${p}`).toMatchObject({ state: "ready", cost: 0.5 });
    }
  }
  expect(s.orders.map((x) => x.body.path)).toHaveLength(8);
  expect(s.orders[1]!.body.image_url).toBe("https://cdn.example.com/input/soup.png");
  expect(s.leaks).toBe(0);
  // A new key takes the place of the old one.
  await shots.connect("my-id:my-secret");
  expect(llm.every()).toHaveLength(1);
});

test("when Higgsfield does not say a price, only a model with a public price can be ordered", async () => {
  const ctx = app(), shots = begin(ctx);
  s.second = null;
  await shots.connect("my-id:my-secret");
  await expect(shots.price(order())).rejects.toThrow("did not say what this video costs");
  await shots.choose({ connectionId: new Llm(ctx).every()[0]!.id, model: "kling-video/v4.5-preview" });
  expect(await shots.price(order({ size: "1080p" }))).toBeCloseTo(0.985);
  await expect(shots.make(order({ size: "1080p", idea: "penniless" }), 1)).rejects.toThrow("too little money");
});

test("nothing is ordered when the price went up after the owner saw it", async () => {
  const ctx = app(), shots = begin(ctx);
  await shots.connect("my-id:my-secret");
  const seen = await shots.price(order());
  s.second = 0.3;
  await expect(shots.make(order(), seen)).rejects.toThrow("The price has changed to about $1.50");
  expect(s.orders).toEqual([]);
  expect(shots.list()).toEqual([]);
  // The button shows the new one now.
  expect(await shots.price(order())).toBe(1.5);
});

test("the monthly limit for videos counts all businesses together, also what is still being made", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "openrouter");
  const other = openBusiness(ctx.hub as Hub, createBusiness(ctx.hub as Hub));
  later(() => other.db.close());
  const second = begin(other);
  shots.setLimit(0.6);
  await shots.make(order(), 0.348);
  expect(await second.view()).toMatchObject({ limit: 0.6, shots: [] });
  expect((await second.view()).spent).toBeCloseTo(0.3475, 3);
  await expect(second.make(order(), 0.348)).rejects.toThrow("You allow $0.60 a month");
  expect(s.orders).toHaveLength(1);
  // A new month.
  await wait(ctx, shots);
  ctx.clock.now += 31 * 86_400_000;
  expect((await shots.view()).spent).toBe(0);
  shots.setLimit(0);
  await expect(shots.make(order(), 0.348)).rejects.toThrow("You allow $0.00");
  shots.setLimit(null);
  expect((await shots.view()).limit).toBeNull();
  // The video stays in its own business.
  expect(shots.list()).toHaveLength(1);
  expect(second.list()).toEqual([]);
  expect(forPosts(other, 10)).toEqual([]);
});

test("the limit of the AI itself counts too, and only two videos are made at once", async () => {
  const ctx = app(), shots = begin(ctx);
  const c = add(ctx, "openrouter", { limit: 0.2 });
  await expect(shots.make(order(), 0.348)).rejects.toThrow("monthly spending limit");
  new Llm(ctx).update(c.id, { provider: "openrouter", baseUrl: `${url}/api/v1`, model: "text-model", effort: "auto", monthlyLimit: null });
  await shots.make(order(), 1);
  await shots.make(order(), 1);
  await expect(shots.make(order(), 1)).rejects.toThrow("Two videos are being made already");
});

test("an app that was closed while Google worked says honestly that it does not know", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "gemini");
  run(ctx.db, "INSERT INTO shots (state, connection_id, model, name, idea, shape, seconds, size, cost, at) VALUES ('making', 1, 'm', 'M', 'Soup', 'story', 5, '720p', 0.3, 1)");
  shots.start();
  await shots.stop();
  expect(shots.list()).toMatchObject([{ state: "unknown", error: expect.stringContaining("Nobody knows") }]);
  await shots.remove(shots.list()[0]!.id);
  expect(shots.list()).toEqual([]);
});

test("closing the app does not wait for a video that Google is still making", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "gemini");
  let open!: () => void;
  s.gate = new Promise<void>((r) => { open = r; });
  await shots.make(order(), 1);
  // Cleaning up the memory made Google's library forget that it should stop.
  setFlagsFromString("--expose-gc");
  const cleaning = setInterval(runInNewContext("gc") as () => void, 20);
  later(() => { clearInterval(cleaning); open(); });
  const before = Date.now();
  await shots.stop(300);
  open();
  expect(Date.now() - before).toBeLessThan(4_000);
  expect(shots.list()).toMatchObject([{ state: "unknown", error: expect.stringContaining("Nobody knows") }]);
  // It may be paid, so it stays counted.
  expect(used(ctx)[0]!.cost).toBeGreaterThan(0.3);
});

test("the Test button costs nothing and makes nothing", async () => {
  const ctx = app(), shots = begin(ctx);
  add(ctx, "gemini");
  expect(await shots.test()).toMatchObject({ model: "Gemini Omni 1.2 Flash", seconds: 3, size: "360p" });
  expect(s.orders).toEqual([]);
  expect(used(ctx)).toEqual([]);
  const wrong = app(), bad = begin(wrong);
  add(wrong, "gemini", { key: "wrong" });
  await expect(bad.test()).rejects.toThrow("API key was not accepted");
  expect((await bad.view()).problem).toContain("API key was not accepted");
});

test("music from Google lands in the list of this business, with its length and its cost", async () => {
  expect(mp3Seconds(mp3(30))).toBeCloseTo(30, 0);
  expect(mp3Seconds(Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 1, 0]), Buffer.alloc(128), mp3(12)]))).toBeCloseTo(12, 0);
  expect(mp3Seconds(new Uint8Array(500))).toBeNull();
  const ctx = app(), shots = begin(ctx);
  await expect(shots.compose({ mood: "calm piano", seconds: 60 })).rejects.toThrow("Google Gemini");
  add(ctx, "gemini");
  const made = await shots.compose({ mood: "Calm piano", seconds: 120 });
  expect(made).toMatchObject({ cost: 0.1, track: { name: "AI Calm piano" } });
  expect(made.track.seconds).toBeCloseTo(30, 0);
  expect(s.orders[0]!.body.model).toBe("lyria-4");
  expect(s.orders[0]!.body.input).toContain("2-minute");
  expect(s.orders[0]!.body.input).toContain("Instrumental only.");
  expect(new Videos(ctx, new Llm(ctx)).music()).toHaveLength(1);
  expect(used(ctx)).toMatchObject([{ purpose: "music", cost: 0.1 }]);
  await expect(shots.compose({ mood: "forbidden song", seconds: 60 })).rejects.toThrow("Leave out names of singers");
  expect(used(ctx)).toHaveLength(1);
});

test("new videos get the usual voice, and older ones keep theirs", () => {
  const ctx = app(), shots = begin(ctx), llm = new Llm(ctx), videos = new Videos(ctx, llm);
  llm.create({ provider: "openai", apiKey: "k", model: "m", effort: "auto" });
  const before = videos.create({ title: "Old" });
  const wanted = videos.voices()[0]!.speakers[1]!.id;
  shots.chooseVoice(wanted);
  expect(videos.create({ title: "New" }).plan.speaker).toBe(wanted);
  expect(videos.get(before.id).plan.speaker).toBe("");
  shots.chooseVoice("gemini:nobody");
  expect(videos.create({ title: "Third" }).plan.speaker).toBe("");
  expect(one(ctx.db, "SELECT 1 FROM shots")).toBeUndefined();
});

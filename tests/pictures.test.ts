import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { describePicture, missingShapes, pictureFor, SHAPES, suggestShapes } from "../src/shared/pictures.ts";
import type { PictureEvent } from "../src/shared/types.ts";
import { connectAccount } from "../src/server/accounts.ts";
import { Agent } from "../src/server/agent.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { saveBrain } from "../src/server/brain.ts";
import { type Ctx } from "../src/server/context.ts";
import { all, one } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addMedia, dimensions, getMedia } from "../src/server/media.ts";
import { approvePost, createPost, getPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { type PictureInput, Studio } from "../src/server/studio.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { drawing, googlePictures, openAiPictures, type Order } from "./helpers/fake-pictures.ts";
import { cleverEnough, likeOpenAi, reply, serve, type Step, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const order = (more: Partial<PictureInput> = {}): PictureInput => ({ idea: "A bowl of tomato soup on a wooden table", words: "", look: "photo", brand: true, shapes: ["square"], sources: [], ...more });

/** An app whose OpenAI key can write and draw. */
async function setup(more: { key?: string; limit?: number; net?: typeof fetch; steps?: Step[] } = {}) {
  const orders: Order[] = [];
  const pictures = openAiPictures(orders);
  const text = likeOpenAi(more.steps ? (_, res) => streamAnswer(res, more.steps!.shift() ?? { text: "Done." }) : cleverEnough());
  const server = await serve(async (req, res) => { if (!(await pictures(req, res))) await text(req, res); });
  later(server.close);
  const ctx = testApp({ fetch: more.net });
  const llm = new Llm(ctx);
  const studio = new Studio(ctx, llm);
  const c = llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: more.key ?? "sk-test-0123456789", model: "gpt-6-sol", effort: "auto", priceIn: 2, priceOut: 10, monthlyLimit: more.limit });
  return { ctx, llm, studio, orders, server, connection: c.id };
}

test("shapes: the fewest that suit every chosen network, and the best one for each", () => {
  expect(suggestShapes([])).toEqual(["square"]);
  expect(suggestShapes(["instagram"])).toEqual(["portrait"]);
  expect(suggestShapes(["x"])).toEqual(["wide"]);
  expect(suggestShapes(["instagram", "x", "linkedin"])).toEqual(["square"]);
  expect(suggestShapes(["instagram", "facebook", "wordpress"])).toEqual(["portrait", "wide"]);
  expect(suggestShapes(["tiktok", "pinterest", "instagram"]).sort()).toEqual(["portrait", "story", "tall"]);
  const p = { width: 1024, height: 1024, versions: [{ width: 1792, height: 1008 }, { width: 756, height: 1344 }] };
  expect(pictureFor("wordpress", p).width).toBe(1792);
  expect(pictureFor("tiktok", p).height).toBe(1344);
  expect(pictureFor("instagram", p).width).toBe(1024);
  // Nothing fits exactly, so the closest is used: a phone photo is nearer to a tall picture than a wide one is.
  expect(pictureFor("pinterest", { width: 3000, height: 2000, versions: [{ width: 1024, height: 1280 }] }).height).toBe(1280);
  expect(missingShapes(["pinterest", "x"], p)).toEqual(["tall"]);
  expect(missingShapes(["x"], { width: null, height: null, versions: [] })).toEqual([]);
  // OpenAI's rules for sizes.
  for (const s of SHAPES) expect(s.width % 16 === 0 && s.height % 16 === 0 && Math.abs(s.width / s.height / (Number(s.ratio.split(":")[0]) / Number(s.ratio.split(":")[1])) - 1) < 0.01, s.id).toBe(true);
});

test("the size of a picture is read from the file, also when a phone stored it lying on its side", () => {
  expect(dimensions(drawing(64, 40))).toEqual({ width: 64, height: 40 });
  expect(dimensions(Buffer.from("GIF89a\x20\x03\x58\x02\0\0\0\0", "latin1"))).toEqual({ width: 800, height: 600 });
  const webp = (kind: string, rest: number[]) => Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBP" + kind, "latin1"), Buffer.from(rest)]);
  expect(dimensions(webp("VP8X", [10, 0, 0, 0, 0, 0, 0, 0, 0x1f, 0x03, 0, 0x57, 0x02, 0]))).toEqual({ width: 800, height: 600 });
  expect(dimensions(webp("VP8 ", [10, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x20, 0x03, 0x58, 0x02]))).toEqual({ width: 800, height: 600 });
  expect(dimensions(webp("VP8L", [10, 0, 0, 0, 0x2f, 0x1f, 0xc3, 0x95, 0x00]))).toEqual({ width: 800, height: 600 });
  const frame = [0xff, 0xc0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0];
  const jfif = [0xff, 0xe0, 0, 4, 0, 0];
  expect(dimensions(Buffer.from([0xff, 0xd8, ...jfif, ...frame]))).toEqual({ width: 800, height: 600 });
  const exif = [...Buffer.from("Exif\0\0", "latin1"), 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0];
  expect(dimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif, ...frame]))).toEqual({ width: 600, height: 800 });
  expect(dimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff]))).toBeNull();
});

test("the description of a picture says what can be seen, and is never an order", async () => {
  // This is how the first real plan put it.
  expect(describePicture("Show an unbranded chatbot interface on a phone, with a simple handover. Set it against a softly lit desk in the late afternoon.", "When humans take over"))
    .toBe("An unbranded chatbot interface on a phone, with a simple handover. It says: When humans take over");
  expect(describePicture("Please make me a warm photo of our soup. The window is open. Use soft light.", "")).toBe("Our soup. The window is open.");
  expect(describePicture("make a poster showing two cooks", "")).toBe("Two cooks");
  for (const same of ["A bowl of tomato soup on a wooden table", "Make-up on a glass shelf", "Design studio in the morning light", "Ein Teller Suppe. Warmes Licht."]) expect(describePicture(same, "")).toBe(same);
  // The AI's own description comes first. Words that it quotes are not said twice.
  expect(describePicture("Show soup", "Lunch is ready", "Eine Suppe am Fenster. Darauf steht: „Lunch is ready“.")).toBe("Eine Suppe am Fenster. Darauf steht: „Lunch is ready“.");
  const { studio } = await setup();
  const { picture: a } = await studio.make(order({ idea: "Show a bowl of soup", shows: "A bowl of soup stands on a table.", shapes: ["square", "wide"] }), "user");
  expect([a.alt, a.versions[0]!.alt, a.name, a.idea]).toEqual(["A bowl of soup stands on a table.", "A bowl of soup stands on a table.", "A bowl of soup stands on square.png", "Show a bowl of soup"]);
  // A change keeps the description, unless there is a new one.
  expect((await studio.make(order({ idea: "Warmer light", change: a.id }), "user")).picture.alt).toBe(a.alt);
  expect((await studio.make(order({ idea: "Add a spoon", change: a.id, shows: "A bowl of soup and a spoon." }), "user")).picture.alt).toBe("A bowl of soup and a spoon.");
});

test("OpenAI: one picture in two shapes, in the brand colours, and the cost is counted", async () => {
  const { ctx, llm, studio, orders, connection } = await setup();
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", summary: "A soup shop.", colors: ["#0d6b54", "#f0c069"] });
  const seen: PictureEvent[] = [];
  const { picture, problem } = await studio.make(order({ shapes: ["square", "wide"], words: "Soup is on" }), "user", (e) => seen.push(e));
  expect(problem).toBeNull();
  expect(orders.map((o) => [o.path, o.size, o.quality, o.model])).toEqual([["generations", "1024x1024", "high", "gpt-image-2.6-sunburst"], ["edits", "1792x1008", "high", "gpt-image-2.6-sunburst"]]);
  expect(orders[0]!.prompt).toMatch(/tomato soup[\s\S]*Lunch Corner[\s\S]*#0d6b54, #f0c069[\s\S]*“Soup is on”[\s\S]*square/);
  expect(orders[1]!.pictures).toHaveLength(1);
  expect(picture).toMatchObject({ width: 1024, height: 1024, ai: true, posts: 0, words: "Soup is on", versions: [{ width: 1792, height: 1008, versions: [] }] });
  expect(picture.alt).toContain("tomato soup");
  expect(picture.name).toMatch(/^A bowl of tomato soup on square\.png$/);
  // 200 tokens of text at 5, 1756 of picture at 30, and for the second one 1000 of picture in at 8.
  const first = (200 * 5 + 1756 * 30) / 1e6, second = first + (1000 * 8) / 1e6;
  expect(picture.cost).toBeCloseTo(first + second, 6);
  expect(llm.get(connection).spentThisMonth).toBeCloseTo(first + second, 6);
  // The first one is shown as soon as it is there.
  expect(seen.map((e) => (e.type === "picture" ? e.picture.versions.length : e.type))).toEqual([0, 1]);
  expect(studio.list().map((p) => p.id)).toEqual([picture.id]);
});

test("without brand colours or words, the order says so, and a different look and quality are used", async () => {
  const { studio, orders } = await setup();
  await studio.make(order({ look: "poster", quality: "draft", brand: false, shapes: ["story"] }), "user");
  expect(orders[0]).toMatchObject({ size: "1008x1792", quality: "low" });
  expect(orders[0]!.prompt).toMatch(/bold graphic poster/);
  expect(orders[0]!.prompt).toMatch(/No words, letters/);
  expect(orders[0]!.prompt).toMatch(/top sixth/);
  expect(orders[0]!.prompt).not.toMatch(/colours of the brand/);
});

test("a picture is changed into a new one, and the owner's own photos can be used", async () => {
  const { ctx, studio, orders } = await setup();
  const photo = await addMedia(ctx, "shop.png", drawing(300, 200));
  const { picture: a } = await studio.make(order({ sources: [photo.id] }), "user");
  expect(orders[0]).toMatchObject({ path: "edits", pictures: [{ type: "image/png" }] });
  expect(orders[0]!.prompt).toMatch(/as it really is[\s\S]*Do not change the face/);
  const { picture: b } = await studio.make(order({ idea: "Make the light warmer", change: a.id }), "user");
  expect(b.id).not.toBe(a.id);
  expect(orders[1]!.prompt).toMatch(/^Change the first attached picture: Make the light warmer\s+Keep everything else/);
  expect(b.idea).toBe("A bowl of tomato soup on a wooden table\nMake the light warmer");
  expect(b.alt).toBe(a.alt);
  expect(studio.list().map((p) => p.id)).toEqual([b.id, a.id]);
  const film = await addMedia(ctx, "film.mp4", Buffer.from("\0\0\0\x18ftypisom\0\0\0\0", "latin1"));
  await expect(studio.make(order({ sources: [film.id] }), "user")).rejects.toThrow(/cannot start from film\.mp4/);
  // A photo of the owner gets other shapes too. It does not become a studio picture.
  const { picture: wide } = await studio.extend(photo.id, ["story"], "user");
  expect(wide).toMatchObject({ id: photo.id, ai: false, versions: [{ height: 1792, ai: true }] });
  expect(studio.list()).toHaveLength(2);
  await expect(studio.extend(photo.id, ["story"], "user")).rejects.toThrow(/already has/);
});

test("problems are explained, and what was made before the problem is kept", async () => {
  const { studio, llm, connection } = await setup();
  await expect(studio.make(order({ idea: "Something forbidden" }), "user")).rejects.toThrow(/declined this request/);
  await expect(studio.make(order({ idea: "unverified account" }), "user")).rejects.toThrow(/Verify Organization/);
  await expect(studio.make(order({ idea: "broken" }), "user")).rejects.toThrow(/problem on its side/);
  expect(studio.list()).toHaveLength(0);
  expect(studio.making).toBe(0);
  expect(llm.get(connection).spentThisMonth).toBe(0);
  const wrong = await setup({ key: "sk-wrong-0123456789" });
  await expect(wrong.studio.make(order(), "user")).rejects.toThrow(/key was not accepted/);
  // The key never appears in what the app says.
  await wrong.studio.make(order(), "user").catch((e: { detail: string }) => expect(e.detail).not.toContain("sk-wrong"));
});

test("a shape that fails does not take the picture with it", async () => {
  const s = await serve(async (req, res) => { if (req.path.endsWith("/edits")) reply(res, 500, { error: { message: "down" } }); else await openAiPictures()(req, res); });
  later(s.close);
  const ctx = testApp();
  const llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${s.url}/v1`, apiKey: "sk-test-0123456789", model: "gpt-6-sol", effort: "auto" });
  const { picture, problem } = await new Studio(ctx, llm).make(order({ shapes: ["square", "wide"] }), "user");
  expect(problem).toMatch(/“Wide” could not be made/);
  expect(picture.versions).toHaveLength(0);
  expect(s.requests.filter((r) => r.path.endsWith("/edits"))).toHaveLength(1);
});

test("the monthly limit is checked for all shapes before the first one is made", async () => {
  const { studio, orders } = await setup({ limit: 0.12 });
  await expect(studio.make(order({ shapes: ["square", "wide", "tall"] }), "user")).rejects.toThrow(/monthly spending limit/);
  expect(orders).toHaveLength(0);
  await studio.make(order({ shapes: ["square", "wide"] }), "user");
  await expect(studio.make(order(), "user")).rejects.toThrow(/monthly spending limit/);
});

test("which AI draws: the first that can, then the owner's choice, and never one that cannot", async () => {
  const ctx = testApp();
  const llm = new Llm(ctx);
  const studio = new Studio(ctx, llm);
  const claude = llm.create({ provider: "anthropic", apiKey: "sk-ant-0123456789", model: "claude-opus-5-6", effort: "auto" });
  expect(studio.setup()).toBeNull();
  await expect(studio.make(order(), "user")).rejects.toThrow(/need an AI from OpenAI or Google/);
  const google = llm.create({ provider: "gemini", apiKey: "AIza0123456789abcd", model: "gemini-3.5-flash", effort: "auto" });
  const open = llm.create({ provider: "openai", apiKey: "sk-0123456789abcdef", model: "gpt-6-sol", effort: "auto" });
  expect(studio.setup()).toMatchObject({ connectionId: google.id, model: "gemini-nano-banana-3", quality: "good" });
  expect(studio.choose({ connectionId: open.id, model: "gpt-image-2.6-flare", quality: "finest" })).toMatchObject({ connectionId: open.id, quality: "finest" });
  expect(() => studio.choose({ connectionId: claude.id, model: "x", quality: "good" })).toThrow(/cannot make pictures/);
  // Google has no draft level, so a saved one falls back.
  studio.choose({ connectionId: google.id, model: "gemini-nano-banana-3", quality: "draft" });
  expect(studio.setup()!.quality).toBe("good");
  llm.remove(google.id);
  expect(studio.setup()).toMatchObject({ connectionId: open.id, model: "gpt-image-2.6-sunburst" });
});

test("OpenAI: only picture models that will stay are offered", async () => {
  const s = await serve((_, res) => reply(res, 200, { data: ["gpt-6.3-astra", "gpt-image-1", "gpt-image-1-mini", "gpt-image-2", "gpt-image-2-2026-04-21", "gpt-image-2.5-flare", "gpt-image-2.5-flare-2026-09-08", "gpt-image-2.6-sunburst", "gpt-image-3"].map((id) => ({ id })) }));
  later(s.close);
  const ctx = testApp();
  const llm = new Llm(ctx);
  const c = llm.create({ provider: "openai", baseUrl: `${s.url}/v1`, apiKey: "sk-test-0123456789", model: "gpt-6-sol", effort: "auto" });
  expect((await new Studio(ctx, llm).models(c.id)).map((m) => m.id).sort()).toEqual(["gpt-image-2.5-flare", "gpt-image-2.6-sunburst", "gpt-image-3"]);
});

test("Google: request, answer, cost and a refusal", async () => {
  const orders: any[] = [];
  const s = await serve(googlePictures(orders));
  later(s.close);
  const ctx = testApp();
  const llm = new Llm(ctx);
  const studio = new Studio(ctx, llm);
  const c = llm.create({ provider: "gemini", baseUrl: s.url, apiKey: "AIza0123456789abcd", model: "gemini-3.5-flash", effort: "auto" });
  expect((await studio.models(c.id)).map((m) => m.id)).toEqual(["gemini-nano-banana-3", "gemini-3-pro-image"]);
  const { picture } = await studio.make(order({ shapes: ["portrait", "wide"] }), "user");
  expect(orders.map((o) => [o.model, o.response_format.aspect_ratio, o.response_format.image_size])).toEqual([["gemini-nano-banana-3", "4:5", "1K"], ["gemini-nano-banana-3", "16:9", "1K"]]);
  expect(orders[1].input[1]).toMatchObject({ type: "image", mime_type: "image/png" });
  expect(picture.versions).toHaveLength(1);
  expect(picture.cost).toBeCloseTo(2 * ((300 * 1.5 + 100 * 7.5 + 1120 * 30) / 1e6), 6);
  // Google's shapes are some pixels off. They still count as the shape that was asked for.
  expect(pictureFor("instagram", picture).height).toBe(1120);
  expect(missingShapes(["instagram", "x"], picture)).toEqual([]);
  await expect(studio.make(order({ idea: "Something forbidden" }), "user")).rejects.toThrow(/declined this request/);
  const wrong = new Llm(ctx).create({ provider: "gemini", baseUrl: s.url, apiKey: "AIza-wrong-0123456", model: "gemini-3.5-flash", effort: "auto" });
  studio.choose({ connectionId: wrong.id, model: "gemini-nano-banana-3", quality: "good" });
  await expect(studio.make(order(), "user")).rejects.toThrow(/key was not accepted/);
  expect(s.requests.filter((r) => r.path.includes("interactions"))).toHaveLength(4);
});

/** Two channels that like different shapes. */
async function twoChannels() {
  const files: { to: string; size: number }[] = [];
  const net = fakeFetch(async (c) => {
    if (c.url.host === "discord.com") {
      if (c.method === "GET") return { name: "Shop", guild_id: "g" };
      const file = (c.body as FormData).get("files[0]") as File;
      files.push({ to: "discord", size: file.size });
      return { id: "m1", channel_id: "c" };
    }
    throw new Error(`Unexpected ${c.url}`);
  });
  const app = await setup({ net: net.fetch });
  const discord = await connectAccount(app.ctx, "discord", { webhook: "https://discord.com/api/webhooks/1/secret-hook" });
  const post = (mediaIds: number[]) => createPost(app.ctx, { title: "", campaign: "", text: "Soup", mediaIds, targets: [{ network: "discord", accountId: discord.id }, { network: "x" }], scheduledLocal: null }, "user", true);
  return { ...app, files, post };
}

test("every network gets its own shape, and nothing changes after the owner's yes", async () => {
  const { ctx, studio, files, post } = await twoChannels();
  const { picture } = await studio.make(order({ shapes: ["wide", "square"] }), "user");
  const [wide, square] = [picture.size, picture.versions[0]!.size];
  const p = post([picture.id]);
  approvePost(ctx, p.id);
  // More shapes for an approved picture are added to a copy, so that the approved one stays as it was.
  const more = await studio.extend(picture.id, ["tall"], "user");
  expect(more.picture.id).not.toBe(picture.id);
  expect(more.picture.versions).toHaveLength(2);
  expect(more.picture.cost).toBeLessThan(0.07);
  expect(getMedia(ctx, picture.id).versions).toHaveLength(1);
  await new Publisher(ctx).tick();
  expect(files).toEqual([{ to: "discord", size: square }]);
  expect(wide).not.toBe(square);
  expect(getPost(ctx, p.id).targets.map((t) => t.status)).toEqual(["sent", "assist"]);
});

test("a shape that arrives while the owner looks at the post makes them look again", async () => {
  const { ctx, call, login, llm } = site();
  await login();
  const server = await serve(async (req, res) => void (await openAiPictures()(req, res)));
  later(server.close);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "gpt-6-sol", effort: "auto" });
  const { picture } = await ctx.studio!.make(order(), "user");
  const p = (await call("POST", "/api/posts", { title: "", campaign: "", text: "Hi", mediaIds: [picture.id], targets: [{ network: "x" }], scheduledLocal: null, submit: true })).json;
  await ctx.studio!.extend(picture.id, ["wide"], "user");
  expect((await call("POST", `/api/posts/${p.id}/approve`, { updatedAt: p.updatedAt })).status).toBe(409);
  const now = (await call("GET", `/api/posts/${p.id}`)).json;
  expect((await call("POST", `/api/posts/${p.id}/approve`, { updatedAt: now.updatedAt })).status).toBe(200);
  // The description belongs to all shapes, and it is fixed now as well.
  expect((await call("PUT", `/api/media/${picture.versions[0]?.id ?? picture.id}`, { alt: "New" })).status).toBe(409);
});

test("a shape that is ready after the approval becomes a picture of its own", async () => {
  const { ctx, studio, post } = await twoChannels();
  const { picture } = await studio.make(order(), "user");
  const p = post([picture.id]);
  // The request is under way when the owner approves.
  const work = studio.extend(picture.id, ["wide"], "user");
  approvePost(ctx, p.id);
  await work;
  expect(getMedia(ctx, picture.id).versions).toHaveLength(0);
  expect(studio.list()).toHaveLength(2);
});

test("in the browser: pictures arrive one by one, are listed, and are deleted only when no post needs them", async () => {
  const { ctx, app, call, login, llm } = site();
  await login();
  expect((await call("GET", "/api/pictures/setup")).json).toEqual({ setup: null, connections: [] });
  const text = likeOpenAi(cleverEnough());
  const pictures = openAiPictures();
  const server = await serve(async (req, res) => { if (!(await pictures(req, res))) await text(req, res); });
  later(server.close);
  const c = llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "gpt-6-sol", effort: "auto" });
  expect((await call("GET", "/api/pictures/setup")).json).toMatchObject({ setup: { model: "gpt-image-2.6-sunburst", qualities: [{ id: "draft" }, { id: "good" }, { id: "finest" }] }, connections: [{ id: c.id }] });
  expect((await call("PUT", "/api/pictures/setup", { connectionId: c.id, model: "gpt-image-2.6-flare", quality: "draft" })).json).toMatchObject({ model: "gpt-image-2.6-flare", quality: "draft" });
  const tried = (await call("POST", "/api/pictures/test")).json;
  expect(tried.picture).toMatch(/^data:image\/jpeg;base64,/);
  expect(tried.cost).toBeCloseTo(0.0257, 3);
  const login2 = await call("POST", "/api/auth/login", { name: "Owner", password: "long-enough-1" });
  const events = async (url: string, body: unknown) => {
    const r = await app.request(`http://localhost:4600${url}`, { method: "POST", body: JSON.stringify(body), headers: { host: "localhost:4600", cookie: login2.set!.split(";")[0]!, "content-type": "application/json" } });
    return (await r.text()).split("\n\n").filter(Boolean).map((x) => JSON.parse(x.replace(/^data: /, "")) as PictureEvent);
  };
  const pics = `/api/b/${ctx.business}/pictures`;
  const made = await events(pics, { idea: "Soup in a red bowl", shapes: ["square", "wide"] });
  expect(made.map((e) => e.type)).toEqual(["picture", "picture", "end"]);
  expect((await events(pics, { idea: "Something forbidden", shapes: ["square"] })).map((e) => e.type)).toEqual(["error", "end"]);
  expect((await call("POST", "/api/pictures", { idea: "x", shapes: ["square"] })).status).toBe(400);
  expect((await call("POST", "/api/pictures", { idea: "Soup", shapes: [] })).status).toBe(400);
  const { pictures: list, making } = (await call("GET", "/api/pictures")).json;
  expect([list.length, making]).toEqual([1, 0]);
  const post = (await call("POST", "/api/posts", { title: "", campaign: "", text: "Hi", mediaIds: [list[0].id], targets: [{ network: "x" }], scheduledLocal: null })).json;
  expect(post.media[0].versions).toHaveLength(1);
  expect((await call("DELETE", `/api/pictures/${list[0].id}`)).status).toBe(409);
  expect((await call("DELETE", `/api/pictures/${list[0].versions[0].id}`)).status).toBe(409);
  await call("DELETE", `/api/posts/${post.id}`);
  expect((await call("DELETE", `/api/pictures/${list[0].id}`)).status).toBe(200);
  expect(fs.readdirSync(path.join(ctx.env.dataDir, "media"))).toEqual([]);
  expect(all(ctx.db, "SELECT id FROM media")).toEqual([]);
});

test("the text of a post becomes an idea for a picture", async () => {
  const { studio, server } = await setup({ steps: [{ text: '{"idea":"A steaming bowl on a counter.","words":"","shows":"A bowl of soup."}' }] });
  expect(await studio.idea({ title: "Soup", text: "Soup starts Friday" })).toEqual({ idea: "A steaming bowl on a counter.", words: "", shows: "A bowl of soup." });
  expect(server.requests.at(-1)!.body).toContain("Soup starts Friday");
});

const ask = async (ctx: Ctx, llm: Llm, text: string) => {
  const agent = new Agent(ctx, llm);
  const { id } = agent.create();
  await agent.send(id, text, () => undefined);
  return agent.open(id).messages.at(-1)!;
};
const makePicture = (args: object): Step => ({ tools: [{ name: "make_picture", args: { post_id: null, idea: "A red bowl of soup", words: "", shows: "A red bowl of soup on a table.", look: "auto", change_picture_id: null, ...args } }] });

test("chat: a picture goes into the post in the right shape, and the post waits for approval again", async () => {
  const { ctx, llm, orders } = await setup({ steps: [makePicture({ post_id: 1 }), { text: "Please look at it." }, makePicture({ post_id: 1, change_picture_id: 1, idea: "Warmer light" }), { text: "Changed." }, makePicture({}), { text: "Here it is." }] });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", colors: ["#0d6b54"] });
  const p = createPost(ctx, { title: "Soup", campaign: "", text: "Soup!", mediaIds: [], targets: [{ network: "pinterest" }], scheduledLocal: null }, "user", true);
  approvePost(ctx, p.id);
  const first = await ask(ctx, llm, "Add a picture");
  expect(first.tools).toMatchObject([{ name: "make_picture", error: false, posts: [1] }]);
  expect(getPost(ctx, 1)).toMatchObject({ status: "review", media: [{ id: 1, width: 1024, height: 1536, alt: "A red bowl of soup on a table." }] });
  await ask(ctx, llm, "Warmer please");
  expect(getPost(ctx, 1).media.map((m) => m.id)).toEqual([2]);
  expect(orders.at(-1)).toMatchObject({ path: "edits", size: "1024x1536" });
  // A change must not repaint the picture in the brand colours.
  expect(orders.map((o) => o.prompt.includes("#0d6b54"))).toEqual([true, false]);
  expect((await ask(ctx, llm, "Make one without a post")).tools).toMatchObject([{ pictures: [3] }]);
  expect(one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM audit WHERE action = 'picture.made' AND actor = 'agent'")!.n).toBe(3);
});

test("chat: one message cannot make endlessly many pictures", async () => {
  const { ctx, llm, orders } = await setup({ steps: [...Array.from({ length: 9 }, () => makePicture({})), { text: "Enough." }] });
  const answer = await ask(ctx, llm, "Make many pictures");
  expect(orders).toHaveLength(6);
  expect(answer.tools.filter((t) => t.error)).toHaveLength(3);
});

import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { expect, test } from "vitest";
import { getAccount, listAccounts, setUsual } from "../src/server/accounts.ts";
import { MIGRATIONS, one, openDb, run } from "../src/server/db.ts";
import { addCover, addFilmShape, addMedia, addPaper, allPictures, getMedia, uploads } from "../src/server/media.ts";
import { approvePost, createPost, getPost, inputOf, type PostInput, updatePost, withdrawPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { captionsIn, toSrt } from "../src/shared/captions.ts";
import { aiFields, cleanOptions, describeOptions, fieldsFor, fromAi, type Has, hasOf, limitsWith, lookAt, OPTIONS, type Options, optionsInWords, settleOptions } from "../src/shared/options.ts";
import { coverFor, pictureFor } from "../src/shared/pictures.ts";
import { later, PNG, testApp } from "./helpers/app.ts";
import { phoneFilm } from "./helpers/films.ts";
import { DAY, world } from "./helpers/signin.ts";
import { site } from "./helpers/site.ts";

const FILM: Has = { kind: "video", count: 1, seconds: 30, width: 1080, height: 1920 };
const TEXT = hasOf([]);
const PICTURE: Has = { kind: "pictures", count: 1, seconds: null, width: 1080, height: 1350 };
const clock = { now: Date.parse("2026-12-23T12:00:00Z"), timezone: "Europe/London" };
const look = (network: string, o: Options, has: Has, text = "Soup") => lookAt("It", network, settleOptions(network, null, o, has), has, { title: "", text }, clock);
const jpeg = (width: number, height: number, mark = 0) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, mark, 0, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 0xff, 0xd9]);
const PDF = Buffer.from("%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n");
const SRT = "1\n00:00:00,000 --> 00:00:02,000\nHello\n";

test("the list: every setting has a form, and those further up decide about those below", () => {
  for (const [network, fields] of Object.entries(OPTIONS)) {
    expect(new Set(fields.map((f) => f.key)).size, network).toBe(fields.length);
    for (const f of fields) {
      if (f.type === "select") expect(!!f.options || !!f.from, `${network} ${f.key}`).toBe(true);
      if (f.type === "list") expect(f.max && f.most, `${network} ${f.key}`).toBeTruthy();
    }
  }
  const seen = (network: string, o: Options, has: Has) => fieldsFor(network, settleOptions(network, null, o, has), has).map((f) => f.key);
  expect(seen("instagram", { as: "story" }, FILM)).toEqual(["as", "shape", "people"]);
  expect(seen("instagram", {}, PICTURE)).toEqual(["as", "story", "partners", "people", "place", "paid"]);
  expect(seen("x", {}, FILM)).toEqual(["replies", "shape", "paid"]);
  expect(seen("x", { poll: ["a", "b"] }, TEXT)).toEqual(["replies", "poll", "pollHours", "paid"]);
  expect(seen("google-business", { as: "OFFER" }, TEXT)).toEqual(["as", "title", "from", "to", "coupon", "redeem", "terms"]);
});

test("the post comes first, then the usual of the channel, then the standard", () => {
  const usual = { privacy: "unlisted", category: "27", playlist: "p1", playlistName: "Recipes", tags: ["never"] };
  expect(settleOptions("youtube", usual, { category: "10" }, FILM)).toEqual({ privacy: "unlisted", category: "10", playlist: "p1", playlistName: "Recipes", kids: "no", notify: true, embed: true, license: "youtube" });
  // Another playlist does not get the name of the usual one, and none is a choice too.
  expect(settleOptions("youtube", usual, { playlist: "p2", playlistName: "Soups" }, FILM)).toMatchObject({ playlist: "p2", playlistName: "Soups" });
  expect(settleOptions("youtube", usual, { playlist: "" }, FILM)).toMatchObject({ playlist: "" });
  // The poll and the cover do not fit a post with a picture, so they are left out.
  expect(settleOptions("threads", null, { poll: ["a", "b"], topic: "Food" }, PICTURE)).toEqual({ topic: "Food", replies: "everyone" });
  expect(settleOptions("tiktok", { how: "inbox", privacy: "SELF_ONLY" }, { comments: true }, FILM)).toEqual({ how: "inbox" });
});

test("what comes from a screen or from the AI is put into form", () => {
  expect(cleanOptions("youtube", { tags: "#soup,  winter   food , soup,#", paid: "yes", unknown: 1, title: "x" })).toEqual({ tags: ["soup", "winter food"], paid: true });
  expect(cleanOptions("instagram", { partners: ["@ann", "bob"] })).toEqual({ partners: ["ann", "bob"] });
  expect(cleanOptions("discord", { nothing: true })).toBeNull();
  expect(cleanOptions("tiktok", { how: "direct" })).toBeNull();
  for (const [network, raw, why] of [
    ["youtube", { privacy: "secret" }, /choose again/], ["youtube", { publishAt: "tomorrow" }, /a day and a time/], ["pinterest", { link: "javascript:alert(1)" }, /https/],
    ["x", { poll: ["a", "b", "c", "d", "e"] }, /at most 4/], ["x", { poll: ["a", "b".repeat(26)] }, /too long/], ["youtube", { cover: "abc" }, /cannot be used/], ["threads", { topic: "x".repeat(51) }, /at most 50/],
  ] as const) expect(() => cleanOptions(network, raw)).toThrow(why);
  // Of the AI's ideas, those that fit are kept.
  expect(fromAi("wordpress", [{ name: "excerpt", value: "Short" }, { name: "slug", value: "x".repeat(200) }, { name: "privacy", value: "x" }, { name: "tags", value: "soup, winter" }])).toEqual({ excerpt: "Short", tags: ["soup", "winter"] });
  expect(fromAi("x", [])).toBeNull();
  // The AI never decides who sees a post, or that nobody paid for it.
  expect(aiFields("youtube", FILM).map((f) => f.key)).toEqual(["tags", "language"]);
  for (const network of Object.keys(OPTIONS)) expect(aiFields(network, FILM).some((f) => ["privacy", "visibility", "paid", "advert", "partners", "replies", "cover"].includes(f.key))).toBe(false);
  expect(optionsInWords("youtube")).toMatchObject({ privacy: expect.stringMatching(/One of: public/), publishAt: expect.stringMatching(/2026-12-24T09:30/) });
  expect(optionsInWords("youtube")).not.toHaveProperty("cover");
});

test("the check says what each network would refuse, and what would look better", () => {
  expect(look("facebook", { as: "reel" }, { ...FILM, seconds: 95 })).toMatchObject({ problems: ["It: a reel may be 90 seconds long. Yours has 95 seconds."], hints: [{ fix: { do: "post" } }, { fix: { do: "cover" } }] });
  expect(look("facebook", { as: "reel" }, { ...FILM, width: 1920, height: 1080 }).hints[0]).toEqual({ say: "a reel must be upright, 9:16.", fix: { do: "shape", label: "Make it upright", shape: "story" } });
  expect(look("instagram", { as: "story" }, { ...FILM, seconds: 70 }).problems[0]).toMatch(/story may be 60 seconds/);
  expect(look("instagram", { story: true }, { ...FILM, seconds: 70 }).problems[0]).toMatch(/Switch off “Also show it as a story”/);
  expect(look("instagram", { partners: ["not a name"] }, PICTURE).problems[0]).toMatch(/only letters/);
  expect(look("tiktok", {}, { ...FILM, width: 1920, height: 1080 }).hints[0]).toMatchObject({ fix: { do: "shape" } });
  expect(look("youtube", { shape: "story" }, { ...FILM, width: 1920, height: 1080 }).hints[0]).toMatchObject({ say: expect.stringMatching(/no 9:16 version yet/), fix: { shape: "story" } });
  expect(look("youtube", { privacy: "planned" }, FILM).problems[0]).toMatch(/choose the time/);
  expect(look("youtube", { privacy: "planned", publishAt: "2026-12-23T12:10" }, FILM).problems[0]).toMatch(/15 minutes/);
  expect(look("youtube", { privacy: "planned", publishAt: "2026-12-24T12:10" }, FILM).problems).toEqual([]);
  expect(look("youtube", { tags: Array.from({ length: 6 }, (_, i) => `${i}${"x".repeat(90)}`) }, FILM).problems[0]).toMatch(/characters too long together/);
  expect(look("youtube", { captions: "no times" }, FILM).problems[0]).toMatch(/no times in it/);
  expect(look("youtube", { captions: SRT }, FILM).problems[0]).toMatch(/choose the language/);
  expect(look("youtube", { captions: SRT, language: "en" }, FILM).problems).toEqual([]);
  expect(look("x", { poll: ["a"] }, TEXT, "").problems).toEqual([expect.stringMatching(/at least two/), expect.stringMatching(/question/)]);
  expect(look("linkedin", { paper: 4 }, TEXT).problems).toEqual(["It: the PDF needs a title."]);
  expect(look("google-business", { as: "EVENT", title: "Soup day", from: "2027-01-02T10:00", to: "2027-01-01T10:00" }, TEXT).problems).toEqual(["It: the event ends before it begins."]);
  expect(look("google-business", { button: "BOOK" }, TEXT).problems[0]).toMatch(/needs an address/);
  expect(look("wordpress", { slug: "Best Soup" }, TEXT).problems[0]).toMatch(/lower-case/);
  expect(look("wordpress", { slug: "ciorbă-de-iarnă-2" }, TEXT).problems).toEqual([]);
  expect(limitsWith("instagram", { text: 2_200, media: 20, mediaTypes: [], mediaSize: 1, ratio: [0.8, 1.91] }, { as: "story" })).toMatchObject({ media: 1, ratio: undefined });
});

test("the last look before the approval names what is special, and always who can see it", () => {
  const lines = (network: string, o: Options, has: Has) => describeOptions(network, settleOptions(network, null, o, has), has);
  expect(lines("youtube", {}, FILM)).toEqual([{ label: "Who can see it", value: "Everyone" }]);
  expect(lines("youtube", { privacy: "planned", publishAt: "2026-12-24T09:30", notify: false, tags: ["a", "b"], playlist: "p", playlistName: "Recipes", cover: 7, captions: SRT }, FILM)).toEqual([
    { label: "Who can see it", value: "Only you at first, and everyone from a time that you choose" }, { label: "Public from", value: "2026-12-24 09:30" }, { label: "Tags", value: "a, b" }, { label: "Subtitles", value: "Yes" }, { label: "Playlist", value: "Recipes" },
    { label: "Tell the subscribers about it", value: "No" },
  ]);
  expect(lines("instagram", { partners: ["ann"] }, PICTURE)).toEqual([{ label: "Where it appears", value: "In the feed. A video becomes a reel" }, { label: "Publish together with", value: "@ann" }]);
});

test("subtitles of both kinds are read, and become what YouTube wants", () => {
  const vtt = "WEBVTT\n\nNOTE by me\n\nintro\n00:01.000 --> 00:02.500 align:start\nHello\nthere\n\n01:00:03.000 --> 01:00:04.000\nBye\n";
  expect(captionsIn(vtt)).toEqual([{ from: "00:00:01,000", to: "00:00:02,500", text: "Hello\nthere" }, { from: "01:00:03,000", to: "01:00:04,000", text: "Bye" }]);
  expect(toSrt(vtt)).toBe("1\n00:00:01,000 --> 00:00:02,500\nHello\nthere\n\n2\n01:00:03,000 --> 01:00:04,000\nBye\n");
  expect(captionsIn(SRT.replace(/\n/g, "\r\n"))).toHaveLength(1);
  expect(captionsIn("Just words")).toEqual([]);
});

test("each network gets the shape and the cover that suit it", () => {
  const film = { mime: "video/mp4", width: 1920, height: 1080, versions: [{ mime: "video/mp4", width: 1080, height: 1920 }] };
  expect(pictureFor("tiktok", film).width).toBe(1080);
  expect(pictureFor("youtube", film).width).toBe(1920);
  expect(pictureFor("youtube", film, { shape: "story" }).width).toBe(1080);
  expect(pictureFor("tiktok", film, { shape: "same" }).width).toBe(1920);
  expect(pictureFor("facebook", film, { as: "story" }).width).toBe(1080);
  const cover = { mime: "image/jpeg", width: 1280, height: 720, versions: [{ mime: "image/jpeg", width: 1080, height: 1920 }] };
  expect(coverFor(cover, film.versions[0]).width).toBe(1080);
  expect(coverFor(cover, film).width).toBe(1280);
});

const base: PostInput = { title: "Soup", campaign: "", text: "Hi", mediaIds: [], targets: [], scheduledLocal: null };
/** A YouTube channel, a film, and a post with it. */
async function channel() {
  const w = world();
  const account = await w.connect("youtube");
  const film = await addMedia(w.ctx, "soup.mp4", phoneFilm());
  const input = (options?: Options, more: Partial<PostInput> = {}): PostInput => ({ ...base, mediaIds: [film.id], targets: [{ network: "youtube", accountId: account.id, options }], ...more });
  const target = (id: number) => getPost(w.ctx, id).targets[0]!;
  return { ...w, account, film, input, target };
}

test("what was approved stays as it was, also when the usual of the channel changes", async () => {
  const { ctx, net, account, input, target } = await channel();
  setUsual(ctx, account.id, { privacy: "unlisted", category: "27", tags: ["no"], cover: 3 });
  expect(getAccount(ctx, account.id)!.usual).toMatchObject({ privacy: "unlisted", category: "27", kids: "no" });
  expect(getAccount(ctx, account.id)!.usual).not.toHaveProperty("tags");
  const p = createPost(ctx, input({ tags: ["soup"] }, { scheduledLocal: "2026-12-24T12:00" }), "user", true);
  expect(target(p.id)).toMatchObject({ options: { tags: ["soup"] }, settled: { privacy: "unlisted", category: "27", tags: ["soup"] } });
  // While it is a draft, it follows the channel.
  setUsual(ctx, account.id, { privacy: "private" });
  expect(target(p.id).settled.privacy).toBe("private");
  approvePost(ctx, p.id);
  setUsual(ctx, account.id, { privacy: "public" });
  expect(target(p.id).settled.privacy).toBe("private");
  // Somebody who changes the settings behind the back of the owner stops the post.
  const changed = (json: string) => run(ctx.db, "UPDATE post_targets SET settled = ?", json);
  const { settled } = one<{ settled: string }>(ctx.db, "SELECT settled FROM post_targets")!;
  changed(settled.replace("private", "public"));
  ctx.clock.now += DAY + 60_000;
  await new Publisher(ctx).tick();
  expect(net.posts.youtube).toEqual([]);
  expect(target(p.id).status).not.toBe("sent");
});

test("a change of the settings needs a new approval, and a withdrawn post forgets nothing", async () => {
  const { ctx, input, target, account } = await channel();
  const p = createPost(ctx, input({ tags: ["soup"] }), "user", true);
  approvePost(ctx, p.id);
  withdrawPost(ctx, p.id);
  expect(getPost(ctx, p.id)).toMatchObject({ status: "review", targets: [{ options: { tags: ["soup"] }, status: "idle" }] });
  // Who changes only the text leaves the settings alone. Who sends none takes them away.
  const now = getPost(ctx, p.id);
  updatePost(ctx, p.id, { ...inputOf(now), text: "New" }, "user", true);
  expect(target(p.id).options).toEqual({ tags: ["soup"] });
  updatePost(ctx, p.id, { ...inputOf(now), targets: [{ network: "youtube", accountId: account.id }] }, "agent", true);
  expect(target(p.id).options).toEqual({ tags: ["soup"] });
  updatePost(ctx, p.id, { ...inputOf(now), targets: [{ network: "youtube", accountId: account.id, options: null, title: "Other" }] }, "user", true);
  expect(target(p.id)).toMatchObject({ options: null, title: "Other" });
  expect(() => updatePost(ctx, p.id, input({ privacy: "secret" }), "user", true)).toThrow(/Who can see it/);
  expect(() => updatePost(ctx, p.id, input({ cover: 999 }), "user", true)).toThrow(/choose the cover again/);
});

test("a cover belongs to its post: it goes out in the right shape, stands in no list, and is tidied up when nobody took it", async () => {
  const { ctx, net, film, input, target } = await channel();
  const cover = await addCover(ctx, [jpeg(1280, 720), jpeg(1080, 1920)], true);
  expect(cover).toMatchObject({ width: 1280, versions: [{ width: 1080 }] });
  expect(allPictures(ctx, 50)).toEqual([]);
  expect(uploads(ctx, "image", 50)).toEqual([]);
  const p = createPost(ctx, input({ cover: cover.id }), "user", true);
  expect(target(p.id)).toMatchObject({ cover: { id: cover.id, width: 1280 }, problems: [] });
  expect(target(p.id).hints.some((h) => h.fix?.do === "cover")).toBe(false);
  approvePost(ctx, p.id);
  await new Publisher(ctx).tick();
  expect(target(p.id)).toMatchObject({ status: "sent", error: null });
  expect(net.posts.youtube[0]!.more.cover).toBe(jpeg(1280, 720).length);
  // The next cover tidies up: the used one stays, the old unused one goes.
  const loose = await addCover(ctx, [jpeg(1280, 720, 1)], false);
  ctx.clock.now += 2 * DAY;
  await addCover(ctx, [jpeg(1280, 720, 2)], false);
  // Its number may be given to a new file, so the content tells which one is there.
  expect(one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM media WHERE id = ? AND created_at < ?", loose.id, ctx.clock.now)!.n).toBe(0);
  expect(getMedia(ctx, cover.id).versions).toHaveLength(1);
  await expect(addCover(ctx, [PNG], false)).rejects.toThrow(/JPG/);
  expect(film.seconds).toBeCloseTo(2, 1);
});

test("the upright version belongs to the video, and an approved post keeps its own", async () => {
  const { ctx, film, input, target } = await channel();
  const upright = phoneFilm({ width: 1080, height: 1920 });
  const made = await addFilmShape(ctx, film.id, "story", upright);
  expect(made).toMatchObject({ id: film.id, width: 1920, versions: [{ width: 1080, height: 1920 }] });
  // Again: the new one takes the place of the old one.
  expect((await addFilmShape(ctx, film.id, "story", upright)).versions).toHaveLength(1);
  await expect(addFilmShape(ctx, film.id, "square", upright)).rejects.toThrow(/not 1:1/);
  await expect(addFilmShape(ctx, film.id, "story", phoneFilm({ width: 1080, height: 1920, count: 120 }))).rejects.toThrow(/not as long/);
  const p = createPost(ctx, input({ shape: "story" }), "user", true);
  approvePost(ctx, p.id);
  const other = await addFilmShape(ctx, film.id, "square", phoneFilm({ width: 1080, height: 1080 }));
  expect(other.id).not.toBe(film.id);
  expect(getMedia(ctx, film.id).versions).toHaveLength(1);
  expect(target(p.id).status).toBe("queued");
});

test("a PDF goes only to LinkedIn", async () => {
  const { ctx } = await channel();
  const paper = await addPaper(ctx, "Menu.pdf", PDF);
  expect(paper).toMatchObject({ mime: "application/pdf", name: "Menu.pdf" });
  expect(() => createPost(ctx, { ...base, mediaIds: [paper.id], targets: [{ network: "x" }] }, "user", true)).toThrow(/only go to LinkedIn/);
  await expect(addMedia(ctx, "Menu.pdf", PDF)).rejects.toThrow();
  await expect(addPaper(ctx, "Menu.pdf", PNG)).rejects.toThrow(/PDF/);
  expect(uploads(ctx, "image", 50)).toEqual([]);
});

test("posts that were approved before the app knew settings still go out", async () => {
  const w = world();
  const { ctx, net } = w;
  await w.connect("youtube", { privacy: "unlisted" });
  const film = await w.film();
  const p = createPost(ctx, { ...base, mediaIds: [film], targets: [{ network: "youtube", accountId: listAccounts(ctx)[0]!.id }] }, "user", true);
  approvePost(ctx, p.id);
  // As the older version kept it: without settings, and with a fingerprint that knows nothing about them.
  const { contentHash, postRow, targetRows } = await import("../src/server/posts.ts");
  run(ctx.db, "UPDATE post_targets SET settled = NULL");
  const t = targetRows(ctx, p.id)[0]!;
  run(ctx.db, "UPDATE posts SET approved_hash = ?", JSON.stringify({ [t.id]: contentHash(ctx, postRow(ctx, p.id), t) }));
  await new Publisher(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "sent" });
  expect(net.posts.youtube[0]!.more).toMatchObject({ privacyStatus: "unlisted" });
});

test("the step to this version keeps everything, and takes the old sentence about who sees a video away", () => {
  const file = path.join(testApp().env.dataDir, "old.db");
  const before = MIGRATIONS.findIndex((m) => m.includes("ADD COLUMN settled"));
  const old = new DatabaseSync(file);
  // Without this, a computer with a slow disk needs many seconds for all the steps.
  old.exec("PRAGMA synchronous = OFF");
  for (const m of MIGRATIONS.slice(0, before)) old.exec(m);
  old.exec(`PRAGMA user_version = ${before}`);
  const names = (old.prepare("PRAGMA table_info(accounts)").all() as { name: string; notnull: number; dflt_value: unknown; type: string }[]).filter((c) => c.notnull && c.dflt_value === null && !["network", "meta"].includes(c.name));
  const add = old.prepare(`INSERT INTO accounts (network, meta${names.map((c) => `, ${c.name}`).join("")}) VALUES (?, ?${names.map((c) => (c.type === "BLOB" ? ", x'00'" : ", '1'")).join("")})`);
  add.run("youtube", JSON.stringify({ limits: { approve: "Everyone sees it", text: 5 } }));
  add.run("slack", JSON.stringify({ limits: { approve: "stays" } }));
  old.close();
  const db = openDb(file);
  later(() => db.close());
  expect(db.prepare("SELECT network, meta, usual FROM accounts ORDER BY id").all()).toEqual([
    { network: "youtube", meta: '{"limits":{"text":5}}', usual: null }, { network: "slack", meta: '{"limits":{"approve":"stays"}}', usual: null },
  ]);
});

test("the screens reach the covers, shapes, PDFs and usual settings", async () => {
  const s = site();
  await s.login();
  const send = (name: string, bytes: Uint8Array, more: Record<string, string> = {}) => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(bytes)], name));
    for (const [k, v] of Object.entries(more)) form.append(k, v);
    return form;
  };
  const cover = await s.call("POST", "/api/covers", send("a.jpg", jpeg(1280, 720), { ai: "true" }));
  expect(cover).toMatchObject({ status: 200, json: { width: 1280, ai: true } });
  expect((await s.call("POST", "/api/covers", send("a.png", PNG))).status).toBe(400);
  const paper = await s.call("POST", "/api/papers", send("menu.pdf", PDF));
  expect(paper).toMatchObject({ status: 200, json: { mime: "application/pdf" } });
  // A PDF is never opened inside the app.
  expect((await s.call("GET", `/api/media/${paper.json.id}`)).headers.get("content-disposition")).toMatch(/^attachment/);
  const film = await s.call("POST", "/api/media", send("soup.mp4", phoneFilm()));
  expect(await s.call("POST", `/api/media/${film.json.id}/shape/story`, phoneFilm({ width: 1080, height: 1920 }))).toMatchObject({ status: 200, json: { versions: [{ width: 1080 }] } });
  expect((await s.call("POST", `/api/media/${film.json.id}/shape/round`, phoneFilm())).status).toBe(400);
  expect((await s.call("PUT", "/api/accounts/99/usual", { quiet: true })).status).toBe(404);
  expect((await s.call("GET", "/api/accounts/99/choices/boards")).status).toBe(404);
  s.forget();
  for (const [method, url] of [["POST", "/api/covers"], ["POST", "/api/papers"], ["POST", "/api/media/1/shape/story"], ["PUT", "/api/accounts/1/usual"], ["GET", "/api/accounts/1/choices/boards"]]) expect((await s.call(method!, url!, method === "GET" ? undefined : {})).status).toBe(401);
});

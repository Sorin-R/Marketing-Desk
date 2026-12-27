import { createHash } from "node:crypto";
import { expect, test, vi } from "vitest";
import { accountCredentials, connectAccount, connectorCtx, getAccount, listAccounts, recheckAccount } from "../src/server/accounts.ts";
import { connector } from "../src/server/connectors/index.ts";
import { explainMeta } from "../src/server/connectors/meta.ts";
import type { ConnectorCtx, MediaFile, Outgoing } from "../src/server/connectors/types.ts";
import { all } from "../src/server/db.ts";
import { addFitted, addMedia, getMedia } from "../src/server/media.ts";
import { Meta } from "../src/server/meta.ts";
import { approvePost, createPost, decideTarget, getPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { findProblems } from "../src/shared/limits.ts";
import { pictureFor } from "../src/shared/pictures.ts";
import { PNG, testApp } from "./helpers/app.ts";
import { type FakeMeta, fakeMeta, META, metaError, pageKey } from "./helpers/fake-meta.ts";

/** Just enough of a JPG for its type and size to be read. `seed` makes the bytes different. */
const jpeg = (width: number, height: number, seed = 0) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, seed, 0xff, 0xd9]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(100, 7)]);
const file = (bytes: Buffer, more: Partial<MediaFile> = {}): MediaFile => ({ name: "soup.jpg", mime: "image/jpeg", size: bytes.length, alt: "A bowl of soup", mark: createHash("sha256").update(bytes).digest("hex"), read: async () => bytes, ...more });
const video = () => file(MP4, { name: "soup.mp4", mime: "video/mp4" });

const IG = "17841400000000111";
const LOGIN: Record<string, Record<string, string>> = { facebook: { page: "111", token: pageKey("111") }, instagram: { account: IG, page: "111", token: pageKey("111") } };
function use(network: string, meta: FakeMeta = fakeMeta(), extra: Partial<ConnectorCtx> = {}) {
  const c = connector(testApp(), network)!;
  const waits: number[] = [];
  const ctx = connectorCtx(testApp({ fetch: meta.fetch }), c, LOGIN[network]!, { sleep: async (ms) => void waits.push(ms), ...extra });
  return { meta, waits, ctx, publish: (text: string, media: MediaFile[] = [], more: Partial<Outgoing> = {}) => c.publish(ctx, { title: "", text, media, ...more }), verify: () => c.verify(ctx) };
}

test("Facebook: text with a link, one picture, and several pictures", async () => {
  const { meta, publish, verify } = use("facebook");
  expect(await verify()).toEqual({ label: "Corner Kitchen" });
  const sent = await publish("New menu: https://example.com/menu. See you!");
  expect(sent).toEqual({ id: "111_1000", url: "https://www.facebook.com/111/posts/1000" });
  expect(meta.facebook[0]).toMatchObject({ message: "New menu: https://example.com/menu. See you!", link: "https://example.com/menu", photos: [] });
  await publish("Soup https://example.com", [file(jpeg(800, 800))]);
  expect(meta.facebook[1]).toMatchObject({ link: undefined, photos: [{ alt: "A bowl of soup", name: "soup.jpg" }] });
  await publish("", [file(jpeg(800, 800, 1)), file(jpeg(800, 1000, 2), { alt: "" })]);
  expect(meta.facebook[2]!.photos.map((p) => p.alt)).toEqual(["A bowl of soup", ""]);
  // Keys never appear in an address.
  expect(meta.log.join(" ")).not.toContain("EAA");
});

test("Facebook: a video goes up in parts, and only the last request makes it public", async () => {
  const { meta, publish } = use("facebook");
  let broken = true;
  let parts = 0;
  meta.onRequest = (_, path) => (path.endsWith("/videos") && ++parts === 3 && broken ? new TypeError("fetch failed") : undefined);
  await expect(publish("Watch", [video()])).rejects.toMatchObject({ kind: "retry" });
  broken = false;
  expect(meta.facebook).toHaveLength(0);
  const sent = await publish("Watch", [video()]);
  expect(meta.facebook).toMatchObject([{ message: "Watch", video: MP4.length }]);
  expect(sent.url).toBe(`https://www.facebook.com/111/videos/${sent.id}/`);
  await expect(publish("Both", [video(), file(jpeg(10, 10))])).rejects.toThrow(/only on its own/);
});

test("Facebook: a reel with everything around it", async () => {
  const { meta, publish } = use("facebook");
  const sent = await publish("Soup in 20 seconds", [video()], { options: { as: "reel", title: "Soup", place: true, partners: ["22222", "33333"], story: true }, cover: file(jpeg(1080, 1920), { name: "cover.jpg" }), story: video() });
  expect(sent).toMatchObject({ note: undefined, url: expect.stringContaining("facebook.com") });
  expect(meta.facebook).toHaveLength(1);
  expect(meta.facebook[0]).toMatchObject({ id: sent.id, message: "Soup in 20 seconds", title: "Soup", video: MP4.length, reel: { place: "111" }, cover: 24, guests: ["22222", "33333"] });
  expect(meta.stories).toEqual([{ on: "facebook", id: expect.any(String), kind: "video", bytes: MP4.length }]);
  // Keys never appear in an address.
  expect(meta.log.join(" ")).not.toContain("EAA");
});

test("Facebook: a story alone, a picture as post and story, and a cover for a normal video", async () => {
  const { meta, publish } = use("facebook");
  await publish("nobody sees this", [file(jpeg(1080, 1920))], { options: { as: "story" } });
  expect(meta.facebook).toEqual([]);
  expect(meta.stories).toMatchObject([{ kind: "photo" }]);
  const picture = file(jpeg(800, 800, 3));
  expect((await publish("Soup", [picture], { options: { as: "post", story: true }, story: picture })).note).toBeUndefined();
  expect(meta.facebook[0]!.photos).toHaveLength(1);
  expect(meta.stories).toHaveLength(2);
  await publish("Soup", [video()], { options: { as: "post", title: "How we cook" }, cover: file(jpeg(1920, 1080), { name: "cover.jpg" }) });
  expect(meta.facebook[1]).toMatchObject({ title: "How we cook", cover: 24 });
});

test("Facebook: what fails beside a post is told, and the post stays as it is", async () => {
  const { meta, waits, ctx, publish } = use("facebook");
  meta.address = false;
  meta.onRequest = (method, path) => (method === "POST" && path.endsWith("/thumbnails") ? metaError(100, "Invalid image") : path.endsWith("/video_stories") ? metaError(2, "Service temporarily unavailable") : undefined);
  const sent = await publish("Soup", [video()], { options: { as: "reel", place: true, story: true }, cover: file(jpeg(1080, 1920)), story: video() });
  expect(sent.note).toBe("Your cover is missing. Meta refused this. It said: Invalid image The place is missing, because your Facebook Page has no address. Add it there, and it works the next time. The story is missing. Meta has a problem on its side.");
  expect(meta.facebook).toHaveLength(1);
  expect(meta.facebook[0]!.reel!.place).toBeUndefined();
  // Only the story was worth another try.
  expect(waits).toEqual([5_000, 15_000, 30_000]);
  expect(ctx.state.beside).toEqual({});
  // Facebook says no to the reel itself: the owner reads what to do.
  meta.onRequest = (_, path) => (path.endsWith("/video_reels") ? metaError(1363128, "Video duration out of range") : undefined);
  await expect(publish("Soup", [video()], { options: { as: "reel" } })).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("between 3 and 90 seconds") });
});

test("Instagram: a reel with cover, partners, tags, sound, place and a story", async () => {
  const { meta, publish } = use("instagram");
  const options = { as: "post", feed: false, partners: ["@anna", "ben"], people: ["@supplier"], place: true, audio: "Kitchen noise", paid: true, story: true };
  const sent = await publish("Soup", [video()], { options, cover: file(jpeg(1080, 1920)), story: video() });
  expect(sent.note).toBeUndefined();
  expect(meta.instagram).toHaveLength(1);
  expect(meta.instagram[0]!.more).toMatchObject({
    media_type: "REELS", caption: "Soup", share_to_feed: false, collaborators: ["anna", "ben"], user_tags: [{ username: "supplier" }], location_id: "111", audio_name: "Kitchen noise", is_paid_partnership: true, cover_url: expect.stringContaining("scontent"),
  });
  expect(meta.stories).toMatchObject([{ on: "instagram", kind: "video", bytes: MP4.length, people: [{ username: "supplier" }] }]);
  await publish("Try", [video()], { options: { as: "post", feed: true, trial: "MANUAL" } });
  expect(meta.instagram[1]!.more).toMatchObject({ trial_params: { graduation_strategy: "MANUAL" } });
  expect(meta.instagram[1]!.more!.share_to_feed).toBeUndefined();
});

test("Instagram: tags in pictures have a place, a group is tagged once, and a story has no text", async () => {
  const { meta, publish } = use("instagram");
  await publish("Soup", [file(jpeg(1000, 1000)), file(jpeg(1000, 1000, 1))], { options: { as: "post", people: ["anna", "ben"], partners: ["carl"] } });
  expect(meta.instagram[0]!.more).toMatchObject({ collaborators: ["carl"], media_type: "CAROUSEL" });
  await publish("Tea", [file(jpeg(1000, 1000, 2))], { options: { as: "post", people: ["anna", "ben", "carl"] } });
  expect(meta.instagram[1]!.more!.user_tags).toEqual([{ username: "anna", x: 0.25, y: 0.9 }, { username: "ben", x: 0.5, y: 0.9 }, { username: "carl", x: 0.75, y: 0.9 }]);
  const sent = await publish("not shown", [file(jpeg(1080, 1920, 4), { ai: true })], { options: { as: "story", people: ["anna"] } });
  expect(meta.stories).toEqual([{ on: "instagram", id: sent.id, kind: "photo", from: expect.stringContaining("scontent"), bytes: undefined, people: [{ username: "anna" }] }]);
});

test("Instagram: a lost answer never makes a second story", async () => {
  const { meta, ctx, publish } = use("instagram");
  let published = 0;
  meta.onRequest = (_, path) => (path.endsWith("/media_publish") && ++published === 2 ? metaError(2, "Service temporarily unavailable") : undefined);
  const picture = file(jpeg(1080, 1920));
  expect((await publish("Soup", [file(jpeg(1000, 1000))], { options: { as: "post", story: true }, story: picture })).note).toBeUndefined();
  expect(meta.stories).toHaveLength(1);
  expect(ctx.state.beside).toEqual({ story: true });
});

test("a story: nobody can change it, and Facebook is not asked for its numbers", () => {
  const ways = (network: string, options?: Record<string, string>) => connector(testApp(), network)!.ways?.({ media: 1, sentAt: 0, options }, {}, 0);
  expect(ways("facebook", { as: "story" })).toMatchObject({ edit: { by: "no" }, remove: { by: "hand" } });
  expect(ways("facebook")).toEqual({});
  expect(ways("instagram", { as: "story" })).toMatchObject({ edit: { by: "no" } });
  expect(ways("instagram")).toMatchObject({ edit: { by: "hand" } });
});

test("Facebook: a post is never sent twice when the answer gets lost, and pictures are not uploaded again", async () => {
  const { meta, publish } = use("facebook");
  meta.onRequest = (_, path) => (path.endsWith("/feed") ? new TypeError("fetch failed") : undefined);
  await expect(publish("Hi", [file(jpeg(800, 800))])).rejects.toMatchObject({ kind: "unknown" });
  meta.onRequest = (_, path) => (path.endsWith("/feed") ? metaError(2, "Service temporarily unavailable", {}, 500) : undefined);
  await expect(publish("Hi", [file(jpeg(800, 800))])).rejects.toMatchObject({ kind: "unknown" });
  meta.onRequest = () => undefined;
  await publish("Hi", [file(jpeg(800, 800))]);
  expect(meta.log.filter((l) => l.endsWith("/photos"))).toHaveLength(1);
});

test("Instagram: a picture goes over the Page, with its description and the AI label", async () => {
  const { meta, publish, verify } = use("instagram");
  expect(await verify()).toEqual({ label: "@cornerkitchen" });
  const sent = await publish("Soup time #soup", [file(jpeg(1024, 1280), { ai: true })]);
  expect(sent.url).toBe(`https://www.instagram.com/p/${sent.id}/`);
  expect(meta.instagram).toMatchObject([{ caption: "Soup time #soup", ai: true, items: [{ kind: "IMAGE", alt: "A bowl of soup", from: expect.stringMatching(/^https:\/\/scontent.*\d\.jpg$/) }] }]);
  // Nothing shows up on the Page itself.
  expect(meta.facebook).toHaveLength(0);
  await publish("Own photo", [file(jpeg(1024, 1024, 1))]);
  expect(meta.instagram[1]!.ai).toBe(false);
  await expect(publish("No picture")).rejects.toThrow(/needs a picture/);
});

test("Instagram: a group of pictures and a video, and a video alone as a reel", async () => {
  const { meta, publish } = use("instagram");
  await publish("Three", [file(jpeg(1024, 1024), { ai: true }), video(), file(jpeg(1024, 1024, 2), { alt: "" })]);
  expect(meta.instagram[0]).toMatchObject({ caption: "Three", ai: true, items: [{ kind: "IMAGE", alt: "A bowl of soup" }, { kind: "VIDEO", bytes: MP4.length }, { kind: "IMAGE" }] });
  await publish("Reel", [video()]);
  expect(meta.instagram[1]).toMatchObject({ caption: "Reel", items: [{ kind: "REELS", bytes: MP4.length }] });
});

test("Instagram: waits while a video is converted, gives up in time, and goes on where it stopped", async () => {
  const { meta, waits, publish } = use("instagram");
  meta.slow = 4;
  await publish("Reel", [video()]);
  expect(waits).toEqual([2000, 4000, 8000, 16000]);
  meta.slow = 40;
  waits.length = 0;
  await expect(publish("Slow reel", [video()])).rejects.toMatchObject({ kind: "retry", message: expect.stringContaining("still preparing") });
  expect(waits.reduce((a, b) => a + b)).toBeLessThanOrEqual(300_000);
  meta.slow = 0;
  const uploads = () => meta.log.filter((l) => l.includes("rupload")).length;
  const before = uploads();
  await publish("Slow reel", [video()]);
  expect(uploads()).toBe(before);
  expect(meta.instagram.map((p) => p.caption)).toEqual(["Reel", "Slow reel"]);
});

test("Instagram: when the answer gets lost, the post is found instead of sent again", async () => {
  const { meta, publish } = use("instagram");
  let lost = false;
  meta.onRequest = (_, path) => {
    if (!path.endsWith("/media_publish") || lost) return undefined;
    lost = true;
    // Instagram published it, but the connection broke before it could say so.
    void meta.fetch(`https://graph.facebook.com${path}`, { method: "POST", headers: { authorization: `Bearer ${pageKey("111")}` }, body: JSON.stringify({ creation_id: "1001" }) });
    return new TypeError("fetch failed");
  };
  const sent = await publish("Soup", [file(jpeg(1024, 1024))]);
  expect(meta.instagram).toHaveLength(1);
  expect(sent).toEqual({ id: meta.instagram[0]!.id, url: `https://www.instagram.com/p/${meta.instagram[0]!.id}/` });
  // A later attempt with the same content sees that it is online already.
  expect((await publish("Soup", [file(jpeg(1024, 1024))])).id).toBe(sent.id);
  expect(meta.instagram).toHaveLength(1);
});

test("Instagram: after a failed conversion the next attempt starts afresh", async () => {
  const { meta, ctx, publish } = use("instagram");
  meta.onRequest = (method, path) => (method === "GET" && /\/10\d\d$/.test(path) && ctx.state.container ? Response.json({ status_code: "ERROR", status: "Error: Media upload has failed with error code 2207026" }) : undefined);
  await expect(publish("Reel", [video()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("H.264") });
  expect(ctx.state.container).toBeUndefined();
});

test("Meta's errors become plain words, and keys stay secret", () => {
  expect(explainMeta({ code: 190, message: "Malformed access token EAAsecret" })).toMatchObject({ kind: "fatal", message: expect.stringContaining("connect again") });
  expect(explainMeta({ code: 200, message: "Requires pages_manage_posts" })).toMatchObject({ kind: "fatal", message: expect.stringMatching(/permission.*pages_manage_posts/) });
  expect(explainMeta({ code: 9, error_subcode: 2207042 })).toMatchObject({ kind: "fatal", message: expect.stringContaining("24 hours") });
  expect(explainMeta({ code: 100, message: "Bad key EAAabcdefghijklmnopqrstuvwxyz123 and my-own-key" }, { secrets: ["my-own-key"] }).message).toBe("Meta refused this. It said: Bad key [hidden] and [hidden]");
  const headers = new Headers({ "x-business-use-case-usage": JSON.stringify({ 111: [{ type: "pages", call_count: 100, estimated_time_to_regain_access: 42 }] }) });
  expect(explainMeta({ code: 80001 }, { headers })).toMatchObject({ kind: "retry", retryAfter: 42 * 60_000 });
  expect(explainMeta({ code: 2 }, { commit: true }).kind).toBe("unknown");
  expect(explainMeta({ code: 2 }).kind).toBe("retry");
});

test("the limits of Facebook and Instagram are checked before anything is sent", () => {
  const app = testApp();
  const limits = (n: string) => connector(app, n)!.limits;
  const media = (name: string, mime: string, size: number, width: number | null = null, height: number | null = null) => ({ name, mime, size, width, height });
  const ig = (text: string, ...m: ReturnType<typeof media>[]) => findProblems("Instagram", limits("instagram"), { title: "", text, media: m });
  expect(ig("Hi", media("a.jpg", "image/jpeg", 1000, 1024, 1280), media("b.jpg", "image/jpeg", 1000, 1910, 1000), media("c.mp4", "video/mp4", 40_000_000))).toEqual([]);
  expect(ig("Hi", media("a.jpg", "image/jpeg", 1000, 900, 1200))).toEqual(["Instagram: a.jpg is too tall."]);
  expect(ig("Hi", media("a.jpg", "image/jpeg", 1000, 2100, 1000))).toEqual(["Instagram: a.jpg is too wide."]);
  expect(ig("Hi", media("a.png", "image/png", 1000, 100, 100))).toEqual(["Instagram: it does not accept a.png (png)."]);
  expect(ig("Hi")).toEqual(["Instagram: add a picture first."]);
  expect(ig(`Page example.com/#top ${"#soup ".repeat(31)}`, media("a.jpg", "image/jpeg", 1000))).toEqual(["Instagram: at most 30 hashtags. The text has 31."]);
  const fb = (...m: ReturnType<typeof media>[]) => findProblems("Facebook", limits("facebook"), { title: "", text: "Hi", media: m });
  expect(fb(media("a.mp4", "video/mp4", 40_000_000))).toEqual([]);
  expect(fb(media("a.mp4", "video/mp4", 1000), media("b.jpg", "image/jpeg", 1000))).toEqual(["Facebook: a video must be the only file in the post."]);
  expect(fb(media("a.jpg", "image/jpeg", 12_000_000))).toEqual(["Facebook: a.jpg is 12 MB. The limit is 10 MB."]);
});

test("finding Pages: keys stay on the server, roles and Instagram accounts are shown", async () => {
  const fake = fakeMeta();
  const ctx = testApp({ fetch: fake.fetch });
  const meta = new Meta(ctx);
  const found = await meta.find(META);
  expect(found).toMatchObject({ missing: [], pages: [
    { id: "111", name: "Corner Kitchen", canPost: true, instagram: { id: IG, name: "@cornerkitchen" }, connected: [] },
    { id: "222", canPost: false, instagram: null },
  ] });
  expect(JSON.stringify(found)).not.toContain("EAA");

  const done = await meta.connect(found.ticket, [{ page: "111", facebook: true, instagram: true }]);
  expect(done.problems).toEqual([]);
  expect(listAccounts(ctx).map((a) => [a.network, a.label])).toEqual([["facebook", "Corner Kitchen"], ["instagram", "@cornerkitchen"]]);
  // Only the key of the Page is kept, and only encrypted.
  expect(accountCredentials(ctx, done.accounts[0]!.id)).toEqual({ page: "111", token: pageKey("111") });
  const stored = JSON.stringify([all(ctx.db, "SELECT * FROM accounts"), all(ctx.db, "SELECT * FROM audit")]);
  for (const secret of [META.appSecret, META.token, "EAA"]) expect(stored).not.toContain(secret);
  await expect(meta.connect(found.ticket, [{ page: "111", facebook: true, instagram: false }])).rejects.toThrow(/again/);
});

test("connecting the same Page again renews its key and keeps the account", async () => {
  const fake = fakeMeta();
  const ctx = testApp({ fetch: fake.fetch });
  const meta = new Meta(ctx);
  const connect = async () => (await meta.connect((await meta.find(META)).ticket, [{ page: "111", facebook: true, instagram: true }])).accounts;
  const [first] = await connect();
  fake.onRequest = () => metaError(190, "Session has been invalidated", { error_subcode: 460 }, 401);
  expect(await recheckAccount(ctx, first!.id)).toMatchObject({ status: "error", lastError: expect.stringContaining("connect again") });
  fake.onRequest = () => undefined;
  expect((await meta.find(META)).pages[0]!.connected).toEqual(["facebook", "instagram"]);
  expect((await connect())[0]!.id).toBe(first!.id);
  expect(listAccounts(ctx)).toHaveLength(2);
  expect(getAccount(ctx, first!.id)!.status).toBe("ok");
});

test("wrong keys and missing permissions get an exact hint", async () => {
  const fake = fakeMeta();
  const ctx = testApp({ fetch: fake.fetch });
  const meta = new Meta(ctx);
  await expect(meta.find({ ...META, appId: "my app" })).rejects.toThrow(/only digits/);
  await expect(meta.find({ ...META, appId: "99999999" })).rejects.toThrow(/App ID/);
  await expect(meta.find({ ...META, appSecret: "wrong" })).rejects.toThrow(/App secret/);
  const old = await meta.find({ ...META, token: "EAAsomeOldKeyThatRanOut12345" }).catch((e: Error) => e.message);
  expect(old).toMatch(/only an hour or two/);
  expect(old).not.toContain("EAA");
  fake.scopes = ["pages_show_list", "pages_read_engagement"];
  expect(await meta.find(META)).toMatchObject({ missing: ["pages_manage_posts", "business_management", "instagram_basic", "instagram_content_publish", "read_insights", "pages_read_user_content", "instagram_manage_insights", "instagram_manage_contents", "pages_manage_engagement", "instagram_manage_comments"], pages: [{ id: "111", instagram: null }, { id: "222" }] });
  fake.scopes = [];
  await expect(meta.find(META)).rejects.toThrow(/pages_show_list/);
  fake.scopes = ["pages_show_list"];
  fake.pages = [];
  await expect(meta.find(META)).rejects.toThrow(/no Page/);
  // The list is not kept for ever.
  const late = fakeMeta();
  const app = testApp({ fetch: late.fetch });
  const slow = new Meta(app);
  const { ticket } = await slow.find(META);
  app.clock.now += 31 * 60_000;
  await expect(slow.connect(ticket, [{ page: "111", facebook: true, instagram: false }])).rejects.toThrow(/30 minutes/);
});

test("a planned post with one picture goes to both networks, each in its own shape", async () => {
  const fake = fakeMeta();
  const ctx = testApp({ fetch: fake.fetch });
  const fb = await connectAccount(ctx, "facebook", LOGIN.facebook!);
  const ig = await connectAccount(ctx, "instagram", LOGIN.instagram!);
  const targets = [{ network: "facebook", accountId: fb.id }, { network: "instagram", accountId: ig.id }];
  // A phone photo is a little too tall for Instagram.
  const photo = await addMedia(ctx, "phone.jpg", jpeg(1536, 2048), { alt: "Our kitchen" });
  const input = { title: "", campaign: "", text: "Hello", mediaIds: [photo.id], targets, scheduledLocal: null };
  const post = createPost(ctx, input, "user", true);
  expect(post.targets.flatMap((t) => t.problems)).toEqual([expect.stringMatching(/Instagram.*too tall/)]);
  expect(() => approvePost(ctx, post.id)).toThrow(/too tall/);

  const fitted = await addFitted(ctx, photo.id, jpeg(1440, 1800));
  expect(fitted).toMatchObject({ id: photo.id, versions: [{ width: 1440, height: 1800, alt: "Our kitchen", ai: false }] });
  expect(getPost(ctx, post.id).targets.flatMap((t) => t.problems)).toEqual([]);
  approvePost(ctx, post.id);
  await new Publisher(ctx).tick();
  expect(getPost(ctx, post.id)).toMatchObject({ status: "finished", targets: [{ status: "sent", remoteUrl: expect.stringContaining("facebook.com") }, { status: "sent", remoteUrl: expect.stringContaining("instagram.com/p/") }] });
  expect(fake.instagram[0]!.items).toHaveLength(1);
});

test("a key that stopped working is shown on the channel, and the post can go out after connecting again", async () => {
  const fake = fakeMeta();
  const ctx = testApp({ fetch: fake.fetch });
  const fb = await connectAccount(ctx, "facebook", LOGIN.facebook!);
  const p = createPost(ctx, { title: "", campaign: "", text: "Hi", mediaIds: [], targets: [{ network: "facebook", accountId: fb.id }], scheduledLocal: null }, "user", true);
  approvePost(ctx, p.id);
  fake.onRequest = () => metaError(190, "Session has been invalidated", { error_subcode: 460 }, 401);
  await new Publisher(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "failed", error: expect.stringContaining("connect again") });
  expect(getAccount(ctx, fb.id)).toMatchObject({ status: "error", lastError: expect.stringContaining("connect again") });
  fake.onRequest = () => undefined;
  await connectAccount(ctx, "facebook", LOGIN.facebook!);
  expect(getAccount(ctx, fb.id)!.status).toBe("ok");
  decideTarget(ctx, getPost(ctx, p.id).targets[0]!.id, "send");
  await new Publisher(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.status).toBe("sent");
});

test("a cut keeps the AI mark, leaves settled posts alone, and accepts only JPG", async () => {
  const ctx = testApp();
  const made = await addMedia(ctx, "ai.png", PNG, { made: { idea: "x", words: "", look: "auto", cost: 0.05, model: "m" } });
  await expect(addFitted(ctx, made.id, PNG)).rejects.toThrow(/JPG/);
  const cut = await addFitted(ctx, made.id, jpeg(1000, 1000));
  expect(cut.versions[0]).toMatchObject({ ai: true, mime: "image/jpeg" });
  expect(JSON.parse(getMedia(ctx, cut.versions[0]!.id).made!)).toMatchObject({ cost: 0 });
  // Instagram gets the JPG although the PNG has the same shape. A network that takes both keeps the original.
  expect(pictureFor("instagram", cut).id).toBe(cut.versions[0]!.id);
  expect(pictureFor("telegram", cut).id).toBe(made.id);

  const account = await connectAccount(Object.assign(ctx, { fetch: fakeMeta().fetch }), "facebook", LOGIN.facebook!);
  const p = createPost(ctx, { title: "", campaign: "", text: "Hi", mediaIds: [made.id], targets: [{ network: "facebook", accountId: account.id }], scheduledLocal: "2026-12-24T09:00" }, "user", true);
  approvePost(ctx, p.id);
  const other = await addFitted(ctx, made.id, jpeg(1200, 1000));
  expect(other.id).not.toBe(made.id);
  expect(other.versions).toHaveLength(2);
  expect(getMedia(ctx, made.id).versions).toHaveLength(1);
});

test("a slow video does not hold up other channels, and closing the app is safe", async () => {
  const fake = fakeMeta();
  const ctx = testApp({ fetch: fake.fetch });
  const fb = await connectAccount(ctx, "facebook", LOGIN.facebook!);
  const ig = await connectAccount(ctx, "instagram", LOGIN.instagram!);
  const clip = await addMedia(ctx, "clip.mp4", MP4);
  const plan = (network: string, accountId: number, text: string, mediaIds: number[]) => {
    const p = createPost(ctx, { title: "", campaign: "", text, mediaIds, targets: [{ network, accountId }], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    return () => getPost(ctx, p.id).targets[0]!;
  };
  fake.slow = 1000;
  const publisher = new Publisher(ctx);
  const reel = plan("instagram", ig.id, "Reel", [clip.id]);
  void publisher.tick();
  await vi.waitFor(() => expect(fake.log.some((l) => l.includes("status_code"))).toBe(true));
  const text = plan("facebook", fb.id, "Quick text", []);
  void publisher.tick();
  await vi.waitFor(() => expect(text().status).toBe("sent"));
  expect(reel().status).toBe("sending");
  // Closing while Instagram still prepares: nothing is public yet, so the post simply waits.
  await publisher.stop();
  expect(reel()).toMatchObject({ status: "queued", error: expect.stringContaining("closed") });
  fake.slow = 0;
  ctx.clock.now += 60_000;
  await new Publisher(ctx).tick();
  expect(reel().status).toBe("sent");
  expect(fake.instagram).toHaveLength(1);
});

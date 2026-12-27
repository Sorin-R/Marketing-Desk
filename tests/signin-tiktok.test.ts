import { expect, test } from "vitest";
import { Online } from "../src/server/online.ts";
import { decideTarget, getPost } from "../src/server/posts.ts";
import { Results } from "../src/server/results.ts";
import { findProblems } from "../src/shared/limits.ts";
import { clip, file, HOUR, world } from "./helpers/signin.ts";

const DIRECT = { how: "direct", privacy: "SELF_ONLY", comments: true, duet: false, stitch: false, advert: "own", agreed: true };

test("into the inbox: the owner finishes it, and the numbers come once everyone can see it", async () => {
  const { ctx, net, connect, send, film } = world();
  expect((await connect("tiktok")).limits.approve).toMatch(/TikTok inbox.*copy/);
  const p = await send("tiktok", "Soup in 20 minutes #soup", { mediaIds: [await film()] });
  const target = p.targets[0]!.id;
  expect(p).toMatchObject({ status: "approved", targets: [{ status: "assist", assisted: false, error: expect.stringMatching(/in your TikTok inbox.*paste the text/) }] });
  expect(net.posts.tiktok[0]).toMatchObject({ text: "", more: { level: undefined } });

  decideTarget(ctx, target, "posted");
  expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "sent", error: null });
  ctx.clock.now += HOUR;
  await new Results(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.result).toMatchObject({ numbers: {}, note: "TikTok tells numbers only for videos that everyone can see." });
  // The owner posts it in the TikTok app. Its number is too long for JavaScript, so it must not be rounded.
  const video = net.posts.tiktok[0]!;
  Object.assign(video.more, { level: "PUBLIC_TO_EVERYONE" });
  video.numbers = { view_count: 5_000, like_count: 300, comment_count: 12, share_count: 7 };
  ctx.clock.now += 3 * HOUR;
  await new Results(ctx).tick();
  const t = getPost(ctx, p.id).targets[0]!;
  expect(t).toMatchObject({ remoteUrl: `https://www.tiktok.com/@cornerkitchen/video/${video.id}`, result: { numbers: { views: 5_000, likes: 300, comments: 12, shares: 7 } } });
  // From now on it is asked for by its real number.
  const before = net.log.length;
  ctx.clock.now += 3 * HOUR;
  await new Results(ctx).tick();
  expect(net.log.slice(before).filter((l) => l.includes("status/fetch"))).toEqual([]);
  expect(t.online).toMatchObject({ edit: { by: "hand" }, remove: { by: "hand" } });
  await new Online(ctx).remove(p.id, [target], true);
  expect(getPost(ctx, p.id).targets[0]!.status).toBe("removed");
});

test("straight to the profile: TikTok hears every decision of the owner", async () => {
  const { net, publish, account } = await world().direct("tiktok", DIRECT);
  expect(account()).toMatchObject({ label: "Corner Kitchen · straight to the profile", limits: { approve: expect.stringMatching(/you agree to TikTok's Music Usage Confirmation/) }, usual: { how: "direct", privacy: "SELF_ONLY", comments: true, duet: false, stitch: false, advert: "own" } });
  await publish("Soup", [clip(6_000, { ai: true })]);
  expect(net.posts.tiktok[0]).toMatchObject({ text: "Soup", more: { privacy_level: "SELF_ONLY", disable_comment: false, disable_duet: true, disable_stitch: true, brand_content_toggle: false, brand_organic_toggle: true, is_aigc: true } });

  // The owner turned comments off in the TikTok app in the meantime.
  net.creator.comments = false;
  const other = await world().direct("tiktok", DIRECT);
  other.net.creator.comments = false;
  await other.publish("Soup", [clip()]);
  expect(other.net.posts.tiktok[0]!.more.disable_comment).toBe(true);
  other.net.creator.private = false;
  delete other.state.publish;
  await expect(other.publish("Soup", [clip()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/has not checked your app.*choose the inbox/) });
  other.net.creator.levels = ["PUBLIC_TO_EVERYONE"];
  await expect(other.publish("Soup", [clip()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/does not offer this choice/) });
});

test("a post can say something else than the channel, and choose the cover", async () => {
  const { c, cx, ctx, net, publish, send, film } = await world().direct("tiktok", DIRECT);
  expect(await c.choices!(cx(), "levels")).toContainEqual({ value: "SELF_ONLY", label: "Only you" });
  await publish("Soup", [clip()], "", {}, { options: { comments: false, stitch: true, advert: "none", coverAt: 2.5 } });
  expect(net.posts.tiktok[0]!.more).toMatchObject({ privacy_level: "SELF_ONLY", disable_comment: true, disable_stitch: false, brand_organic_toggle: false, video_cover_timestamp_ms: 2_500 });
  // The same through the whole app: what the post does not say comes from the channel.
  const p = await send("tiktok", "Bread", { mediaIds: [await film()], options: { duet: true, coverAt: 1 } });
  expect(getPost(ctx, p.id).targets[0]).toMatchObject({ status: "sent", settled: { how: "direct", duet: true, comments: true, coverAt: 1 } });
  expect(net.posts.tiktok[1]!.more).toMatchObject({ disable_duet: false, disable_comment: false, video_cover_timestamp_ms: 1_000 });
});

test("a public video gets its real address at once", async () => {
  const { net, publish, c, cx } = await (async () => {
    const w = world();
    w.net.audited = true;
    return w.direct("tiktok", { ...DIRECT, privacy: "PUBLIC_TO_EVERYONE", advert: "partner" });
  })();
  const { id } = await publish("Soup", [clip()]);
  expect(id).toBe(net.posts.tiktok[0]!.id);
  expect(await c.numbers!(cx(), [id!])).toMatchObject([{ numbers: {} }]);
  expect(await c.account!(cx())).toEqual({ now: { followers: 900, following: 10, likes: 4_000, posts: 31 } });
});

test("a broken line, a lost answer, a closed app: never two videos", async () => {
  const { net, state, waits, publish } = await world().direct("tiktok");
  net.cut = 2_000;
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "retry" });
  expect(await publish("", [clip()])).toMatchObject({ waits: expect.stringContaining("inbox") });
  expect(net.posts.tiktok).toHaveLength(1);

  delete state.publish;
  net.onRequest = (m) => (m === "PUT" ? "drop" : undefined);
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "retry" });
  net.onRequest = () => undefined;
  expect((await publish("", [clip()])).waits).toBeTruthy();
  expect(net.posts.tiktok).toHaveLength(2);

  // TikTok works on it for hours. The app does not wait for ever, and does not send it again.
  delete state.publish;
  net.slow = 1_000;
  waits.length = 0;
  expect((await publish("", [clip()])).waits).toMatch(/still working on the video.*Open the TikTok app/);
  expect(waits.reduce((a, b) => a + b)).toBeLessThan(400_000);
  await publish("", [clip()]);
  expect(net.posts.tiktok).toHaveLength(3);
});

test("the rights: what the user switched off is not offered", async () => {
  const w = world();
  const fields = async (scopes: string[]) => (await w.visit("tiktok", { scopes })).view;
  expect((await fields(["user.info.basic", "video.upload"])).fields!.map((f) => [f.key, f.options?.map((o) => o.value)])).toEqual([["how", ["inbox"]]]);
  expect((await fields(["user.info.basic", "video.publish"])).fields![0]!.options!.map((o) => o.value)).toEqual(["direct"]);
  expect(await fields(["user.info.basic"])).toMatchObject({ stage: "failed", error: expect.stringMatching(/did not give the right to post.*video\.upload/) });
  await expect(w.connect("tiktok", { ...DIRECT, privacy: undefined })).rejects.toThrow("Answer this first: Who can see new videos?");
  await expect(w.connect("tiktok", { ...DIRECT, agreed: false })).rejects.toThrow(/Please confirm/);
  await expect(w.connect("tiktok", { ...DIRECT, advert: "partner" })).rejects.toThrow(/paid partnership that only you can see/);
  // What belongs to the other way is not kept.
  const few = await w.direct("tiktok", { ...DIRECT, how: "inbox" }, { scopes: ["user.info.basic", "video.upload"] });
  expect(few.cx().creds).not.toHaveProperty("privacy");
  expect(await few.c.account!(few.cx())).toMatchObject({ now: {}, note: expect.stringMatching(/did not give the right/) });
});

test("refusals and limits", async () => {
  const { net, c, publish } = await world().direct("tiktok");
  const no = (code: string, status = 403, message = "") => { net.onRequest = (_, path) => (path.endsWith("/video/init/") ? Response.json({ error: { code, message, log_id: "1" } }, { status }) : undefined); };
  no("spam_risk_too_many_pending_share");
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/^Five videos already wait/) });
  no("rate_limit_exceeded", 429);
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "retry" });
  no("access_token_invalid", 401);
  await expect(publish("", [clip()])).rejects.toMatchObject({ login: true });
  // A no can also come with the status 200.
  no("something_new", 200, "Nobody knows");
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "fatal", message: "TikTok refused this. TikTok said: Nobody knows." });
  net.onRequest = () => undefined;
  net.broken = "frame_rate_check_failed";
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/between 23 and 60/) });
  net.broken = "internal";
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "retry" });
  await expect(publish("", [file()])).rejects.toMatchObject({ kind: "fatal", message: "TikTok takes exactly one video for each post." });
  const problems = (text: string, media: { name: string; mime: string; size: number }[]) => findProblems("TikTok", c.limits, { title: "", text, media });
  expect(problems("a".repeat(2_200), [{ name: "a.mp4", mime: "video/mp4", size: 1 }])).toEqual([]);
  expect(problems("a", [])).toEqual(["TikTok: add a video first."]);
  expect(problems("a", [{ name: "a.png", mime: "image/png", size: 1 }])).toHaveLength(1);
});

test("a video that changed after a lost answer is not taken for the old one", async () => {
  const { net, publish } = await world().direct("tiktok");
  net.onRequest = (m) => (m === "PUT" ? "drop" : undefined);
  await expect(publish("", [clip()])).rejects.toMatchObject({ kind: "retry" });
  net.onRequest = () => undefined;
  await expect(publish("", [clip(7_000)])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/already has this video the way it was before your last change/) });
  expect((await publish("", [clip(7_000)])).waits).toBeTruthy();
  expect(net.posts.tiktok.map((p) => p.files)).toEqual([[{ size: 6_000 }], [{ size: 7_000 }]]);
});

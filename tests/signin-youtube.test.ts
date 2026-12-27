import { expect, test } from "vitest";
import { Online } from "../src/server/online.ts";
import { createPost, getPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { Results } from "../src/server/results.ts";
import { findProblems } from "../src/shared/limits.ts";
import { clip, file, HOUR, world } from "./helpers/signin.ts";

test("a video arrives with everything the owner decided", async () => {
  const { net, publish, account } = await world().direct("youtube", { privacy: "unlisted", kids: "yes", category: "26" });
  // Asked when the channel was connected, and now the usual choice for its posts.
  expect(account()).toMatchObject({ usual: { privacy: "unlisted", kids: "yes", category: "26" }, cannot: {} });
  expect(account().limits.approve).toBeUndefined();
  const sent = await publish("How to cook soup", [clip(6_000, { ai: true })], "Soup in 20 minutes");
  expect(net.posts.youtube[0]).toMatchObject({ title: "Soup in 20 minutes", text: "How to cook soup", files: [{ size: 6_000 }], more: { privacyStatus: "unlisted", selfDeclaredMadeForKids: true, containsSyntheticMedia: true, categoryId: "26" } });
  expect(sent).toEqual({ id: net.posts.youtube[0]!.id, url: `https://www.youtube.com/watch?v=${net.posts.youtube[0]!.id}` });
  await expect(publish("a", [file()], "a")).rejects.toMatchObject({ kind: "fatal" });
});

const SRT = "1\n00:00:00,000 --> 00:00:02,000\nChop the onions.\n";
test("tags, language, cover, subtitles, playlist and a planned time", async () => {
  const { ctx, net, c, cx, waits, state, publish } = await world().direct("youtube");
  net.slow = 2;
  const options = { privacy: "planned", publishAt: "2026-12-27T18:30", category: "27", tags: ["soup", "winter food"], language: "en", captions: SRT, playlist: "PLsoups", kids: "no", paid: true, notify: false, embed: false, license: "creativeCommon" };
  const cover = file({ name: "cover.jpg", mime: "image/jpeg" }, Buffer.alloc(900, 1));
  const sent = await publish("How to cook soup", [clip()], "Soup", { moment: () => ctx.clock.now + HOUR }, { options, cover });
  expect(sent.note).toBeUndefined();
  expect(net.posts.youtube[0]!.more).toMatchObject({
    privacyStatus: "private", publishAt: new Date(ctx.clock.now + HOUR).toISOString(), categoryId: "27", tags: ["soup", "winter food"], language: "en", paid: true, quiet: true, embeddable: false, license: "creativeCommon",
    cover: 900, captions: { language: "en", words: SRT.trim() },
  });
  expect(net.playlists[0]!.videos).toEqual([sent.id]);
  // YouTube was still working on the video, so the app waited before it sent the cover.
  expect(waits.length).toBeGreaterThan(0);
  expect(await c.choices!(cx(), "playlists")).toEqual([{ value: "PLsoups", label: "Soups" }]);
  // When the post goes out late and the time is over, nobody has to wait for it.
  delete state.video;
  await publish("Late", [clip()], "Late", { moment: () => ctx.clock.now - HOUR }, { options });
  expect(net.posts.youtube[1]!.more).toMatchObject({ privacyStatus: "public" });
  expect(net.posts.youtube[1]!.more.publishAt).toBeUndefined();
});

test("what does not work beside the video is told, and never makes a second video", async () => {
  const { net, state, publish } = await world().direct("youtube");
  net.covers = false;
  const more = { options: { privacy: "public", playlist: "gone", captions: SRT }, cover: file({ mime: "image/jpeg" }) };
  const sent = await publish("Soup", [clip()], "Soup", {}, more);
  expect(sent.note).toMatch(/^Your cover is missing\. YouTube takes covers of your own only when the phone number of the channel is confirmed.*The video is not in the playlist\. /);
  // The app was closed in the middle of it. The next try finds the video and does only what is missing.
  delete (state.beside as Record<string, true>).captions;
  net.covers = true;
  net.playlists.push({ id: "gone", title: "Back", videos: [] });
  expect(await publish("Soup", [clip()], "Soup", {}, more)).toMatchObject({ id: sent.id, note: undefined });
  expect(net.posts.youtube).toHaveLength(1);
});

test("an old sign-in is not enough for subtitles, and the app says so before the post goes out", async () => {
  const { ctx, connect, film } = world();
  const a = await connect("youtube", {}, { scopes: ["https://www.googleapis.com/auth/youtube"] });
  const post = (options: Record<string, string>) => createPost(ctx, { title: "Soup", campaign: "", text: "Soup", mediaIds: [id], targets: [{ network: "youtube", accountId: a.id, options }], scheduledLocal: null }, "user", true).targets[0]!;
  const id = await film();
  expect(post({ captions: SRT, language: "en" }).problems).toEqual([expect.stringMatching(/^YouTube \(video and Shorts\): for subtitles, YouTube wants one more yes from you/)]);
  expect(post({}).problems).toEqual([]);
});

test("a broken line: the upload goes on where it stopped, and there is only one video", async () => {
  const { ctx, net, connect, send, film } = world();
  await connect("youtube");
  net.cut = 2_500;
  const p = await send("youtube", "Soup", { title: "Soup", mediaIds: [await film()] });
  expect(p.targets[0]).toMatchObject({ status: "queued", error: expect.stringMatching(/Trying again automatically/) });
  ctx.clock.now += HOUR;
  await new Publisher(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.status).toBe("sent");
  expect(net.posts.youtube).toHaveLength(1);
  expect(net.log.filter((l) => l.startsWith("POST www.googleapis.com/upload"))).toHaveLength(1);
}, 40_000);

test("a lost answer finds the finished video again, and a forgotten upload starts anew", async () => {
  const { net, state, publish } = await world().direct("youtube");
  net.onRequest = (m, path) => (m === "PUT" && path.startsWith("/upload/") ? "drop" : undefined);
  await expect(publish("Soup", [clip()], "Soup")).rejects.toMatchObject({ kind: "retry" });
  net.onRequest = () => undefined;
  expect((await publish("Soup", [clip()], "Soup")).id).toBe(net.posts.youtube[0]!.id);
  expect(net.posts.youtube).toHaveLength(1);
  // The app closed while it was looking at the finished video.
  delete state.video;
  net.slow = 1;
  await expect(publish("Stew", [clip()], "Stew", { sleep: () => Promise.reject(new Error("closed")) })).rejects.toThrow("closed");
  await publish("Stew", [clip()], "Stew");
  expect(net.posts.youtube).toHaveLength(2);

  delete state.video;
  state.session = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=old";
  await publish("Tea", [clip()], "Tea");
  expect(net.posts.youtube.map((v) => v.title)).toEqual(["Soup", "Stew", "Tea"]);
});

test("change keeps what the app does not know, then numbers, and delete", async () => {
  const { net, c, cx, publish } = await world().direct("youtube");
  const { id } = await publish("Soup", [clip()], "Soup");
  const post = { id: id!, title: "Soup", text: "Soup", media: 1, sentAt: 0 };
  expect(await c.edit!(cx(), post, { title: "Stew", text: "Stew now" })).toBe("done");
  expect(await c.numbers!(cx(), [id!, "gone"])).toEqual([{ numbers: {} }, { numbers: {}, gone: true }]);
  expect(await c.account!(cx())).toEqual({ now: { followers: 321, posts: 12, videoViews: 50_000 } });
  expect(await c.remove!(cx(), post)).toBe("done");
  expect(await c.remove!(cx(), post)).toBe("gone");
  expect(await c.edit!(cx(), post, { title: "a", text: "b" })).toBe("gone");
  expect(net.posts.youtube).toEqual([]);
});

test("in the app: change, numbers and delete", async () => {
  const { ctx, net, connect, send, film } = world();
  await connect("youtube");
  const p = await send("youtube", "Soup", { title: "Soup", mediaIds: [await film()] });
  const target = p.targets[0]!.id;
  await new Online(ctx).edit(p.id, [{ target, title: "Stew", text: "Stew now" }], false);
  expect(net.posts.youtube[0]).toMatchObject({ title: "Stew", text: "Stew now", more: { tags: ["kept"], categoryId: "22" } });
  net.posts.youtube[0]!.numbers = { viewCount: 1500, likeCount: 80, commentCount: 4, favoriteCount: 0 };
  ctx.clock.now += HOUR;
  await new Results(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.result!.numbers).toEqual({ views: 1500, likes: 80, comments: 4 });
  expect((await new Online(ctx).remove(p.id, [target], false)).targets[0]!.status).toBe("removed");
}, 40_000);

test("refusals say what to do", async () => {
  const w = world();
  const { net, c, publish } = await w.direct("youtube");
  const no = (status: number, reason: string, message = "") => { net.onRequest = (m, path) => (m === "POST" && path.startsWith("/upload/") ? Response.json({ error: { code: status, message, errors: [{ reason }] } }, { status }) : undefined); };
  const say = () => publish("a", [clip()], "a").then(() => ({}), (e: unknown) => e);
  no(403, "quotaExceeded");
  // Noon in London is 4 in the morning in California.
  expect(await say()).toMatchObject({ kind: "retry", retryAfter: 20 * HOUR + 300_000 });
  no(403, "accessNotConfigured", "YouTube Data API v3 has not been used in project 1 before or it is disabled.");
  expect(await say()).toMatchObject({ kind: "fatal", message: expect.stringMatching(/not switched on in your Google project/) });
  no(400, "uploadLimitExceeded");
  expect(await say()).toMatchObject({ kind: "fatal", message: expect.stringMatching(/tomorrow/) });
  no(401, "authError");
  expect(await say()).toMatchObject({ kind: "fatal", login: true });
  net.onRequest = () => undefined;
  net.broken = "duplicate";
  expect(await say()).toMatchObject({ kind: "fatal", message: "YouTube did not take the video, because the same video is on the channel already." });
  net.broken = undefined;
  // After a no, the next try is a new video.
  await publish("a", [clip()], "a");
  expect(net.posts.youtube).toHaveLength(2);
  net.channel = null;
  await expect(w.visit("youtube")).resolves.toMatchObject({ view: { stage: "failed", error: expect.stringMatching(/no YouTube channel yet/) } });

  const problems = (title: string, text: string, media = [{ name: "a.mp4", mime: "video/mp4", size: 1 }]) => findProblems("YouTube", c.limits, { title, text, media });
  expect(problems("a", "b")).toEqual([]);
  expect(problems("", "b")).toEqual(["YouTube: a title is needed."]);
  expect(problems("a <b>", "b")).toEqual(["YouTube: it does not take the sign < or >. Use other words."]);
  expect(problems("a", "b", [])).toEqual(["YouTube: add a video first."]);
});

test("a title that changed after a broken upload is the one people see", async () => {
  const { net, state, publish } = await world().direct("youtube");
  net.cut = 2_500;
  await expect(publish("Soup", [clip()], "Soup")).rejects.toMatchObject({ kind: "retry" });
  await publish("Stew now", [clip()], "Stew");
  expect(net.posts.youtube).toMatchObject([{ title: "Stew", text: "Stew now" }]);

  // The answer got lost, but the whole video had arrived. Only the owner can decide about that one.
  for (const k of Object.keys(state)) delete state[k];
  net.onRequest = (m, path) => (m === "PUT" && path.startsWith("/upload/") ? "drop" : undefined);
  await expect(publish("Tea", [clip()], "Tea")).rejects.toMatchObject({ kind: "retry" });
  net.onRequest = () => undefined;
  await expect(publish("Tea", [clip(7_000)], "Green tea")).rejects.toMatchObject({ kind: "fatal", message: `YouTube already has this video the way it was before your last change: https://www.youtube.com/watch?v=${net.posts.youtube[1]!.id}. Press Try again to send the new one too, and delete the old one on YouTube.` });
  await publish("Tea", [clip(7_000)], "Green tea");
  expect(net.posts.youtube.map((v) => v.title)).toEqual(["Stew", "Tea", "Green tea"]);
});

import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { findPosts } from "../src/server/find.ts";
import { addMedia, removeMedia } from "../src/server/media.ts";
import { approvePost, createPost, getPost, inputOf, type PostInput, putPicture, updatePost, withdrawPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { run } from "../src/server/db.ts";
import { type Call, fakeFetch, PNG, testApp } from "./helpers/app.ts";
import { phoneFilm } from "./helpers/films.ts";

/** Two Discord channels, a picture and two videos. */
async function setup() {
  let n = 0;
  const net = fakeFetch((c) => (c.method === "GET" ? { name: "Shop", guild_id: "g" } : { id: `m${++n}`, channel_id: "c" }));
  const ctx = testApp({ fetch: net.fetch });
  const one = await connectAccount(ctx, "discord", { webhook: "https://discord.com/api/webhooks/1/one" });
  const two = await connectAccount(ctx, "discord", { webhook: "https://discord.com/api/webhooks/2/two" });
  const picture = await addMedia(ctx, "photo.png", PNG, { alt: "Bread" });
  const first = await addMedia(ctx, "facebook.mp4", phoneFilm()), second = await addMedia(ctx, "youtube.mp4", phoneFilm());
  const input = (own: number[] | null | undefined, more: Partial<PostInput> = {}): PostInput => ({
    title: "", campaign: "", text: "Hello", mediaIds: [first.id], scheduledLocal: null,
    targets: [{ network: "discord", accountId: one.id }, { network: "discord", accountId: two.id, ...(own !== undefined && { mediaIds: own }) }], ...more,
  });
  const names = (c: Call) => (c.body instanceof FormData ? [...c.body.values()].flatMap((v) => (v instanceof File ? [v.name] : [])) : []);
  const posted = () => net.calls.filter((c) => c.method === "POST").map((c) => [/webhooks\/(\d)/.exec(c.url.pathname)![1], names(c)]);
  const own = (id: number) => getPost(ctx, id).targets.map((t) => t.media?.map((m) => m.id) ?? null);
  return { ctx, one, two, picture, first, second, input, posted, own, publisher: new Publisher(ctx) };
}

test("one post sends one video to one channel, and another to the other", async () => {
  const { ctx, second, input, posted, publisher, own } = await setup();
  const p = createPost(ctx, input([second.id]), "user", true);
  expect(own(p.id)).toEqual([null, [second.id]]);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(posted().sort()).toEqual([["1", ["facebook.mp4"]], ["2", ["youtube.mp4"]]]);
  expect(getPost(ctx, p.id).status).toBe("finished");
});

test("a channel can go out without any file, and come back to the files of the post", async () => {
  const { ctx, input, posted, publisher, own } = await setup();
  const p = createPost(ctx, input([]), "user", true);
  expect(own(p.id)).toEqual([null, []]);
  updatePost(ctx, p.id, input(null), "user", true);
  expect(own(p.id)).toEqual([null, null]);
  updatePost(ctx, p.id, input([]), "user", true);
  approvePost(ctx, p.id);
  await publisher.tick();
  expect(posted().sort()).toEqual([["1", ["facebook.mp4"]], ["2", []]]);
});

test("who does not know about own files leaves them as they are", async () => {
  const { ctx, second, picture, input, own } = await setup();
  const p = createPost(ctx, input([second.id]), "user", true);
  updatePost(ctx, p.id, input(undefined, { text: "New words" }), "agent", true);
  expect(own(p.id)).toEqual([null, [second.id]]);
  updatePost(ctx, p.id, { ...inputOf(getPost(ctx, p.id)), mediaIds: [picture.id] }, "agent", true);
  expect(own(p.id)).toEqual([null, [second.id]]);
  // A changed picture takes the place of the old one where that stands, and nowhere else.
  const next = putPicture(ctx, getPost(ctx, p.id), picture.id, "agent", second.id);
  expect([next.media.map((m) => m.id), own(p.id)]).toEqual([[picture.id], [null, [picture.id]]]);
});

test("the files are checked for each channel by itself", async () => {
  const { ctx, second, picture, input, one } = await setup();
  const post = (more: Partial<PostInput>) => createPost(ctx, input(null, more), "user", true);
  expect(() => post({ targets: [{ network: "discord", accountId: one.id, mediaIds: [999] }] })).toThrow("no longer exists");
  const linkedin = { network: "discord", accountId: one.id, mediaIds: Array.from({ length: 11 }, () => second.id) };
  const p = post({ mediaIds: [picture.id], targets: [linkedin, { network: "reddit" }] });
  expect(p.targets[0]!.problems.join(" ")).toContain("at most 10 files");
  expect(p.targets[1]!.problems).toEqual([]);
});

test("a changed own file is never sent with the old approval", async () => {
  const { ctx, second, picture, input, posted, publisher } = await setup();
  const p = createPost(ctx, input([second.id]), "user", true);
  approvePost(ctx, p.id);
  run(ctx.db, "UPDATE post_targets SET media = ? WHERE id = ?", JSON.stringify([picture.id]), getPost(ctx, p.id).targets[1]!.id);
  await publisher.tick();
  expect(posted().map(([hook]) => hook)).toEqual(["1"]);
  expect(getPost(ctx, p.id).targets[1]).toMatchObject({ status: "failed", error: expect.stringContaining("changed after it was approved") });
});

test("a file that only one channel has cannot be deleted, and the search finds its kind", async () => {
  const { ctx, second, picture, two, input, own } = await setup();
  const p = createPost(ctx, input([second.id], { mediaIds: [picture.id] }), "user", true);
  await expect(removeMedia(ctx, second.id)).rejects.toThrow("used in a post");
  const ids = (kind: "video" | "picture" | "text", channel?: string) => findPosts(ctx, { kind, ...(channel && { channel }) }).posts.map((x) => x.id);
  expect([ids("video"), ids("picture"), ids("text")]).toEqual([[p.id], [p.id], []]);
  expect([ids("video", `discord/${two.id}`), ids("picture", `discord/${two.id}`)]).toEqual([[p.id], []]);
  approvePost(ctx, p.id);
  withdrawPost(ctx, p.id);
  expect(own(p.id)).toEqual([null, [second.id]]);
  updatePost(ctx, p.id, input(null, { mediaIds: [picture.id] }), "user", true);
  await removeMedia(ctx, second.id);
});

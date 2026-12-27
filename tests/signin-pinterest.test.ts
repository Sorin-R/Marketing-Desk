import { expect, test } from "vitest";
import { listAccounts } from "../src/server/accounts.ts";
import { addMedia } from "../src/server/media.ts";
import { Online } from "../src/server/online.ts";
import { Results } from "../src/server/results.ts";
import { getPost } from "../src/server/posts.ts";
import { findProblems } from "../src/shared/limits.ts";
import { PNG } from "./helpers/app.ts";
import { clip, file, HOUR, world } from "./helpers/signin.ts";

test("a pin has its board, link, description and the word about AI", async () => {
  const { net, publish, waits } = await world().direct("pinterest");
  const text = "Pumpkin soup, ready in 20 minutes. Recipe: https://shop.example/soup?x=1. #soup";
  const sent = await publish(text, [file({ ai: true })], "Pumpkin soup");
  expect(net.posts.pinterest[0]).toMatchObject({ title: "Pumpkin soup", text, files: [{ size: 7, alt: "A bowl of soup" }], more: { board: "111", link: "https://shop.example/soup?x=1", ai: ["AI_MODIFIED"] } });
  expect(sent).toEqual({ id: net.posts.pinterest[0]!.id, url: `https://www.pinterest.com/pin/${net.posts.pinterest[0]!.id}/` });
  await publish("Three", [file(), file(), file()]);
  expect(net.posts.pinterest[1]).toMatchObject({ files: [{}, {}, {}], more: { link: undefined, ai: undefined } });

  net.slow = 2;
  await publish("Film", [clip()]);
  expect(net.posts.pinterest[2]!.files).toEqual([{ size: 6_000 }]);
  expect(waits).toHaveLength(3);
  net.broken = "yes";
  await expect(publish("Film", [clip()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/could not read soup\.mp4/) });
  await expect(publish("Both", [clip(), file()])).rejects.toMatchObject({ kind: "fatal" });
  await expect(publish("None")).rejects.toMatchObject({ kind: "fatal" });
});

test("each pin can have its own board, link and cover", async () => {
  const { c, cx, net, publish, account } = await world().direct("pinterest");
  expect(account().usual).toMatchObject({ board: "111", boardName: "Soups" });
  expect(await c.choices!(cx(), "boards")).toEqual([{ value: "111", label: "Soups" }, { value: "222", label: "Plans (secret)" }]);
  await publish("Soup, see https://shop.example/a", [clip()], "", {}, { options: { board: "222", link: "https://shop.example/b" }, cover: file({ mime: "image/jpeg" }, Buffer.from("cover")) });
  expect(net.posts.pinterest[0]!.more).toMatchObject({ board: "222", link: "https://shop.example/b", cover: 5 });
  net.mayEditPins = true;
  // A change of the words does not take the link away.
  expect(await c.edit!(cx(), { id: net.posts.pinterest[0]!.id, title: "", text: "", media: 1, sentAt: 0, options: { link: "https://shop.example/b" } }, { title: "", text: "New words" })).toBe("done");
  expect(net.posts.pinterest[0]).toMatchObject({ text: "New words", more: { link: "https://shop.example/b" } });
});

test("the board: an old one, a new one, or a deleted one", async () => {
  const { ctx, net, connect, visit } = world();
  const { view } = await visit("pinterest");
  // The boards come in several pages.
  expect(view.fields![0]!.options!.map((o) => o.label)).toEqual(["Soups", "Plans (secret: only you see it)", "Make a new board"]);
  await expect(connect("pinterest", { board: "new" })).rejects.toThrow("Fill in: Name of the new board.");
  expect((await connect("pinterest", { board: "new", newBoard: "Autumn soups" })).label).toBe("@cornerkitchen · Autumn soups");
  expect(net.boards.at(-1)).toMatchObject({ name: "Autumn soups" });
  expect((await connect("pinterest", { board: "222" })).note).toMatch(/secret/);
  expect(listAccounts(ctx)).toHaveLength(1);
  net.boards = [];
  const { view: empty } = await visit("pinterest");
  expect(empty.fields![0]).toMatchObject({ value: "new" });
});

test("change, delete, and numbers", async () => {
  const { ctx, net, connect, send } = world();
  await connect("pinterest");
  const media = await addMedia(ctx, "soup.png", PNG, { alt: "Soup" });
  const p = await send("pinterest", "Soup", { title: "Soup", mediaIds: [media.id] });
  const [t] = p.targets;
  expect(t).toMatchObject({ status: "sent", online: { edit: { by: "app" }, remove: { by: "app" } } });
  const online = new Online(ctx);
  const change = () => online.edit(p.id, [{ target: t!.id, title: "Stew", text: "Stew https://shop.example/stew" }], false);
  expect((await change()).targets[0]!.error).toMatch(/does not allow this for your app.*not allowed to use this endpoint/);
  net.mayEditPins = true;
  expect((await change()).targets[0]).toMatchObject({ error: null, editedAt: ctx.clock.now });
  expect(net.posts.pinterest[0]).toMatchObject({ title: "Stew", more: { link: "https://shop.example/stew" } });

  ctx.clock.now += HOUR;
  await new Results(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.result).toMatchObject({ numbers: {}, note: expect.stringMatching(/no numbers.*yet/) });
  net.posts.pinterest[0]!.numbers = { impression: 900, pin_click: 40, clickthrough: 12, reaction: 9, comment: 2, save: 31 };
  ctx.clock.now += 3 * HOUR;
  await new Results(ctx).tick();
  expect(getPost(ctx, p.id).targets[0]!.result!.numbers).toEqual({ views: 900, clicks: 40, likes: 9, comments: 2, saves: 31, "click:to your link": 12 });
  expect((await online.remove(p.id, [t!.id], false)).targets[0]!.status).toBe("removed");
  expect(net.posts.pinterest).toEqual([]);
});

test("refusals and limits", async () => {
  const { net, c, publish } = await world().direct("pinterest");
  const no = (status: number, message = "", headers = {}) => { net.onRequest = (m, path) => (m === "POST" && path === "/v5/pins" ? Response.json({ code: 1, message }, { status, headers }) : undefined); };
  no(401);
  await expect(publish("a", [file()])).rejects.toMatchObject({ kind: "fatal", login: true });
  no(403, "Apps with Trial access may not create Pins in production");
  await expect(publish("a", [file()])).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/trial.*Standard access/) });
  no(429, "", { "x-ratelimit-reset": "3600" });
  await expect(publish("a", [file()])).rejects.toMatchObject({ kind: "retry", retryAfter: HOUR });
  no(500);
  await expect(publish("a", [file()])).rejects.toMatchObject({ kind: "unknown" });
  const problems = (title: string, text: string, media: { name: string; mime: string; size: number }[]) => findProblems("Pinterest", c.limits, { title, text, media });
  const photo = { name: "a.jpg", mime: "image/jpeg", size: 9_000_000 };
  expect(problems("", "a".repeat(800), [photo])).toEqual([]);
  expect(problems("a".repeat(101), "a", [photo])).toEqual(["Pinterest: the title is 1 characters too long (limit 100)."]);
  expect(problems("", "a", [])).toEqual(["Pinterest: add a picture first."]);
  expect(problems("", "a", Array.from({ length: 6 }, () => photo))).toEqual(["Pinterest: at most 5 files."]);
});

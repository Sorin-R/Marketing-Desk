import { expect, test } from "vitest";
import { TOOLS } from "../src/server/agent.ts";
import type { Ctx } from "../src/server/context.ts";
import { run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addMedia, describeMedia } from "../src/server/media.ts";
import { createPost, getPost, inputOf } from "../src/server/posts.ts";
import { fillIn, writePost } from "../src/server/write.ts";
import { judge } from "../src/shared/judge.ts";
import { applyWords, filledIn, hasOf, lookAt, settleOptions, takeOver, unfilled, wordsInOptions } from "../src/shared/options.ts";
import type { TargetInput } from "../src/shared/types.ts";
import { later, PNG, testApp } from "./helpers/app.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";
import { MP4 } from "./helpers/signin.ts";

const channel = (ctx: Ctx, network: string) => run(ctx.db, "INSERT INTO accounts (network, label, credentials, meta, created_at) VALUES (?, 'Shop', ?, '{}', 1)", network, ctx.vault.encryptJson({})).id;
/** An AI that gives these answers, one after the other. */
async function writer(...answers: object[]) {
  const server = await serve(likeOpenAi(async (_, res) => streamAnswer(res, { text: JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]) })));
  later(server.close);
  const ctx = testApp();
  const llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "fake-1", effort: "auto" });
  const asked = () => { const m = JSON.parse(server.requests.at(-1)!.body); return JSON.stringify(m.messages ?? m.input ?? m); };
  return { ctx, llm, asked, server };
}
const set = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));

test("the AI writes the title and the tags that a channel wants, and nothing that is the owner's to decide", async () => {
  const { ctx, llm, asked } = await writer({ title: "Soup is back", text: "Main", versions: [
    { network: "youtube", text: "On video", title: "Pumpkin soup in 20 minutes", settings: set({ tags: "soup, #pumpkin, soup", language: "en", privacy: "private", paid: "true", playlist: "x", nonsense: "y" }) },
    { network: "wordpress", text: "By hand", title: "Mine", settings: set({ excerpt: "Short" }) },
    { network: "facebook", text: "On Facebook", title: "Soup is back", settings: [] },
  ] });
  const targets: TargetInput[] = [{ network: "youtube", accountId: channel(ctx, "youtube") }, { network: "wordpress", accountId: null }, { network: "facebook", accountId: channel(ctx, "facebook") }];
  const r = await writePost(ctx, llm, { brief: "Soup", targets, hasMedia: true, film: true });
  expect(r.versions[0]).toEqual({ network: "youtube", text: "On video", title: "Pumpkin soup in 20 minutes", options: { tags: ["soup", "pumpkin"], language: "en" } });
  // Whoever publishes by hand chooses there. A title that is the same needs no copy.
  expect(r.versions[1]).toEqual({ network: "wordpress", text: "By hand", title: null, options: null });
  expect(r.versions[2]).toEqual({ network: "facebook", text: "On Facebook", title: null, options: null });
  expect(asked()).toMatch(/- youtube \([^)]*\)+: at most [^\\]*title: at most 100 characters; settings: tags = [^\\]*language = /);
  expect(asked()).not.toMatch(/- wordpress [^\\]*settings:/);
  expect(asked()).not.toMatch(/privacy|paid = /);
});

test("small models that leave out the new fields still get their texts through", async () => {
  const { ctx, llm, server } = await writer({ title: "T", text: "Main", versions: [{ network: "youtube", text: "Short", title: null }] });
  const r = await writePost(ctx, llm, { brief: "Soup", targets: [{ network: "youtube", accountId: channel(ctx, "youtube") }], hasMedia: true, film: true });
  expect(r.versions).toEqual([{ network: "youtube", text: "Short", title: null, options: null }]);
  expect(server.requests).toHaveLength(1);
});

test("a change shows the AI what every channel has now, and keeps what the AI does not write", async () => {
  const { ctx, llm, asked } = await writer({ title: "T", text: "New", versions: [{ network: "youtube", text: "Newer", title: "", settings: set({ tags: "new" }) }] });
  const id = channel(ctx, "youtube");
  const targets: TargetInput[] = [
    { network: "youtube", accountId: id, text: "Old video text", title: "Old video title", options: { tags: ["old"], cover: 5, privacy: "unlisted" } },
    { network: "reddit", accountId: null, text: "Old words", title: "Its own title" },
  ];
  const r = await writePost(ctx, llm, { brief: "Make it new", targets, current: { title: "Old", text: "Old main" }, hasMedia: true, film: true });
  for (const part of ["Old main", "Old video text", "Title: Old video title", "Setting tags: old", "Old words"]) expect(asked()).toContain(part);
  expect(asked()).not.toContain("unlisted");
  expect(takeOver(targets, r.versions)).toEqual([
    { network: "youtube", accountId: id, text: "Newer", title: null, options: { tags: ["new"], cover: 5, privacy: "unlisted" } },
    // No version came back, so the new main text goes there.
    { network: "reddit", accountId: null, text: null, title: "Its own title" },
  ]);
});

test("one press fills in what is missing, and changes no text", async () => {
  const { ctx, llm, asked, server } = await writer({ versions: [{ network: "youtube", title: "A title", settings: set({ tags: "soup, bread", language: "en" }) }, { network: "threads", title: "No", settings: set({ topic: "Soup" }) }] });
  const youtube = channel(ctx, "youtube");
  const facebook = channel(ctx, "facebook");
  const film = await addMedia(ctx, "soup.mp4", MP4);
  describeMedia(ctx, film.id, "A pot of soup on a table");
  const post = { title: "", text: "Soup is back", mediaIds: [film.id] };
  const r = await fillIn(ctx, llm, { ...post, targets: [{ network: "youtube", accountId: youtube, text: "Watch how we cook" }, { network: "reddit", accountId: null }] });
  expect(r.versions).toEqual([{ network: "youtube", title: "A title", options: { tags: ["soup", "bread"], language: "en" } }]);
  for (const part of ["Soup is back", "Watch how we cook", "A pot of soup"]) expect(asked()).toContain(part);
  expect(asked()).not.toContain("- reddit (");
  const calls = server.requests.length;
  await expect(fillIn(ctx, llm, { title: "", text: " ", mediaIds: [], targets: [{ network: "youtube", accountId: youtube }] })).rejects.toThrow(/Write the text of the post first/);
  await expect(fillIn(ctx, llm, { title: "T", text: "Soup", mediaIds: [], targets: [{ network: "facebook", accountId: facebook }] })).rejects.toThrow(/nothing to fill in/);
  expect(server.requests).toHaveLength(calls);
});

test("what somebody typed is never replaced by filling in", () => {
  expect(filledIn({ language: "de" }, { tags: ["mine"], cover: 3 }, { tags: ["ai"], language: "en", title: "New" })).toEqual({ tags: ["mine"], cover: 3, title: "New" });
  expect(filledIn({}, { tags: [] }, { tags: ["ai"] })).toEqual({ tags: ["ai"] });
  expect(filledIn({}, null, null)).toBeNull();
  const film = { ...hasOf([]), kind: "video" as const, count: 1, seconds: 20, width: 1080, height: 1920 };
  expect(unfilled("youtube", settleOptions("youtube", { language: "en" }, null, film), film)).toEqual(["tags"]);
  expect(unfilled("facebook", settleOptions("facebook", null, { title: "Soup" }, film), film)).toEqual([]);
});

test("the tip for the AI comes only when there is a text to read", () => {
  const film = { ...hasOf([]), kind: "video" as const, count: 1, seconds: 20, width: 1920, height: 1080 };
  const hints = (text: string) => lookAt("YouTube", "youtube", settleOptions("youtube", null, null, film), film, { title: "T", text }, { now: 0, timezone: "UTC" }).hints.map((h) => h.fix?.do);
  expect(hints("Soup")).toContain("ai");
  expect(hints(" ")).not.toContain("ai");
});

test("the screen and the server judge a post in the same way", () => {
  const account = { network: "instagram", limits: { text: 2200, media: 10, needsMedia: true, mediaTypes: ["image/jpeg", "video/mp4"], mediaSize: 1e9 }, cannot: { place: "Your Page has no address." } };
  const picture = { name: "soup.jpg", mime: "image/jpeg", size: 5, width: 1080, height: 1080, seconds: null };
  const clock = { now: 0, timezone: "UTC" };
  const look = (o: Record<string, string | boolean>, files = [picture]) => judge("Instagram", account, settleOptions("instagram", null, o, hasOf(files)), files, { title: "", text: "Soup" }, clock);
  expect(look({}).problems).toEqual([]);
  expect(look({}, []).problems.join()).toMatch(/picture/);
  // The browser can make a copy that Instagram takes.
  const png = look({}, [{ ...picture, name: "soup.png", mime: "image/png" }]);
  expect(png.problems).toEqual(["Instagram: it does not accept soup.png (png)."]);
  expect(png.hints).toContainEqual({ say: "it does not accept soup.png (png).", fix: { do: "fit", label: "Make it fit" } });
  expect(look({ place: true }).problems).toEqual(["Instagram: Your Page has no address."]);
  expect(look({ story: true }).hints).toContainEqual(expect.objectContaining({ fix: expect.objectContaining({ do: "shape", shape: "story" }) }));
});

test("in the chat, settings are named, used and checked", async () => {
  const ctx = testApp();
  const youtube = channel(ctx, "youtube");
  const x = channel(ctx, "x");
  const use = (name: string, input: object) => { const t = TOOLS.find((x) => x.name === name)!; return t.run(t.schema.parse(input) as never, ctx, new AbortController().signal, 0) as Promise<{ content: any }>; };
  const { content } = await use("list_channel_settings", { networks: ["youtube", "facebook"] });
  expect(content.networks.map((n: any) => n.network)).toEqual(["youtube"]);
  expect(Object.keys(content.networks[0].settings)).toEqual(expect.arrayContaining(["privacy", "tags", "language"]));
  expect(Object.keys(content.networks[0].settings)).not.toContain("cover");

  const base = { campaign: "", text: "Which soup?", scheduled_local: null };
  const made = await use("create_post", { ...base, title: "Soup", channels: [
    { network: "youtube", account_id: youtube, text: null, title: "On video", settings: set({ tags: "soup, bread", privacy: "secret", cover: "7" }) },
    { network: "x", account_id: x, text: null, settings: set({ poll: "Tomato, Pumpkin" }) },
  ] });
  expect(made.content.settings_not_used).toHaveLength(2);
  expect(made.content.settings_not_used.join()).toMatch(/privacy.*cover: youtube has no such setting/);
  const id = made.content.saved.id as number;
  expect(getPost(ctx, id).targets.map((t) => [t.network, t.title, t.options])).toEqual([["youtube", "On video", { tags: ["soup", "bread"] }], ["x", null, { poll: ["Tomato", "Pumpkin"] }]]);

  // What the owner chose on the screen stays when the assistant changes the text.
  const input = inputOf(getPost(ctx, id));
  const cover = await addMedia(ctx, "cover.png", PNG);
  const own = createPost(ctx, { ...input, targets: input.targets.map((t) => (t.network === "youtube" ? { ...t, options: { ...t.options, at: 2.5 } } : t)) }, "user", true);
  expect(cover.id).toBeGreaterThan(0);
  await use("update_post", { id: own.id, ...base, title: "Soup", text: "New", channels: [{ network: "youtube", account_id: youtube, text: null, settings: set({ tags: "" }) }, { network: "x", account_id: x, text: null }] });
  expect(getPost(ctx, own.id).targets.map((t) => [t.title, t.options])).toEqual([["On video", null], [null, { poll: ["Tomato", "Pumpkin"] }]]);
});

test("an empty value takes a setting back, and words in settings are read like the text", () => {
  expect(applyWords("youtube", { tags: ["a"], cover: 4 }, set({ tags: "" }))).toEqual({ options: { cover: 4 }, wrong: [] });
  expect(applyWords("youtube", null, [])).toEqual({ options: null, wrong: [] });
  const text = hasOf([]);
  expect(wordsInOptions("google-business", { as: "OFFER", title: "Half price on 24 December", coupon: "SOUP" }, text)).toMatch(/Half price on 24 December[\s\S]*SOUP/);
  expect(wordsInOptions("youtube", { tags: ["soup"], privacy: "public" }, text)).toBe("Tags: soup");
});

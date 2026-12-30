import { expect, test } from "vitest";
import { connectAccount, removeAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { all, one, run } from "../src/server/db.ts";
import type { News } from "../src/server/feeds.ts";
import { Llm } from "../src/server/llm/service.ts";
import { OwnNews } from "../src/server/own-news.ts";
import { parsePage } from "../src/server/page.ts";
import { getPost, listPosts } from "../src/server/posts.ts";
import { NotRead } from "../src/server/sources.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { fakeFetch, later, testApp } from "./helpers/app.ts";
import { likeOpenAi, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { world } from "./helpers/signin.ts";
import { site } from "./helpers/site.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const article = (n: number, at: number, text = "Short."): News => ({ id: `a${n}`, title: `Article ${n}`, text, url: `https://shop.example/blog/${n}`, at });

async function pretendAi(ctx: ReturnType<typeof testApp>) {
  const asked: string[] = [], state = { down: 0, link: true };
  const server = await serve(likeOpenAi(async (req, res) => {
    const text = String(req.json?.messages?.at(-1)?.content ?? "");
    asked.push(text);
    if (state.down) return reply(res, state.down, { error: { message: "no" } });
    const url = /https:\/\/shop\.example\/blog\/\d+/.exec(text)?.[0] ?? "", words = `Read this.${state.link ? ` ${url}` : ""}`;
    return streamAnswer(res, { text: JSON.stringify({ title: "New", text: words, versions: [{ network: "discord", text: words }] }) });
  }));
  later(server.close);
  const llm = new Llm(ctx);
  const add = () => llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  return { llm, asked, state, add };
}
async function setup() {
  const ctx = testApp({ fetch: fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch });
  const ai = await pretendAi(ctx);
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Lunch Corner", summary: "A soup shop." });
  const account = (await connectAccount(ctx, "discord", { webhook: HOOK })).id;
  const news = new OwnNews(ctx, ai.llm);
  later(() => news.stop());
  const web = { list: [article(1, ctx.now() - DAY)] as News[], problem: null as Error | null, read: 0 };
  news.visitor.open = (async (url: string) => ({ url, status: 200, text: "<title>Shop</title><a href='/blog'>Blog</a><link rel='alternate' type='application/rss+xml' href='/feed.xml'>", type: "text/html" })) as never;
  news.visitor.feed = async (url) => { web.read++; if (web.problem) throw web.problem; return url.endsWith("/feed.xml") ? web.list : null; };
  news.visitor.page = async (url) => parsePage(`<h1>Whole</h1><p>${"The whole article says that the bread rests for a day. ".repeat(3)}</p>`, url);
  const hour = async () => { ctx.clock.now += HOUR + 1; await news.tick(); await news.idle(); };
  return { ctx, news, web, account, hour, ...ai };
}

test("only articles that come after the website was added become drafts, which wait for a yes", async () => {
  const { ctx, news, web, hour, asked, add } = await setup();
  add();
  await news.addSite("shop.example");
  await news.idle();
  expect(news.view()).toMatchObject({ sources: [{ name: "shop.example", address: "https://shop.example/feed.xml", auto: true, problem: null }], items: [{ title: "Article 1", state: "old" }] });
  await hour();
  expect([asked.length, listPosts(ctx).length]).toEqual([0, 0]);
  web.list = [article(2, ctx.now()), ...web.list];
  await hour();
  const [post] = listPosts(ctx);
  expect(post).toMatchObject({ status: "review", targets: [{ network: "discord", status: "idle" }] });
  expect(post!.text).toContain("https://shop.example/blog/2");
  // The list holds only one line, so the article itself was read.
  expect(asked[0]).toContain("the bread rests for a day");
  expect(news.view().items[0]).toMatchObject({ title: "Article 2", state: "ready", postId: post!.id });
  expect(news.view().cost).toBeGreaterThan(0);
  await hour();
  expect(listPosts(ctx)).toHaveLength(1);
});

test("many new articles at once do not become expensive, and old ones never start by themselves", async () => {
  const { ctx, news, web, hour, add, state } = await setup();
  add();
  state.link = false;
  await news.addSite("https://shop.example");
  web.list = [...[2, 3, 4, 5, 6].map((n) => article(n, ctx.now() + n)), article(7, ctx.now() - 90 * DAY), ...web.list];
  await hour();
  expect(listPosts(ctx)).toHaveLength(3);
  // The AI left out the link. The app puts it in.
  for (const p of listPosts(ctx)) expect([p.text, p.targets[0]!.text]).toEqual([expect.stringMatching(/blog\/[456]$/), expect.stringMatching(/blog\/[456]$/)]);
  // The owner may still ask for one, or put one away.
  const old = news.view().items.find((i) => i.title === "Article 7")!;
  expect(old.state).toBe("old");
  news.ask(old.id);
  await news.idle();
  expect(listPosts(ctx)).toHaveLength(4);
  news.hide(old.id);
  expect(news.view().items.some((i) => i.id === old.id)).toBe(false);
});

test("without an AI articles wait, a switched-off list only shows them, and problems are said in plain words", async () => {
  const { ctx, news, web, hour, add, state } = await setup();
  await news.addSite("shop.example");
  const [source] = news.view().sources;
  await expect(news.addSite("shop.example")).rejects.toThrow("on the list already");
  web.list = [article(2, ctx.now()), ...web.list];
  await hour();
  expect(news.view()).toMatchObject({ hasAi: false, items: [{ state: "wait" }, { state: "old" }] });
  expect(() => news.ask(news.view().items[1]!.id)).toThrow("Add an AI model first");
  add();
  state.down = 400;
  await hour();
  expect(news.view().items[0]).toMatchObject({ state: "failed" });
  expect(listPosts(ctx)).toHaveLength(0);
  state.down = 0;
  news.change(source!.id, { auto: false, channels: ["discord/99"] });
  web.list = [article(3, ctx.now()), ...web.list];
  await hour();
  expect(news.view()).toMatchObject({ sources: [{ auto: false, channels: [] }], items: [{ state: "failed" }, { title: "Article 3", state: "old" }, {}] });
  web.problem = new NotRead("This website does not answer.");
  await hour();
  expect(news.view().sources[0]!.problem).toBe("This website does not answer.");
  const read = web.read;
  await hour();
  expect(web.read).toBe(read);
  news.remove(source!.id);
  expect(all(ctx.db, "SELECT * FROM own_news")).toEqual([]);
});

test("a new video becomes a draft without any AI, and what came from YouTube does not stay", async () => {
  const { ctx, net, connect } = world();
  const youtube = await connect("youtube");
  const discord = net.fetch;
  net.fetch = (async (input: string | URL, init?: RequestInit) => (new URL(String(input)).host === "discord.com" ? Response.json({ name: "Shop", guild_id: "g" }) : discord(input, init))) as typeof net.fetch;
  await connectAccount(ctx, "discord", { webhook: HOOK });
  const videos = [{ id: "v1", title: "Old film", text: "", at: ctx.now() - DAY, privacy: "public" }];
  net.onRequest = (_method, path) => {
    if (path.includes("/channels")) return Response.json({ items: [{ id: "UC1", snippet: { title: "Soup films" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] });
    if (path.includes("/playlistItems")) return Response.json({ items: videos.map((v) => ({ contentDetails: { videoId: v.id } })) });
    if (path.includes("/videos")) return Response.json({ items: videos.map((v) => ({ id: v.id, snippet: { title: v.title, description: v.text, publishedAt: new Date(v.at).toISOString() }, status: { privacyStatus: v.privacy } })) });
    return undefined;
  };
  const llm = new Llm(ctx), news = new OwnNews(ctx, llm);
  later(() => news.stop());
  const hour = async () => { ctx.clock.now += HOUR + 1; await news.tick(); await news.idle(); };
  expect(news.view().youtube).toEqual([{ id: youtube.id, label: youtube.label }]);
  await news.addYouTube(youtube.id);
  expect(news.view()).toMatchObject({ youtube: [], sources: [{ kind: "youtube", problem: null }], items: [{ title: "Old film", state: "old" }] });
  videos.unshift({ id: "v2", title: "How we bake", text: "Twelve hours in two minutes.\n\nMore: https://shop.example", at: ctx.now(), privacy: "public" }, { id: "v3", title: "Secret", text: "", at: ctx.now(), privacy: "private" });
  await hour();
  expect(listPosts(ctx)).toMatchObject([{ status: "review", title: "How we bake", text: "How we bake\n\nTwelve hours in two minutes.\n\nhttps://www.youtube.com/watch?v=v2", targets: [{ network: "discord" }] }]);
  // A video that is gone, and one that could not be read again for a month, leave no words behind.
  videos.splice(videos.findIndex((v) => v.id === "v1"), 1);
  await hour();
  expect(one(ctx.db, "SELECT title, state FROM own_news WHERE remote_id = 'v1'")).toEqual({ title: "", state: "hidden" });
  net.onRequest = () => Response.json({ error: { code: 500, message: "down", errors: [{ reason: "backendError" }] } }, { status: 500 });
  ctx.clock.now += 30 * DAY;
  await hour();
  expect(all(ctx.db, "SELECT title FROM own_news WHERE title <> ''")).toEqual([]);
  expect(getPost(ctx, listPosts(ctx)[0]!.id).title).toBe("How we bake");
  run(ctx.db, "DELETE FROM posts");
  removeAccount(ctx, youtube.id);
  expect(news.view().sources).toEqual([]);
});

test("a video that the app sent to other channels itself is not told twice", async () => {
  const { ctx, news, web, hour, account, add, asked } = await setup();
  add();
  await news.addSite("shop.example");
  const post = run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at) VALUES ('x', '[]', 'finished', 1, 1, 1)").id;
  for (const url of ["https://shop.example/blog/2", null]) run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, remote_url, sent_at) VALUES (?, 'discord', ?, 0, 'sent', 'x', ?, 1)", post, account, url);
  web.list = [article(2, ctx.now()), ...web.list];
  await hour();
  expect([asked.length, news.view().items[0]!.note]).toEqual([0, "It went out together with a post of this app."]);
});

test("what the owner says in the browser becomes one draft for all channels", async () => {
  const s = site({}, fakeFetch(() => ({ name: "Shop", guild_id: "g" })).fetch);
  await s.login();
  const none = await s.call("POST", "/api/posts/spoken", { words: "Free table on Friday" });
  expect([none.status, none.json.error]).toEqual([409, "Add an AI model first, in Settings, AI models."]);
  const { cleverEnough } = await import("./helpers/fake-services.ts");
  const server = await serve(likeOpenAi(cleverEnough()));
  later(server.close);
  const { ctx, llm } = s.desk.first();
  llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto" });
  await connectAccount(ctx, "discord", { webhook: HOOK });
  const made = await s.call("POST", "/api/posts/spoken", { words: "We have a free table tomorrow at 18" });
  expect(made.status).toBe(200);
  expect(getPost(ctx, made.json.postId)).toMatchObject({ status: "review", scheduledLocal: "2026-12-24T18:00", targets: [{ network: "discord", status: "idle" }] });
  const thanks = await s.call("POST", "/api/posts/spoken", { words: "Thank you" });
  expect([thanks.status, thanks.json.error]).toEqual([400, expect.stringContaining("does not sound like an idea")]);
  expect((await s.call("POST", "/api/posts/spoken", { words: " " })).status).toBe(400);
});

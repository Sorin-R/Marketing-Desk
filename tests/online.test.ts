import { expect, test, vi } from "vitest";
import { TOOLS } from "../src/server/agent.ts";
import { accountCredentials, connectAccount, connectorCtx, getAccount, removeAccount } from "../src/server/accounts.ts";
import { connector } from "../src/server/connectors/index.ts";
import type { ConnectorCtx, OnlinePost } from "../src/server/connectors/types.ts";
import { toHtml } from "../src/server/connectors/wordpress.ts";
import { all, one } from "../src/server/db.ts";
import { addMedia } from "../src/server/media.ts";
import { Online } from "../src/server/online.ts";
import { approvePost, createPost, decideTarget, getPost, updatePost, withdrawPost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { resultsView } from "../src/server/results.ts";
import { type Call, fakeFetch, PNG, testApp } from "./helpers/app.ts";
import { fakeMeta, pageKey } from "./helpers/fake-meta.ts";
import { site } from "./helpers/site.ts";

const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const IG = "17841400000000111";
const CREDS: Record<string, Record<string, string>> = {
  telegram: { token: "1:abcdef", chat: "@shop" }, discord: { webhook: HOOK }, slack: { token: "xoxb-secret", channel: "C1" },
  mastodon: { server: "https://social.example", token: "secret-token" }, pixelfed: { server: "https://pics.example", token: "secret-token" },
  bluesky: { handle: "shop.bsky.social", password: "app-pass-word" }, wordpress: { site: "https://shop.example", user: "owner", password: "app pass" },
  facebook: { page: "111", token: pageKey("111") }, instagram: { account: IG, page: "111", token: pageKey("111") },
};
/** One connector and one post that is online. */
function on(network: string, answer: (c: Call) => unknown, more: Partial<OnlinePost> = {}, extra: Partial<ConnectorCtx> = {}) {
  const net = fakeFetch(answer);
  const c = connector(testApp(), network)!;
  const cx = connectorCtx(testApp({ fetch: net.fetch }), c, CREDS[network]!, { sleep: async () => {}, ...extra });
  const post: OnlinePost = { id: "5", title: "Soup", text: "Old text", media: 0, sentAt: 0, ...more };
  return { calls: net.calls, state: cx.state, edit: (text: string, title = post.title) => c.edit!(cx, post, { title, text }), remove: () => c.remove!(cx, post) };
}
const status = (code: number, body: unknown = {}) => Response.json(body, { status: code });
const sent = (calls: Call[]) => calls.map((c) => [c.method, `${c.url.host}${c.url.pathname}`, c.json]);

test("the same account gets its posts back after a disconnect, and nobody else does", async () => {
  const { ctx, meta, publish, online } = await shop();
  const p = await publish();
  const [fb, ig] = p.targets.map((t) => t.id) as [number, number];
  const draft = createPost(ctx, { title: "", campaign: "", text: "Later", mediaIds: [], targets: [{ network: "facebook", accountId: p.targets[0]!.accountId, text: null }], scheduledLocal: null }, "user", false);
  for (const t of p.targets) removeAccount(ctx, t.accountId!);
  // The key is gone, and what stays does not tell which account it was.
  expect(JSON.stringify(all(ctx.db, "SELECT * FROM post_targets"))).not.toMatch(new RegExp(`EAA|"sender":"[^"]*${IG}`));
  expect(getPost(ctx, p.id).targets.map((t) => t.online?.remove.by)).toEqual(["hand", "hand"]);

  // Another Page must not get them, even with the number that has become free.
  const stranger = await connectAccount(ctx, "facebook", { page: "222", token: pageKey("222") });
  expect(getPost(ctx, p.id).targets.map((t) => t.accountId)).toEqual([null, null]);
  await connectAccount(ctx, "instagram", CREDS.instagram!);
  const again = await connectAccount(ctx, "facebook", CREDS.facebook!);
  expect(again.id).not.toBe(stranger.id);
  expect(getPost(ctx, p.id).targets.map((t) => [t.accountLabel !== null, t.online?.remove.by])).toEqual([[true, "app"], [true, "app"]]);
  expect(getPost(ctx, draft.id).targets[0]!.accountId).not.toBeNull();
  expect(all(ctx.db, "SELECT 1 FROM post_targets WHERE sender IS NOT NULL")).toEqual([]);
  expect((await online.remove(p.id, [fb, ig], false)).targets.map((t) => t.status)).toEqual(["removed", "removed"]);
  expect([meta.facebook, meta.instagram]).toEqual([[], []]);
});

test("connecting again renews the key on every network and makes no second account", async () => {
  const answers: Record<string, (n: number) => unknown> = {
    telegram: () => ({ ok: true, result: { title: "Shop", type: "channel", status: "administrator", can_post_messages: true } }), discord: () => ({ name: "Shop", guild_id: "g" }),
    slack: () => ({ ok: true, team: "Shop", channel: { name: "news", is_member: true } }), mastodon: () => ({ acct: "shop" }), pixelfed: () => ({ acct: "shop" }),
    bluesky: () => ({ did: "did:plc:a", handle: "shop.bsky.social", accessJwt: "x" }), wordpress: () => ({ name: "Ann", capabilities: { publish_posts: true } }),
  };
  for (const [network, answer] of Object.entries(answers)) {
    const ctx = testApp({ fetch: fakeFetch(() => answer(0)).fetch });
    const first = await connectAccount(ctx, network, CREDS[network]!);
    const secret = connector(ctx, network)!.fields.find((f) => f.type === "secret")!.key;
    const fresh = network === "discord" ? CREDS[network]! : { ...CREDS[network]!, [secret]: `${CREDS[network]![secret]!}2` };
    expect([network, (await connectAccount(ctx, network, fresh)).id]).toEqual([network, first.id]);
    expect(accountCredentials(ctx, first.id)[secret]).toBe(fresh[secret]);
    expect(all(ctx.db, "SELECT 1 FROM accounts")).toHaveLength(1);
  }
});

/* What each network is asked */

test("Telegram: text, caption, a whole album, and posts that are gone", async () => {
  const ok = () => ({ ok: true, result: true });
  const text = on("telegram", ok);
  expect(await text.edit("New")).toBe("done");
  expect(sent(text.calls)).toEqual([["POST", "api.telegram.org/bot1:abcdef/editMessageText", { chat_id: "@shop", message_id: 5, text: "New" }]]);
  const album = on("telegram", ok, { media: 2 }, { state: { messages: [5, 6] } });
  expect(await album.edit("New")).toBe("done");
  expect(await album.remove()).toBe("done");
  expect(album.calls.map((c) => [c.url.pathname.split("/").pop(), c.json.message_id, c.json.caption])).toEqual([["editMessageCaption", 5, "New"], ["deleteMessage", 5, undefined], ["deleteMessage", 6, undefined]]);
  const no = (description: string) => on("telegram", () => status(400, { ok: false, error_code: 400, description }));
  expect(await no("Bad Request: message is not modified").edit("New")).toBe("done");
  expect(await no("Bad Request: message to edit not found").edit("New")).toBe("gone");
  expect(await no("Bad Request: message to delete not found").remove()).toBe("gone");
  await expect(no("Bad Request: message can't be deleted").remove()).rejects.toThrow(/yourself in the Telegram app/);
  await expect(no("Bad Request: not enough rights").remove()).rejects.toThrow(/administrator/);
});

test("Discord: the files stay, nobody is alerted, and a lost webhook is not taken for a lost post", async () => {
  const d = on("discord", (c) => (c.method === "DELETE" ? new Response(null, { status: 204 }) : { id: "5" }), { media: 1 });
  expect(await d.edit("Hello @everyone")).toBe("done");
  expect(await d.remove()).toBe("done");
  expect(sent(d.calls)).toEqual([
    ["PATCH", "discord.com/api/v10/webhooks/1/secret-hook/messages/5", { content: "Hello @everyone", allowed_mentions: { parse: [] } }],
    ["DELETE", "discord.com/api/v10/webhooks/1/secret-hook/messages/5", undefined],
  ]);
  expect(await on("discord", () => status(404, { code: 10008 })).edit("x")).toBe("gone");
  await expect(on("discord", () => status(404, { code: 10015 })).remove()).rejects.toThrow(/webhook was deleted/);
});

test("Slack: a text by its time, a post with pictures through its files", async () => {
  const text = on("slack", () => ({ ok: true }), { id: "1700.5" });
  expect(await text.edit("Soup & <bread>")).toBe("done");
  expect(await text.remove()).toBe("done");
  expect(sent(text.calls)).toEqual([
    ["POST", "slack.com/api/chat.update", { channel: "C1", ts: "1700.5", text: "Soup &amp; &lt;bread&gt;" }],
    ["POST", "slack.com/api/chat.delete", { channel: "C1", ts: "1700.5" }],
  ]);
  const shares = { public: { C1: [{ ts: "1800.1" }] } };
  const files = on("slack", (c) => (c.url.pathname.endsWith("files.info") ? { ok: true, file: { shares } } : { ok: true }), { id: "F1", media: 2 }, { state: { files: ["F1", "F2"] } });
  expect(await files.remove()).toBe("done");
  expect(files.calls.map((c) => [c.url.pathname.split("/").pop(), c.json?.ts ?? c.json?.file])).toEqual([["files.info", undefined], ["chat.delete", "1800.1"], ["files.delete", "F1"], ["files.delete", "F2"]]);
  const gone = on("slack", () => ({ ok: false, error: "file_deleted" }), { id: "F1", media: 1 });
  expect(await gone.edit("x")).toBe("gone");
  expect(await gone.remove()).toBe("gone");
  await expect(on("slack", () => ({ ok: false, error: "missing_scope" }), { id: "F1", media: 1 }).remove()).rejects.toThrow(/files:read/);
  await expect(on("slack", () => ({ ok: false, error: "cant_delete_message" }), { id: "1700.5" }).remove()).rejects.toThrow(/only its own posts/);
  expect(await on("slack", () => ({ ok: false, error: "message_not_found" }), { id: "1700.5" }).edit("x")).toBe("gone");
});

test("Mastodon keeps pictures and content warning, Pixelfed needs only the text", async () => {
  const old = { media_attachments: [{ id: "m1" }, { id: "m2" }], sensitive: true, spoiler_text: "Food", language: "en" };
  const m = on("mastodon", () => old, { media: 2 });
  expect(await m.edit("New")).toBe("done");
  expect(sent(m.calls)[1]).toEqual(["PUT", "social.example/api/v1/statuses/5", { status: "New", media_ids: ["m1", "m2"], sensitive: true, spoiler_text: "Food", language: "en" }]);
  expect(await m.remove()).toBe("done");
  expect(m.calls.at(-1)!.url.search).toBe("?delete_media=true");
  const p = on("pixelfed", () => old, { media: 2 });
  expect(await p.edit("New")).toBe("done");
  expect(p.calls.at(-1)!.json).toEqual({ status: "New" });
  expect(await on("mastodon", () => status(404)).edit("New")).toBe("gone");
  expect(await on("mastodon", () => status(404)).remove()).toBe("gone");
  await expect(on("mastodon", (c) => (c.method === "PUT" ? status(404) : old)).edit("New")).rejects.toThrow(/too old/);
  await expect(on("mastodon", () => status(403)).edit("New")).rejects.toThrow(/read:statuses/);
});

test("Bluesky: one change, only the words, and it counts only when people can see it", async () => {
  const id = "at://did:plc:me/app.bsky.feed.post/abc";
  const link = (start: number) => [{ index: { byteStart: start, byteEnd: start + 20 }, features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://shop.example" }] }];
  const record = { $type: "app.bsky.feed.post", text: "Soup https://shop.example", createdAt: "2026-12-23T12:00:00Z", embed: { images: 1 }, facets: link(5) };
  const world = (shown: string) => (c: Call) => {
    const what = c.url.pathname.split("/").pop();
    if (what === "com.atproto.server.createSession") return { did: "did:plc:me", handle: "shop.bsky.social", accessJwt: "jwt" };
    if (what === "com.atproto.repo.getRecord") return { uri: id, cid: "c1", value: record };
    if (what === "com.atproto.repo.putRecord") return { uri: id, cid: "c2" };
    if (what === "app.bsky.feed.getPosts") return { posts: [{ uri: id, cid: shown }] };
    return {};
  };
  const b = on("bluesky", world("c2"), { id });
  expect(await b.edit("Hot soup https://shop.example")).toBe("done");
  const put = b.calls.find((c) => c.url.pathname.endsWith("putRecord"))!.json;
  expect(put).toEqual({ repo: "did:plc:me", collection: "app.bsky.feed.post", rkey: "abc", swapRecord: "c1", record: { ...record, text: "Hot soup https://shop.example", facets: link(9) } });
  expect(b.state.edited).toBe(true);
  // Bluesky would take this and then silently keep the old text.
  const other = on("bluesky", world("c2"), { id });
  await expect(other.edit("Hot soup https://other.example")).rejects.toThrow(/links, hashtags or mentions/);
  expect(other.calls.some((c) => c.url.pathname.endsWith("putRecord"))).toBe(false);
  expect(other.state.edited).toBeUndefined();
  await expect(on("bluesky", world("c1"), { id }).edit("Hot soup https://shop.example")).rejects.toThrow(/does not show it/);

  const d = on("bluesky", world("c1"), { id });
  expect(await d.remove()).toBe("done");
  expect(d.calls.at(-1)!.json).toEqual({ repo: "did:plc:me", collection: "app.bsky.feed.post", rkey: "abc" });
  await expect(on("bluesky", world("c1"), { id: "at://did:plc:else/app.bsky.feed.post/abc" }).remove()).rejects.toThrow(/another Bluesky account/);
  const gone = on("bluesky", (c) => (c.url.pathname.endsWith("getRecord") ? status(400, { error: "RecordNotFound" }) : world("c1")(c)), { id });
  expect(await gone.remove()).toBe("gone");
  expect(await gone.edit("x")).toBe("gone");
  const ways = (minutes: number, state = {}) => connector(testApp(), "bluesky")!.ways!({ media: 0, sentAt: 0 }, state, minutes * 60_000).edit!.by;
  expect([ways(4), ways(6), ways(4, { edited: true })]).toEqual(["app", "no", "no"]);
});

test("WordPress: the pictures in the article stay, and changes made in WordPress are not lost", async () => {
  const pictures = '\n<figure><img src="https://shop.example/2.jpg" alt="Bread"></figure>';
  const w = (raw: string, state = "publish") => on("wordpress", (c) => (c.method === "GET" ? { status: state, content: { raw } } : { id: 5 }), { text: "Hello\n\nSecond part" });
  const article = w(toHtml("Hello\n\nSecond part") + pictures);
  expect(await article.edit("Hello", "New title")).toBe("done");
  expect(article.calls.at(-1)!.json).toEqual({ title: "New title", content: `<p>Hello</p>${pictures}` });
  expect(article.calls.at(-1)!.url.searchParams.get("rest_route")).toBe("/wp/v2/posts/5");
  // The answer to the first try got lost, so the new text is there already.
  const again = w(`<p>Hello</p>${pictures}`);
  expect(await again.edit("Hello")).toBe("done");
  expect(again.calls.at(-1)!.json.content).toBe(`<p>Hello</p>${pictures}`);
  const touched = w(`${toHtml("Hello\n\nSecond part")}\n<p>Written in WordPress</p>`);
  await expect(touched.edit("Hello")).rejects.toThrow(/changed in WordPress itself/);
  expect(touched.calls.every((c) => c.method === "GET")).toBe(true);
  expect(await w("", "trash").edit("Hello")).toBe("gone");
  const d = on("wordpress", () => ({ id: 5, status: "trash" }));
  expect(await d.remove()).toBe("done");
  expect(d.calls[0]).toMatchObject({ method: "DELETE" });
  // Without "force" it goes to the trash.
  expect(d.calls[0]!.url.searchParams.has("force")).toBe(false);
  expect(await on("wordpress", () => status(410)).remove()).toBe("gone");
  await expect(on("wordpress", () => status(501)).remove()).rejects.toThrow(/trash is switched off/);
});

/* The whole way, with Facebook and Instagram */

async function shop() {
  const meta = fakeMeta();
  const ctx = testApp({ fetch: meta.fetch });
  const facebook = await connectAccount(ctx, "facebook", CREDS.facebook!);
  const instagram = await connectAccount(ctx, "instagram", CREDS.instagram!);
  const publisher = new Publisher(ctx);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1000 >> 8, 1000 & 255, 1000 >> 8, 1000 & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0, 0xff, 0xd9]);
  const publish = async (text = "Soup", more: { network: string }[] = []) => {
    const media = await addMedia(ctx, "soup.jpg", jpg);
    const p = createPost(ctx, { title: "", campaign: "", text, mediaIds: [media.id], targets: [{ network: "facebook", accountId: facebook.id }, { network: "instagram", accountId: instagram.id }, ...more], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const work = publisher.tick();
      await vi.runAllTimersAsync();
      await work;
    } finally {
      vi.useRealTimers();
    }
    return getPost(ctx, p.id);
  };
  return { ctx, meta, facebook, instagram, publisher, publish, online: new Online(ctx) };
}

test("each channel says who can change it, and only the chosen ones are touched", async () => {
  const { ctx, meta, publish, online } = await shop();
  const p = await publish();
  expect(p.targets.map((t) => [t.status, t.online?.edit.by, t.online?.remove.by])).toEqual([["sent", "app", "app"], ["sent", "hand", "app"]]);
  const [fb, ig] = p.targets as [(typeof p.targets)[0], (typeof p.targets)[0]];

  // Instagram lets no app change a text. The owner does it there, and the app notes it.
  const changed = await online.edit(p.id, [{ target: fb.id, text: "Hot soup" }], false);
  expect(meta.facebook[0]!.message).toBe("Hot soup");
  expect(meta.facebook[0]!.photos).toHaveLength(1);
  expect(meta.instagram[0]!.caption).toBe("Soup");
  expect([changed.text, ...changed.targets.map((t) => t.text)]).toEqual(["Soup", "Hot soup", null]);
  expect(changed.targets[0]).toMatchObject({ status: "sent", error: null, editedAt: ctx.clock.now });
  const refused = await online.edit(p.id, [{ target: ig.id, text: "Hot soup" }], false);
  expect(refused.targets[1]).toMatchObject({ status: "sent", error: expect.stringContaining("Not changed. Instagram does not let any app"), text: null });
  const both = await online.edit(p.id, [{ target: ig.id, text: "Hot soup" }], true);
  // Both show the same again, so it is the text of the post.
  expect([both.text, ...both.targets.map((t) => t.text)]).toEqual(["Hot soup", null, null]);
  expect(both.targets[1]!.error).toBeNull();

  const removed = await online.remove(p.id, [ig.id], false);
  expect([meta.facebook.length, meta.instagram.length]).toEqual([1, 0]);
  expect(removed.targets.map((t) => t.status)).toEqual(["sent", "removed"]);
  expect(removed.targets[1]).toMatchObject({ online: null, removedAt: ctx.clock.now });
  await expect(online.remove(p.id, [ig.id], false)).rejects.toThrow(/not online on Instagram any more/);
  await expect(online.edit(p.id, [{ target: ig.id, text: "x" }], true)).rejects.toThrow(/not online/);
  expect(getPost(ctx, p.id).status).toBe("finished");
  expect(resultsView(ctx, 30).rows.map((r) => [r.network, r.result?.gone ?? false, r.url === null])).toEqual(expect.arrayContaining([["facebook", false, false], ["instagram", true, true]]));
});

test("a missing permission is not taken for a deleted post", async () => {
  const { meta, publish, online } = await shop();
  const p = await publish();
  const [fb, ig] = p.targets.map((t) => t.id) as [number, number];
  meta.scopes = meta.scopes.filter((s) => s !== "instagram_manage_contents");
  // One channel fails, the other one is done all the same.
  const after = await online.remove(p.id, [fb, ig], false);
  expect(after.targets.map((t) => t.status)).toEqual(["removed", "sent"]);
  expect(after.targets[1]!.error).toMatch(/^Not deleted\. .*instagram_manage_contents.*connect again/i);
  expect(meta.instagram).toHaveLength(1);
  // Deleted on Instagram itself in the meantime.
  meta.instagram = [];
  meta.scopes.push("instagram_manage_contents");
  expect((await online.remove(p.id, [ig], false)).targets[1]).toMatchObject({ status: "removed", error: null });
});

test("a post that somebody deleted there cannot be changed, and says so", async () => {
  const { meta, publish, online } = await shop();
  const p = await publish();
  const other = await publish("Second post");
  const [first, second] = [p, other].map((x) => x.targets[0]!.id) as [number, number];
  meta.facebook = meta.facebook.filter((f) => f.message !== "Soup");
  const after = await online.edit(p.id, [{ target: first, text: "Hot soup" }], false);
  expect(after.targets[0]).toMatchObject({ error: "Not changed. The post is no longer on Facebook Pages.", online: null, result: { gone: true } });
  // The other post is still there and can be changed.
  expect((await online.edit(other.id, [{ target: second, text: "Third" }], false)).targets[0]).toMatchObject({ error: null });
  expect(meta.facebook.map((f) => f.message)).toEqual(["Third"]);
});

test("a video on Facebook, a broken connection, and a key that stopped working", async () => {
  const { ctx, meta, facebook, publish, online } = await shop();
  const p = await publish();
  const [fb, ig] = p.targets.map((t) => t.id) as [number, number];
  meta.onRequest = (method) => (method === "DELETE" ? new TypeError("fetch failed") : undefined);
  expect((await online.remove(p.id, [fb], false)).targets[0]!).toMatchObject({ status: "sent", error: expect.stringMatching(/^Not finished\. .*Try again/) });
  meta.onRequest = () => Response.json({ error: { message: "Session expired", code: 190 } }, { status: 401 });
  expect((await online.remove(p.id, [fb], false)).targets[0]!.error).toMatch(/connect again/);
  expect(getAccount(ctx, facebook.id)).toMatchObject({ status: "error" });
  meta.onRequest = () => undefined;
  expect((await online.remove(p.id, [fb], false)).targets[0]).toMatchObject({ status: "removed", error: null });
  // Without the account, the owner does it by hand.
  const instagram = getPost(ctx, p.id).targets[1]!;
  removeAccount(ctx, instagram.accountId!);
  expect(getPost(ctx, p.id).targets[1]!.online).toMatchObject({ remove: { by: "hand", note: expect.stringContaining("not connected any more") } });
  expect((await online.remove(p.id, [ig], true)).targets[1]!.status).toBe("removed");

  const cx = connectorCtx(testApp({ fetch: meta.fetch }), connector(testApp(), "facebook")!, CREDS.facebook!);
  meta.facebook.push({ id: "777", message: "Old", photos: [], video: 100 });
  const video: OnlinePost = { id: "777", title: "", text: "Old", media: 1, sentAt: 0 };
  expect(await connector(testApp(), "facebook")!.edit!(cx, video, { title: "", text: "New" })).toBe("done");
  expect(meta.facebook.at(-1)!.message).toBe("New");
  expect(await connector(testApp(), "facebook")!.remove!(cx, video)).toBe("done");
  expect(await connector(testApp(), "facebook")!.remove!(cx, video)).toBe("gone");
});

test("nothing changes anywhere when a text cannot work, and texts of other channels stay", async () => {
  const { ctx, meta, publish, online } = await shop();
  const p = await publish("Soup", [{ network: "reddit" }]);
  expect(p.status).toBe("approved");
  const [fb, ig, reddit] = p.targets.map((t) => t.id) as [number, number, number];
  await expect(online.edit(p.id, [{ target: fb, text: "x".repeat(63_207) }], false)).rejects.toThrow(/too long/);
  await expect(online.edit(p.id, [{ target: fb, text: "  " }], false)).rejects.toThrow(/empty/);
  await expect(online.remove(p.id, [], false)).rejects.toThrow(/at least one/);
  await expect(online.remove(p.id, [9999], false)).rejects.toThrow(/at least one/);
  await expect(online.remove(p.id, [reddit], true)).rejects.toThrow(/not online on Reddit/);
  expect(meta.facebook[0]!.message).toBe("Soup");
  expect(one(ctx.db, "SELECT error FROM post_targets WHERE id = ?", fb)).toEqual({ error: null });
  // Reddit still waits with the approved text.
  const after = await online.edit(p.id, [{ target: fb, text: "Hot soup" }], false);
  expect([after.text, after.targets.map((t) => [t.status, t.text])]).toEqual(["Soup", [["sent", "Hot soup"], ["sent", null], ["assist", null]]]);

  // Changing the rest of the post must not change what the app believes is online.
  withdrawPost(ctx, p.id);
  const later = updatePost(ctx, p.id, { title: "", campaign: "", text: "For Reddit", mediaIds: [], targets: [{ network: "reddit" }], scheduledLocal: null }, "user", true);
  expect(later.targets.map((t) => [t.status, t.text])).toEqual([["sent", "Hot soup"], ["sent", "Soup"], ["idle", null]]);
  expect(later.targets[1]!.online!.media).toBe(true);
  approvePost(ctx, p.id);
  await new Publisher(ctx).tick();
  const posted = decideTarget(ctx, reddit, "posted", "https://reddit.com/r/x/1");
  expect(posted.targets[2]!.online).toEqual({ edit: { by: "hand" }, remove: { by: "hand" }, media: false });
  expect((await online.remove(p.id, [ig, reddit], true)).targets.map((t) => t.status)).toEqual(["sent", "removed", "removed"]);
  expect(meta.instagram).toHaveLength(1);
});

test("one press at a time, and never while the first is running", async () => {
  let open = () => {};
  const wait = new Promise<void>((r) => (open = r));
  const net = fakeFetch(async (c) => {
    if (c.method === "GET") return { name: "Shop", guild_id: "g" };
    if (c.method === "DELETE") { await wait; return new Response(null, { status: 204 }); }
    return { id: "m1", channel_id: "c" };
  });
  const ctx = testApp({ fetch: net.fetch });
  const account = await connectAccount(ctx, "discord", { webhook: HOOK });
  const p = createPost(ctx, { title: "", campaign: "", text: "Hello", mediaIds: [(await addMedia(ctx, "a.png", PNG)).id], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: null }, "user", true);
  approvePost(ctx, p.id);
  await new Publisher(ctx).tick();
  const online = new Online(ctx);
  const first = online.remove(p.id, [p.targets[0]!.id], false);
  await expect(online.remove(p.id, [p.targets[0]!.id], false)).rejects.toThrow(/right now/);
  await expect(online.edit(p.id, [{ target: p.targets[0]!.id, text: "x" }], false)).rejects.toThrow(/right now/);
  open();
  expect((await first).targets[0]!.status).toBe("removed");
  expect(net.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
});

test("Telegram after two days and old albums, letters, and the assistant", async () => {
  const ways = (network: string, post: { media: number; sentAt: number }, state = {}, now = 0) => connector(testApp(), network)!.ways!(post, state, now);
  expect(ways("telegram", { media: 0, sentAt: 0 }, {}, 47 * 3_600_000).remove).toBeUndefined();
  expect(ways("telegram", { media: 0, sentAt: 0 }, {}, 49 * 3_600_000).remove).toMatchObject({ by: "hand" });
  expect(ways("telegram", { media: 3, sentAt: 0 }).remove).toMatchObject({ by: "hand" });
  expect(ways("telegram", { media: 3, sentAt: 0 }, { messages: [1, 2, 3] }).remove).toBeUndefined();
  expect(ways("email", { media: 0, sentAt: 0 })).toMatchObject({ edit: { by: "no" }, remove: { by: "no" } });
  // The assistant has no way to change or delete what is online.
  expect(TOOLS.map((t) => t.name).filter((n) => /delete|remove|online|edit/.test(n) && !/tool/.test(n))).toEqual([]);
});

test("only the signed-in owner can do it, over the app's own address", async () => {
  const s = site();
  expect((await s.call("POST", "/api/posts/1/online/remove", { targets: [1] })).status).toBe(401);
  await s.login();
  expect(await s.call("POST", "/api/posts/1/online/remove", { targets: [1] })).toMatchObject({ status: 404 });
  expect(await s.call("POST", "/api/posts/1/online/remove", { targets: [] })).toMatchObject({ status: 400 });
  expect(await s.call("POST", "/api/posts/1/online/edit", { changes: [{ target: 1 }] })).toMatchObject({ status: 400 });
});

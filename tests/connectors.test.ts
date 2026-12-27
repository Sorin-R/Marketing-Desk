import { expect, test } from "vitest";
import { connectorCtx } from "../src/server/accounts.ts";
import { findFacets } from "../src/server/connectors/bluesky.ts";
import { recipients } from "../src/server/connectors/email.ts";
import { CONNECTORS, connector } from "../src/server/connectors/index.ts";
import type { ConnectorCtx, Credentials, MediaFile } from "../src/server/connectors/types.ts";
import { toHtml } from "../src/server/connectors/wordpress.ts";
import { network } from "../src/shared/networks.ts";
import { type Call, fakeFetch, later, PNG, testApp } from "./helpers/app.ts";
import { fakeMastodon, mailServer as openMail, serve } from "./helpers/fake-services.ts";

const picture = (alt = "A bowl"): MediaFile => ({ name: "soup.png", mime: "image/png", size: PNG.length, alt, mark: "png", read: async () => PNG });
function use(id: string, creds: Credentials, answer: (c: Call) => unknown, extra: Partial<ConnectorCtx> = {}) {
  const net = fakeFetch(answer);
  const c = connector(testApp(), id)!;
  return { c, calls: net.calls, ctx: connectorCtx(testApp({ fetch: net.fetch }), c, creds, { idempotencyKey: "key-1", sleep: async () => {}, ...extra }) };
}
const post = (text: string, media: MediaFile[] = [], title = "") => ({ title, text, media });

test("every connector is a known network and has steps, fields and limits", () => {
  for (const c of CONNECTORS) {
    // Some networks want every user to have a free app of their own, so they came later.
    expect(network(c.network), c.network).toMatchObject(c.wizard ? { wave: 2 } : { grade: "A", wave: 1 });
    expect(c.guide.length).toBeGreaterThan(0);
    expect(c.fields.length).toBeGreaterThan(0);
    expect(c.limits.text).toBeGreaterThan(0);
  }
});

test("a connector reaches only its own addresses and follows no redirects", async () => {
  const { ctx, calls } = use("telegram", { token: "1:abcdef", chat: "@shop" }, () => new Response(null, { status: 302, headers: { location: "https://evil.example" } }));
  await expect(ctx.http("https://evil.example/x")).rejects.toThrow(/not allowed/);
  await expect(ctx.http("http://api.telegram.org.evil.example/")).rejects.toThrow(/not allowed/);
  expect(calls).toHaveLength(0);
  await expect(ctx.http("https://api.telegram.org/x")).rejects.toThrow(/redirects/);
});

test("login details never travel over plain http", async () => {
  for (const [id, creds] of [["wordpress", { site: "http://shop.example", user: "a", password: "b" }], ["mastodon", { server: "http://social.example", token: "t" }]] as const) {
    const { c, ctx, calls } = use(id, creds, () => ({}));
    await expect(c.verify(ctx)).rejects.toThrow(/https/);
    expect(calls).toHaveLength(0);
  }
});

test("Telegram: text, one picture, several pictures, and a bot without rights", async () => {
  const { c, ctx, calls } = use("telegram", { token: "1:abcdef", chat: "@shop" }, (x) => {
    if (x.url.pathname.endsWith("getMe")) return { ok: true, result: { id: 7, username: "shopbot" } };
    if (x.url.pathname.endsWith("getChatMember")) return { ok: true, result: { status: "member" } };
    if (x.url.pathname.endsWith("getChat")) return { ok: true, result: { title: "Shop", type: "channel" } };
    const message = { message_id: 5, chat: { id: -1001234, username: "shop" } };
    return { ok: true, result: x.url.pathname.endsWith("sendMediaGroup") ? [message] : message };
  });
  await expect(c.verify(ctx)).rejects.toThrow(/@shopbot.*administrator/);
  expect(await c.publish(ctx, post("Hi <b>"))).toEqual({ id: "5", url: "https://t.me/shop/5" });
  expect(calls.at(-1)!.json).toEqual({ chat_id: "@shop", text: "Hi <b>" });
  await c.publish(ctx, post("Hi", [picture()]));
  expect((calls.at(-1)!.body as FormData).get("caption")).toBe("Hi");
  await c.publish(ctx, post("Hi", [picture(), picture()]));
  expect(calls.at(-1)!.url.pathname).toMatch(/sendMediaGroup$/);
  expect(JSON.parse((calls.at(-1)!.body as FormData).get("media") as string)).toMatchObject([{ type: "photo", media: "attach://file0", caption: "Hi" }, { media: "attach://file1" }]);
});

test("Discord: @everyone in a post does not notify the whole server", async () => {
  const { c, ctx, calls } = use("discord", { webhook: "https://discord.com/api/webhooks/1/tok-en" }, (x) => (x.method === "GET" ? { name: "Shop", guild_id: "g" } : { id: "9", channel_id: "c" }));
  expect(await c.publish(ctx, post("@everyone hi", [picture()]))).toEqual({ id: "9", url: "https://discord.com/channels/g/c/9" });
  expect(JSON.parse((calls.at(-1)!.body as FormData).get("payload_json") as string)).toMatchObject({ allowed_mentions: { parse: [] }, attachments: [{ description: "A bowl" }] });
  const bad = use("discord", { webhook: "https://evil.example/api/webhooks/1/x" }, () => ({}));
  await expect(bad.c.verify(bad.ctx)).rejects.toThrow(/not a Discord webhook/);
});

test("Slack: errors inside a 200 answer are noticed", async () => {
  const { c, ctx } = use("slack", { token: "xoxb-1234", channel: "C1" }, () => ({ ok: false, error: "not_in_channel" }));
  await expect(c.publish(ctx, post("Hi"))).rejects.toMatchObject({ kind: "fatal" });
  const good = use("slack", { token: "xoxb-1234", channel: "C1" }, (x) => (x.url.pathname.endsWith("getPermalink") ? { ok: true, permalink: "https://s.slack.com/1" } : { ok: true, ts: "1.2", channel: "C1" }));
  expect(await good.c.publish(good.ctx, post("a < b & c"))).toEqual({ id: "1.2", url: "https://s.slack.com/1" });
  expect(good.calls[0]!.json.text).toBe("a &lt; b &amp; c");
});

test("Bluesky: links, tags and mentions are placed by bytes", async () => {
  const text = "Ciorbă 🍲 https://soup.example/a_(b). #iarnă @chef.example #123";
  const { facets, mentions } = findFacets(text);
  const cut = (i: { byteStart: number; byteEnd: number }) => Buffer.from(text).subarray(i.byteStart, i.byteEnd).toString();
  expect(facets.map((f) => cut(f.index))).toEqual(["https://soup.example/a_(b)", "#iarnă"]);
  expect(mentions.map((m) => cut(m.index))).toEqual(["@chef.example"]);
  const { c, ctx, calls } = use("bluesky", { handle: "@shop.bsky.social", password: "app-pass", server: "https://bsky.social" }, (x) => {
    if (x.url.pathname.endsWith("createSession")) return { did: "did:plc:1", handle: "shop.bsky.social", accessJwt: "jwt" };
    if (x.url.pathname.endsWith("uploadBlob")) return { blob: { ref: "b1" } };
    if (x.url.pathname.endsWith("resolveHandle")) return Response.json({ error: "NotFound" }, { status: 400 });
    return { uri: "at://did:plc:1/app.bsky.feed.post/abc" };
  });
  expect(await c.publish(ctx, post(text, [picture()]))).toMatchObject({ url: "https://bsky.app/profile/shop.bsky.social/post/abc" });
  const { record } = calls.at(-1)!.json;
  expect(record.facets).toHaveLength(2); // the unknown person stays plain text
  expect(record.embed.images[0]).toEqual({ alt: "A bowl", image: { ref: "b1" } });
  expect(calls[0]!.json.identifier).toBe("shop.bsky.social");
});

test("Mastodon: uses the server's own limits, and a repeat gives the same post", async () => {
  const fake = fakeMastodon();
  const server = await serve(fake.handler);
  later(() => server.close());
  const c = connector(testApp(), "mastodon")!;
  const ctx = connectorCtx(testApp({ fetch }), c, { server: server.url, token: "good-token" }, { idempotencyKey: "same" });
  expect(await c.verify(ctx)).toMatchObject({ label: expect.stringContaining("@lunchcorner@"), limits: { text: 500, linkLength: 23 } });
  const a = await c.publish(ctx, post("Hi", [picture()]));
  expect(await c.publish(ctx, post("Hi", [picture()]))).toEqual(a);
  expect(fake.posts).toEqual([{ status: "Hi", media_ids: ["m1"], key: "same" }]);
});

test("Mastodon may repeat after a break, Pixelfed may not", async () => {
  for (const [id, kind] of [["mastodon", "retry"], ["pixelfed", "unknown"]] as const) {
    const { c, ctx } = use(id, { server: "https://s.example", token: "t" }, () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); });
    await expect(c.publish(ctx, post("Hi"))).rejects.toMatchObject({ kind });
  }
});

test("WordPress: text becomes clean HTML and cannot carry scripts", async () => {
  expect(toHtml('# Hi\n\n**Bold** and *soft*, see [our *shop*](https://a.example/x_y*z*) or https://b.example/a&b.\n\n- one\n- two\n\n<script>alert(1)</script> "q" [x](javascript:alert(1))')).toBe(
    '<h2>Hi</h2>\n<p><strong>Bold</strong> and <em>soft</em>, see <a href="https://a.example/x_y*z*">our *shop*</a> or <a href="https://b.example/a&amp;b">https://b.example/a&amp;b</a>.</p>\n<ul><li>one</li><li>two</li></ul>\n<p>&lt;script&gt;alert(1)&lt;/script&gt; &quot;q&quot; [x](javascript:alert(1))</p>',
  );
  const { c, ctx, calls } = use("wordpress", { site: "https://shop.example/blog", user: "ann", password: "abcd efgh" }, (x) => {
    const route = x.url.searchParams.get("rest_route")!;
    if (route === "/wp/v2/users/me") return { name: "Ann", capabilities: { publish_posts: true } };
    if (route === "/wp/v2/media") return { id: 3, source_url: "https://shop.example/soup.png" };
    return { id: 4, link: "https://shop.example/soup" };
  });
  expect((await c.verify(ctx)).label).toBe("shop.example · Ann");
  expect(await c.publish(ctx, post("Text", [picture()], "Soup"))).toEqual({ id: "4", url: "https://shop.example/soup" });
  expect(calls.at(-1)!.json).toMatchObject({ title: "Soup", status: "publish", featured_media: 3 });
  expect(calls.at(-1)!.headers.get("authorization")).toBe(`Basic ${Buffer.from("ann:abcd efgh").toString("base64")}`);
});

/** The smallest mail server that can say no to one address. */
const mailServer = async (refuse?: string[], dieAfter?: number) => {
  const m = await openMail(refuse, dieAfter);
  later(m.close);
  return m;
};
const mail = (port: number, list: string) => ({ host: "127.0.0.1", port: String(port), from: "shop@shop.example", fromName: "Shop", address: "1 Main St", recipients: list, consent: "true" });

const film = (more: Partial<MediaFile> = {}): MediaFile => ({ ...picture(""), name: "soup.mp4", mime: "video/mp4", mark: "film", width: 1080, height: 1920, ...more });
const cover: MediaFile = { ...picture(""), name: "cover.jpg", mime: "image/jpeg", mark: "cover" };

test("Telegram: quiet, protected, a button, a cover and a poll", async () => {
  const { c, ctx, calls } = use("telegram", { token: "1:abcdef", chat: "@shop" }, () => ({ ok: true, result: { message_id: 5, chat: { id: -1001234, username: "shop" } } }));
  const button = { inline_keyboard: [[{ text: "Order", url: "https://shop.example" }]] };
  await c.publish(ctx, { ...post("Hi"), options: { quiet: true, protect: true, button: "Order", link: "https://shop.example" } });
  expect(calls.at(-1)!.json).toEqual({ chat_id: "@shop", text: "Hi", disable_notification: true, protect_content: true, reply_markup: button });
  await c.publish(ctx, { ...post("Hi", [film()]), cover, options: { above: true, hidden: true, button: "Order", link: "https://shop.example" } });
  const form = Object.fromEntries((calls.at(-1)!.body as FormData).entries());
  expect(form).toMatchObject({ show_caption_above_media: "true", has_spoiler: "true", supports_streaming: "true", width: "1080", height: "1920", cover: "attach://cover_file", reply_markup: JSON.stringify(button) });
  expect(form.cover_file).toBeInstanceOf(Blob);
  await c.publish(ctx, { ...post("Which soup?"), options: { poll: ["Pumpkin", "Tomato"], pollMany: true, quiet: true } });
  expect(calls.at(-1)!.url.pathname).toMatch(/sendPoll$/);
  expect(calls.at(-1)!.json).toEqual({ chat_id: "@shop", question: "Which soup?", options: [{ text: "Pumpkin" }, { text: "Tomato" }], allows_multiple_answers: true, disable_notification: true });
  const online = { id: "5", title: "", text: "", media: 0, sentAt: 0 };
  expect(c.ways!({ ...online, options: { poll: ["a", "b"] } }, {}, 1).edit).toMatchObject({ by: "no" });
  // Telegram takes a button away that a change does not name.
  await c.edit!(ctx, { ...online, options: { button: "Order", link: "https://shop.example" } }, { title: "", text: "New" });
  expect(calls.at(-1)!.json).toMatchObject({ text: "New", reply_markup: button });
});

test("Mastodon: who sees it, a warning, a language, a poll and a cover", async () => {
  const { c, ctx, calls } = use("mastodon", { server: "https://s.example", token: "t" }, () => ({ id: "m1", url: "https://s.example/1" }));
  await c.publish(ctx, { ...post("Which soup?"), options: { visibility: "unlisted", language: "zh-Hans", poll: ["a", "b"], pollHours: "72", pollMany: true } });
  expect(calls.at(-1)!.json).toEqual({ status: "Which soup?", visibility: "unlisted", language: "zh", poll: { options: ["a", "b"], expires_in: 259_200, multiple: true } });
  await c.publish(ctx, { ...post("Film", [film()]), cover, options: { warning: "Meat", poll: ["a", "b"] } });
  expect((calls.at(-2)!.body as FormData).get("thumbnail")).toBeInstanceOf(Blob);
  expect(calls.at(-1)!.json).toEqual({ status: "Film", media_ids: ["m1"], visibility: "public", spoiler_text: "Meat", sensitive: true });
});

test("Bluesky: a video, its language, and who may answer", async () => {
  let state = "JOB_STATE_CREATED";
  let gate = 200;
  const { c, ctx, calls } = use("bluesky", { handle: "shop.bsky.social", password: "p", server: "https://bsky.social" }, (x) => {
    const what = x.url.pathname.split(".").pop();
    if (what === "createSession") return { did: "did:plc:1", handle: "shop.bsky.social", accessJwt: "jwt", didDoc: { service: [{ id: "#atproto_pds", serviceEndpoint: "https://home.host.bsky.network" }] } };
    if (what === "getServiceAuth") return { token: "pass" };
    if (what === "uploadVideo") return { jobId: "j1", state };
    if (what === "getJobStatus") return { jobStatus: { jobId: "j1", state, ...(state === "JOB_STATE_COMPLETED" && { blob: { ref: "v1" } }) } };
    if (what === "putRecord") return Response.json({}, { status: gate });
    return { uri: "at://did:plc:1/app.bsky.feed.post/abc" };
  }, { sleep: async () => { state = "JOB_STATE_COMPLETED"; } });
  const sent = await c.publish(ctx, { ...post("Soup", [film({ alt: "Soup is cooked" })]), options: { language: "ro", replies: "following" } });
  expect(sent.note).toBeUndefined();
  const pass = calls.find((x) => x.url.pathname.endsWith("getServiceAuth"))!;
  expect(pass.url.searchParams.get("aud")).toBe("did:web:home.host.bsky.network");
  expect(calls.find((x) => x.url.pathname.endsWith("uploadVideo"))!.headers.get("authorization")).toBe("Bearer pass");
  expect(calls.at(-2)!.json.record).toMatchObject({ langs: ["ro"], embed: { $type: "app.bsky.embed.video", video: { ref: "v1" }, alt: "Soup is cooked", aspectRatio: { width: 1080, height: 1920 } } });
  expect(calls.at(-1)!.json).toMatchObject({ collection: "app.bsky.feed.threadgate", rkey: "abc", record: { post: "at://did:plc:1/app.bsky.feed.post/abc", allow: [{ $type: "app.bsky.feed.threadgate#followingRule" }] } });
  // The post is online, so a refusal about the answers does not send it again.
  gate = 400;
  ctx.state.beside = {};
  expect(await c.publish(ctx, { ...post("Soup"), options: { replies: "nobody" } })).toMatchObject({ id: "at://did:plc:1/app.bsky.feed.post/abc", note: expect.stringMatching(/Everybody can answer this post/) });
  await expect(c.publish(ctx, post("Two", [film(), picture()]))).rejects.toMatchObject({ kind: "fatal" });
  state = "JOB_STATE_FAILED";
  await expect(c.publish({ ...ctx, sleep: async () => {} }, post("Soup", [film()]))).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/could not read the video/) });
});

test("Discord makes no sound when asked", async () => {
  const { c, ctx, calls } = use("discord", { webhook: "https://discord.com/api/webhooks/1/tok-en" }, (x) => (x.method === "GET" ? { guild_id: "g" } : { id: "9", channel_id: "c" }));
  await c.publish(ctx, { ...post("Hi"), options: { quiet: true } });
  expect(calls.at(-1)!.json).toMatchObject({ content: "Hi", flags: 4096 });
});

test("WordPress: summary, address, categories, tags, main image, comments", async () => {
  const { c, ctx, calls } = use("wordpress", { site: "https://shop.example", user: "ann", password: "x" }, (x) => {
    const route = x.url.searchParams.get("rest_route")!;
    if (route === "/wp/v2/media") return { id: x.headers.get("content-disposition")?.includes("cover") ? 8 : 3, source_url: "https://shop.example/soup.png" };
    if (route === "/wp/v2/categories") return [{ id: 2, name: "Food &amp; drink" }];
    if (route === "/wp/v2/tags") return x.method === "GET" ? (x.url.searchParams.get("search") === "Soup" ? [{ id: 11, name: "Soup bowls" }, { id: 12, name: "soup" }] : []) : { id: 13 };
    return { id: 4, link: "https://shop.example/soup" };
  });
  expect(await c.choices!(ctx, "categories")).toEqual([{ value: "2", label: "Food & drink" }]);
  await c.publish(ctx, { ...post("Text", [picture()], "Soup"), cover, options: { excerpt: "Short", slug: "best-soup", categories: ["2"], tags: ["Soup", "Winter"], comments: false, sticky: true } });
  expect(calls.at(-1)!.json).toMatchObject({ featured_media: 8, excerpt: "Short", slug: "best-soup", categories: [2], tags: [12, 13], comment_status: "closed", sticky: true });
  // With a cover of its own, the picture stays in the article.
  expect(calls.at(-1)!.json.content).toContain("<figure><img");
});

test("Email: the preview line stands before the letter and nobody sees it there", async () => {
  const { letters, port } = await mailServer();
  const { c, ctx } = use("email", mail(port, "a@x.example"), () => ({}));
  await c.publish(ctx, { ...post("Hello", [], "News"), options: { preview: "Soup <today> & tomorrow" } });
  const html = letters[0]!.data.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  expect(html).toContain('<div style="display:none;max-height:0;overflow:hidden">Soup &lt;today&gt; &amp; tomorrow');
});

test("Email: one letter per person, with a way out, and wrong addresses do not stop the rest", async () => {
  const { letters, port } = await mailServer(["gone@x.example"]);
  const { c, ctx } = use("email", mail(port, "a@x.example\ngone@x.example, B@x.example; a@x.example"), () => ({}));
  expect((await c.verify(ctx)).label).toBe("Shop · 3 people");
  const r = await c.publish(ctx, post("Hello **all**", [picture()], "News"));
  expect(letters.map((l) => l.to)).toEqual(["a@x.example", "b@x.example"]);
  expect(r.id).toBe("2 sent, 1 refused: gone@x.example");
  for (const l of letters) {
    expect(l.data).toMatch(/^List-Unsubscribe: <mailto:shop@shop\.example/m);
    expect(l.data).toMatch(/1 Main St/);
    expect(l.data).toMatch(/^Subject: News/m);
  }
  expect(letters[0]!.data).not.toContain("b@x.example");
});

test("Email: after a break, people who have the letter do not get it again", async () => {
  const { letters, port } = await mailServer([], 1);
  const state: Record<string, unknown> = {};
  const { c, ctx } = use("email", mail(port, "a@x.example b@x.example c@x.example"), () => ({}), { state });
  await expect(c.publish(ctx, post("Hi", [], "News"))).rejects.toMatchObject({ kind: "unknown", message: expect.stringContaining("while sending to b@x.example. 1 of 3 people") });
  expect(letters.map((l) => l.to)).toEqual(["a@x.example"]);
  const again = await mailServer();
  const next = use("email", mail(again.port, "a@x.example b@x.example c@x.example"), () => ({}), { state });
  await next.c.publish(next.ctx, post("Hi", [], "News"));
  expect(again.letters.map((l) => l.to)).toEqual(["b@x.example", "c@x.example"]);
});

test("Email: a mail server that is off is tried again later", async () => {
  const { c, ctx } = use("email", mail(9, "a@x.example"), () => ({}));
  await expect(c.publish(ctx, post("Hi", [], "News"))).rejects.toMatchObject({ kind: "retry" });
});

test("Email: needs consent and real addresses, and stays small", async () => {
  const { c, ctx } = use("email", { ...mail(1, "a@x.example"), consent: "" }, () => ({}));
  await expect(c.verify(ctx)).rejects.toThrow(/agreed/);
  expect(() => recipients("a@x.example, nonsense")).toThrow(/nonsense/);
  expect(() => recipients("a@x.example\r\nBcc:evil@x.example")).toThrow();
  expect(() => recipients(Array.from({ length: 101 }, (_, i) => `p${i}@x.example`).join("\n"))).toThrow(/up to 100/);
});

test("WordPress: trying again does not fill the media library with copies", async () => {
  let busy = true;
  let files = 0;
  const { c, ctx, calls } = use("wordpress", { site: "https://shop.example", user: "ann", password: "x" }, (x) => {
    const route = x.url.searchParams.get("rest_route")!;
    if (route === "/wp/v2/media") return { id: ++files, source_url: `https://shop.example/${files}.png` };
    if (route === "/wp/v2/posts") return busy ? new Response("busy", { status: 429 }) : { id: 4, link: "https://shop.example/soup" };
    return {};
  });
  await expect(c.publish(ctx, post("Text", [picture()], "Soup"))).rejects.toMatchObject({ kind: "retry" });
  busy = false;
  await c.publish(ctx, post("Text", [picture("A blue bowl")], "Soup"));
  expect(files).toBe(1);
  expect(calls.at(-1)!.json.featured_media).toBe(1);
  // Only the description is new.
  expect(calls.filter((x) => x.json?.alt_text).map((x) => x.json.alt_text)).toEqual(["A bowl", "A blue bowl"]);
  await c.publish(ctx, post("Text", [{ ...picture(), mark: "another" }], "Soup"));
  expect(files).toBe(2);
});

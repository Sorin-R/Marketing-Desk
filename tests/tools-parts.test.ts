import { expect, test, vi } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { Agent } from "../src/server/agent.ts";
import { saveSettings } from "../src/server/context.ts";
import { createPost, approvePost, getPost, listPosts } from "../src/server/posts.ts";
import { Online } from "../src/server/online.ts";
import { Publisher } from "../src/server/publisher.ts";
import { BUILDER_TOOLS } from "../src/server/tools/agent-tools.ts";
import { ToolData } from "../src/server/tools/data.ts";
import { readPackage } from "../src/server/tools/package.ts";
import { nextRun } from "../src/server/tools/schedule.ts";
import { fakeFetch, later } from "./helpers/app.ts";
import { cleverEnough, serve } from "./helpers/fake-services.ts";
import { small, withMail, workshop } from "./helpers/tools.ts";

test("schedules wait for a yes by default, run once, and skip a time that was missed", async () => {
  const { tools, ctx, keep } = await workshop();
  const { letters } = await withMail(ctx);
  saveSettings(ctx, { timezone: "Europe/Bucharest" });
  await tools.saveDraft(small({ sends: true, permissions: { email: true }, schedules: [{ action: "go", title: "Daily note", every: "day", at: "09:00" }], action: 'await app.email.test({ subject: "Report", text: "All good on " + app.today() }); return "Sent.";' }), "", "chat", false);
  keep("small");
  expect(tools.detail("small").schedules[0]).toMatchObject({ on: true, askFirst: true, sends: true, nextAt: Date.parse("2026-12-24T07:00:00Z") });
  await tools.tick();
  expect(tools.waiting()).toHaveLength(0);
  ctx.clock.now = Date.parse("2026-12-24T07:00:10Z");
  await tools.tick();
  await tools.tick();
  expect(tools.waiting()).toHaveLength(1);
  ctx.clock.now = Date.parse("2026-12-25T07:00:10Z");
  await tools.tick();
  // The older question is replaced, so they do not pile up.
  expect(tools.waiting()).toHaveLength(1);
  expect(letters).toHaveLength(0);
  tools.saveOptions("small", { schedules: { "go-0": { askFirst: false } } });
  ctx.clock.now = Date.parse("2026-12-26T07:00:10Z");
  await tools.tick();
  expect(letters).toHaveLength(1);
  ctx.clock.now = Date.parse("2026-12-27T20:00:00Z");
  await tools.tick();
  expect(letters).toHaveLength(1);
  expect(tools.runs("small")[0]).toMatchObject({ status: "failed", message: expect.stringContaining("not running") });
}, 30_000);

test("the next time of a schedule follows the clock of the business", () => {
  const at = (s: object, after: string) => new Date(nextRun({ action: "x", title: "x", every: "day", ...s }, Date.parse(after), "Europe/Bucharest")).toISOString();
  expect(at({ at: "09:00" }, "2026-12-23T06:59:00Z")).toBe("2026-12-23T07:00:00.000Z");
  expect(at({ at: "09:00" }, "2026-12-23T07:00:00Z")).toBe("2026-12-24T07:00:00.000Z");
  expect(at({ every: "week", weekday: 1 }, "2026-12-23T07:00:00Z")).toBe("2026-12-28T07:00:00.000Z");
  expect(at({ every: "month", day: 1, at: "00:30" }, "2026-12-23T07:00:00Z")).toBe("2026-12-31T22:30:00.000Z");
  expect(at({ at: "09:00" }, "2027-03-27T12:00:00Z")).toBe("2027-03-28T06:00:00.000Z");
  expect(at({ every: "hour" }, "2026-12-23T07:20:00Z")).toBe("2026-12-23T08:00:00.000Z");
});

const NEW_NETWORK = () => readPackage({
  manifest: { format: 1, id: "townsquare", name: "Town Square", description: "Post to Town Square.", kind: "connector", permissions: { web: ["api.town.example"] }, settings: [{ key: "token", label: "Token", type: "secret", required: true }], connector: { network: "townsquare", name: "Town Square", guide: ["Create a token."], limits: { text: 100, media: 1, mediaTypes: ["image/png"], mediaSize: 1_000_000 }, changes: ["edit", "remove"] } },
  code: `const auth = (app) => ({ authorization: "Bearer " + app.settings.token });
export default { connector: {
  async verify(app) { const r = await app.web({ url: "https://api.town.example/me", headers: auth(app) }); return { label: r.json.name }; },
  async publish(app, post) {
    if (post.media.length) await app.web({ url: "https://api.town.example/files", headers: auth(app), form: [{ name: "file", media: 0 }, { name: "alt", value: post.media[0].alt }] });
    const r = await app.web({ url: "https://api.town.example/posts", headers: auth(app), json: { text: post.text } });
    return { id: r.json.id, url: "https://town.example/" + r.json.id };
  },
  async edit(app, post) { await app.web({ url: "https://api.town.example/posts/" + post.id, method: "PATCH", headers: auth(app), json: { text: post.text } }); },
  async remove(app, post) { const r = await app.web({ url: "https://api.town.example/posts/" + post.id, method: "DELETE", headers: auth(app) }); return { gone: r.json.found === false }; } } };`,
  tests: `export default { async "posts"(t) {
    await t.webAnswers("https://api.town.example/me", { json: { name: "Me" } });
    await t.webAnswers("POST https://api.town.example/posts", { json: { id: 7 } });
    t.equal((await t.verify()).label, "Me");
    t.equal((await t.publish({ text: "Hi" })).url, "https://town.example/7");
    await t.webAnswers("PATCH https://api.town.example/posts/7", { json: {} });
    await t.webAnswers("DELETE https://api.town.example/posts/7", { json: { found: true } });
    await t.edit({ id: "7", text: "Hi there" });
    t.equal((await t.remove({ id: "7" })).gone, false);
  } };`,
});

test("a connector made in the chat adds a network and publishes approved posts", async () => {
  let answer: () => unknown = () => ({ id: 7 });
  const net = fakeFetch((c) => (c.url.pathname === "/me" ? { name: "Shop" } : c.url.pathname === "/files" ? {} : answer()));
  const { tools, ctx, keep } = await workshop({ fetch: net.fetch });
  expect(await tools.saveDraft(NEW_NETWORK(), "", "chat", false)).toMatchObject({ ok: true });
  await expect(connectAccount(ctx, "townsquare", { token: "abcdef" })).rejects.toThrow();
  keep("townsquare");
  const account = await connectAccount(ctx, "townsquare", { token: "abcdef" });
  expect(account).toMatchObject({ label: "Shop", limits: { text: 100 } });
  const publish = async (text: string) => {
    const p = createPost(ctx, { title: "", campaign: "", text, mediaIds: [], targets: [{ network: "townsquare", accountId: account.id }], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    await new Publisher(ctx).tick();
    return getPost(ctx, p.id).targets[0]!;
  };
  expect(await publish("Hello")).toMatchObject({ status: "sent", networkName: "Town Square", remoteUrl: "https://town.example/7" });
  expect(net.calls.at(-1)).toMatchObject({ json: { text: "Hello" } });
  expect(net.calls.at(-1)!.headers.get("authorization")).toBe("Bearer abcdef");
  // The owner can change and delete it there, because the connector says that it can.
  const online = new Online(ctx);
  const first = listPosts(ctx)[0]!;
  answer = () => ({});
  expect((await online.edit(first.id, [{ target: first.targets[0]!.id, text: "Hello again" }], false)).targets[0]).toMatchObject({ status: "sent", error: null });
  expect(net.calls.at(-1)).toMatchObject({ method: "PATCH", json: { text: "Hello again" } });
  expect((await online.remove(first.id, [first.targets[0]!.id], false)).targets[0]).toMatchObject({ status: "removed" });
  expect(net.calls.at(-1)).toMatchObject({ method: "DELETE" });
  expect(net.calls.at(-1)!.url.pathname).toBe("/posts/7");
  answer = () => new Response("", { status: 500 });
  expect(await publish("Again")).toMatchObject({ status: "unknown" });
  answer = () => new Response(JSON.stringify({ error: "Bad word abcdef" }), { status: 422 });
  const refused = await publish("Third");
  expect(refused).toMatchObject({ status: "failed" });
  expect(refused.error).not.toContain("abcdef");
  // Its tool goes away, but posts and accounts stay readable.
  expect(() => tools.remove("townsquare")).toThrow(/Disconnect/);
  tools.setStatus("townsquare", "off");
  expect(listPosts(ctx)).toHaveLength(3);
}, 30_000);

test("a recipe runs with only the tools it was given, and its posts wait for approval", async () => {
  const seen: string[][] = [];
  const clever = cleverEnough();
  const ai = await serve((req, res) => {
    if (req.json?.tools) seen.push(req.json.tools.map((t: { function: { name: string } }) => t.function.name));
    return clever(req, res);
  });
  later(() => ai.close());
  const { tools, ctx, llm, keep } = await workshop();
  llm.create({ provider: "custom", baseUrl: `${ai.url}/v1`, model: "fake-1", effort: "auto" });
  const agent = new Agent(ctx, llm);
  await tools.saveDraft(readPackage({ manifest: { format: 1, id: "monday-post", name: "Monday post", description: "Prepares one post every Monday.", kind: "recipe", permissions: { posts: true }, recipe: { instructions: "Look at last week and prepare one post for my channels." }, schedules: [{ action: "run", title: "Every Monday", every: "week", weekday: 1, at: "09:00" }] } }), "", "chat", false);
  keep("monday-post");
  ctx.clock.now = Date.parse("2026-12-28T09:00:05Z");
  await tools.tick();
  await expect.poll(() => listPosts(ctx).length, { timeout: 5000 }).toBe(1);
  await expect.poll(() => agent.list().map((c) => agent.open(c.id).busy)).toEqual([false]);
  expect(listPosts(ctx)[0]).toMatchObject({ status: "review", author: "agent" });
  expect(seen[0]!.sort()).toEqual(["create_post", "find_networks", "list_channel_settings", "list_channels", "list_posts", "read_results", "update_post"]);
  expect(agent.list()[0]!.title).toBe("Monday post");
}, 30_000);

test("two tools that are due at the same moment run once each, also when the first one takes long", async () => {
  const { tools, ctx, keep } = await workshop();
  for (const id of ["first", "second"]) {
    await tools.saveDraft(small({ id, schedules: [{ action: "go", title: "Daily note", every: "day", at: "09:00" }] }), "", "chat", false);
    keep(id);
  }
  ctx.clock.now = Date.parse("2026-12-24T09:00:10Z");
  let finish = () => {};
  const slow = new Promise<void>((r) => (finish = r));
  const ran: string[] = [];
  vi.spyOn(tools, "run").mockImplementation(async (id) => {
    ran.push(id);
    if (id === "first") await slow;
    return { state: "done", message: "ok" };
  });
  const one = tools.tick();
  // The next look comes while the first tool is still at work.
  await tools.tick();
  finish();
  await one;
  await tools.tick();
  expect(ran).toEqual(["first", "second"]);
}, 30_000);

test("a tool cannot store without an end", () => {
  const data = ToolData.copy(null, "t", "live", "seed");
  const big = { text: "a".repeat(199_000) };
  expect(() => { for (let i = 0; i < 300; i++) data.put("list", "same", big); }).toThrow(/up to 50 MB/);
  data.close();
});

test("the assistant hears what is wrong with an input that is not an object", async () => {
  const { tools, ctx, keep } = await workshop();
  await tools.saveDraft(small(), "", "chat", false);
  keep("small");
  const use = BUILDER_TOOLS.find((t) => t.name === "use_tool")!;
  for (const input of ["null", "[1]", "7"]) await expect(use.run({ tool_id: "small", action: "go", input }, ctx, undefined as never, 0)).rejects.toThrow("input must be a JSON object.");
}, 30_000);

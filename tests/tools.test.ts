import { expect, test } from "vitest";
import { Agent } from "../src/server/agent.ts";
import { all } from "../src/server/db.ts";
import type { ToolBlock } from "../src/shared/tools.ts";
import type { ChatEvent } from "../src/shared/types.ts";
import { fakeFetch, later } from "./helpers/app.ts";
import { cleverEnough, likeOpenAi, serve } from "./helpers/fake-services.ts";
import { small, withMail, workshop } from "./helpers/tools.ts";

const ask = async (r: Promise<Awaited<ReturnType<Awaited<ReturnType<typeof workshop>>["tools"]["run"]>>>) => {
  const x = await r;
  if (x.state !== "confirm") throw new Error(`Expected a question, but got: ${x.message}`);
  return x.request;
};
const table = (blocks: ToolBlock[]) => blocks.find((b) => b.type === "table") as Extract<ToolBlock, { type: "table" }>;
test.each([["custom", cleverEnough()], ["openai", likeOpenAi(cleverEnough())]])("“Add a tool to send promotions by email” in the chat becomes a working tool (%s)", async (provider, model) => {
  const ai = await serve(model);
  later(() => ai.close());
  const w = await workshop();
  const { letters } = await withMail(w.ctx);
  w.llm.create({ provider, baseUrl: `${ai.url}/v1`, apiKey: "k", model: "fake-1", effort: "auto" });
  const agent = new Agent(w.ctx, w.llm);
  const chat = agent.create().id;
  const events: ChatEvent[] = [];
  const say = (text: string) => agent.send(chat, text, (e) => events.push(e));
  await say("Add a tool to send promotions by email");
  expect(agent.open(chat).messages.at(-1)!.text).toContain("agree");
  await say("My shop mail. From a form in the shop. Yes, they agreed.");
  expect(agent.open(chat).messages.at(-1)!.text).toContain("What it may access");
  expect(w.tools.list()).toHaveLength(0);
  await say("Yes, build it");
  expect(events.filter((e) => e.type === "error")).toEqual([]);
  expect(events.find((e) => e.type === "tool" && e.name === "save_tool" && e.state === "done")).toMatchObject({ tools: ["email-promotions"] });
  expect(agent.open(chat).messages.at(-1)!.tools.at(-1)).toMatchObject({ name: "save_tool", tools: ["email-promotions"] });
  expect(w.tools.detail("email-promotions")).toMatchObject({ status: "draft", version: null, draft: 1, draftReport: { ok: true } });

  // Trying it: invented people, nothing leaves except one test letter to the owner.
  const try_ = (action: string, input = {}) => w.tools.run("email-promotions", action, input, "user", true);
  const [row] = table(await w.tools.view("email-promotions", "promotions", {}, true)).rows as { buttons: { params: { id: string } }[] }[];
  const { id } = row!.buttons[0]!.params;
  const test_ = await ask(try_("send_test", { id }));
  expect(test_.preview.effects).toMatchObject([{ kind: "email", count: 1, to: ["owner@shop.example"] }]);
  expect(letters).toHaveLength(0);
  await w.tools.decide(test_.id, true);
  expect(letters.map((l) => l.to)).toEqual(["owner@shop.example"]);
  const sent = await try_("send_promotion", { id });
  expect(sent).toMatchObject({ state: "done", outbox: [{ kind: "email", count: 3 }] });
  await w.tools.mailer.tick();
  expect(letters).toHaveLength(1);

  // Keep: it starts empty, and the assistant can use it, but not send with it.
  w.keep("email-promotions");
  expect(table(await w.tools.view("email-promotions", "contacts", {}, false)).rows).toHaveLength(0);
  await say("Add Ana from the shop to my contacts");
  expect(table(await w.tools.view("email-promotions", "contacts", {}, false)).rows).toMatchObject([{ email: "ana@shop.example" }]);
  await say("Call the button “Send it now”");
  expect(w.tools.detail("email-promotions")).toMatchObject({ status: "on", version: 1, draft: 2, newAccess: [] });
}, 40_000);

test("versions: a new one is tried beside the old one, new access needs a new yes, and going back works", async () => {
  const { tools, keep } = await workshop();
  const show = (text: string) => `return [{ type: "text", text: "${text} " + (await app.data("n").count()) }];`;
  const add = 'await app.data("n").add({ a: 1 }); return "ok";';
  await tools.saveDraft(small({ view: show("one"), action: add }), "One", "chat", false);
  await expect(tools.saveDraft(small(), "", "chat", false)).rejects.toThrow(/already a tool/);
  keep("small");
  await tools.run("small", "go", {}, "user");
  await tools.saveDraft(small({ view: show("two"), action: add, permissions: { posts: true } }), "Two", "chat", true);
  const text = async (trial: boolean) => ((await tools.view("small", "main", {}, trial))[0] as { text: string }).text;
  expect(await text(false)).toBe("one 1");
  // The trial starts with a copy of the real data, and changes only the copy.
  expect(await text(true)).toBe("two 1");
  await tools.run("small", "go", {}, "user", true);
  expect([await text(true), await text(false)]).toEqual(["two 2", "one 1"]);
  const d = tools.detail("small");
  expect(d.newAccess).toEqual(["Read your posts and their results, and prepare new ones for your approval"]);
  expect(() => tools.keep("small", 2, [])).toThrow(/access list changed/);
  expect(() => tools.keep("small", 1, d.newAccess)).toThrow(/changed in the meantime/);
  tools.keep("small", 2, d.newAccess);
  expect(await text(false)).toBe("two 1");
  tools.rollback("small", 1);
  expect(await text(false)).toBe("one 1");
  expect(tools.detail("small").versions.map((v) => [v.version, v.approved])).toEqual([[2, true], [1, true]]);
}, 30_000);

test("a tool that breaks halfway keeps none of its changes, and a page cannot change anything", async () => {
  const { tools, keep } = await workshop();
  await tools.saveDraft(small({ input: [{ key: "bad", label: "Bad", type: "checkbox" }], action: 'await app.data("n").add({ a: 1 }); if (input.bad) app.fail("Not today."); return "ok";', view: 'if (params.w) await app.data("n").clear(); return [{ type: "text", text: String(await app.data("n").count({ a: 1 })) }];' }), "", "chat", false);
  keep("small");
  await Promise.all([1, 2, 3].map(() => tools.run("small", "go", {}, "user")));
  await expect(tools.run("small", "go", { bad: true }, "user")).rejects.toThrow("Not today.");
  await expect(tools.view("small", "main", { w: 1 }, false)).rejects.toThrow(/only shows data/);
  expect(await tools.view("small", "main", {}, false)).toEqual([{ type: "text", text: "3" }]);
  expect(tools.runs("small").map((r) => r.status)).toEqual(["failed", "done", "done", "done"]);
}, 30_000);

test("a secret never reaches the tool, the screen or the log, only the approved address", async () => {
  const net = fakeFetch((c) => ({ echo: c.headers.get("authorization"), ok: true }));
  const { ctx, tools, keep } = await workshop({ fetch: net.fetch });
  await tools.saveDraft(small({
    sends: true, permissions: { web: ["api.crm.example"] }, settings: [{ key: "api_key", label: "API key", type: "secret", required: true }],
    action: 'const r = await app.web({ url: "https://api.crm.example/add", headers: { authorization: "Bearer " + app.settings.api_key, x: app.base64("me:" + app.settings.api_key) }, json: { a: 1 } }); return "Key " + app.settings.api_key + " answer " + r.text;',
    test: 'await t.settings({ api_key: "k" }); await t.webAnswers("POST https://api.crm.example/add", { json: {} }); await t.run("go"); t.excludes((await t.webRequests())[0].headers.authorization, "k ");',
  }), "", "chat", false);
  expect(tools.detail("small").draftReport).toMatchObject({ ok: true });
  keep("small");
  expect(tools.detail("small").needs).toHaveLength(1);
  tools.saveSettings("small", { api_key: "s3cret-value-123" });
  expect(tools.detail("small").settings).toEqual({ api_key: "saved" });
  const request = await ask(tools.run("small", "go", {}, "user"));
  expect(net.calls).toHaveLength(0);
  expect(request.preview).toMatchObject({ partial: true, effects: [{ kind: "web", method: "POST", host: "api.crm.example" }] });
  const done = await tools.decide(request.id, true);
  expect(net.calls[0]!.headers.get("authorization")).toBe("Bearer s3cret-value-123");
  expect(Buffer.from(net.calls[0]!.headers.get("x")!, "base64").toString()).toBe("me:s3cret-value-123");
  expect(JSON.stringify([done, tools.detail("small"), tools.runs("small"), tools.request(request.id), all(ctx.db, "SELECT * FROM audit"), all(ctx.db, "SELECT settings FROM tools")])).not.toContain("s3cret");
}, 30_000);

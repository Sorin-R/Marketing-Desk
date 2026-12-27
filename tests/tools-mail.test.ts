import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, run } from "../src/server/db.ts";
import { addOptOut, isOptedOut } from "../src/server/optouts.ts";
import { createPost, approvePost } from "../src/server/posts.ts";
import { Publisher } from "../src/server/publisher.ts";
import { unsubscribe } from "../src/server/tools/mailer.ts";
import { promotions, small, withMail, workshop } from "./helpers/tools.ts";

const ask = async (r: Promise<Awaited<ReturnType<Awaited<ReturnType<typeof workshop>>["tools"]["run"]>>>) => {
  const x = await r;
  if (x.state !== "confirm") throw new Error(`Expected a question, but got: ${x.message}`);
  return x.request;
};
const people = "ana@x.example, Ana\ndan@x.example, Dan\nmia@x.example, Mia";

/** The email tool, switched on, with three people and one draft. */
async function ready(...mail: Parameters<typeof withMail> extends [any, ...infer R] ? R : never) {
  const w = await workshop();
  const box = await withMail(w.ctx, ...mail);
  await w.tools.saveDraft(promotions(), "First version.", "chat", false);
  w.keep("email-promotions");
  const use = (action: string, input: Record<string, unknown>, source: "user" | "assistant" = "user") => w.tools.run("email-promotions", action, input, source);
  await use("import_contacts", { list: people, source: "Shop", agreed: true });
  const saved = await use("save_promotion", { subject: "Soup, {{name}}", text: "Hello {{name}}, come on Friday." });
  const id = (saved as unknown as { params: { id: string } }).params.id;
  return { ...w, ...box, use, id, view: (page: string, params = {}) => w.tools.view("email-promotions", page, params, false) };
}

test("a mailing leaves only after a yes to exactly these letters, once per person, with a way out", async () => {
  const { tools, ctx, letters, use, id, view } = await ready(["dan@x.example"]);
  const request = await ask(use("send_promotion", { id }));
  expect(request.preview.effects).toMatchObject([{ kind: "email", count: 3, subject: "Soup, Ana", text: "Hello Ana, come on Friday." }]);
  await tools.mailer.tick();
  expect(letters).toHaveLength(0);
  expect(JSON.stringify(await view("promotions"))).toContain("Draft");
  await tools.decide(request.id, true);
  await expect(tools.decide(request.id, true)).rejects.toThrow(/already decided/);
  await tools.mailer.tick();
  await tools.mailer.tick();
  expect(letters.map((l) => l.to)).toEqual(["ana@x.example", "mia@x.example"]);
  for (const l of letters) {
    expect(l.data).toMatch(/^List-Unsubscribe: <mailto:owner@shop\.example/m);
    expect(l.data).toContain("1 Main St");
  }
  expect(await view("promotion", { id })).toContainEqual({ type: "stats", items: [{ label: "Sent", value: "2" }, { label: "Waiting", value: "0" }, { label: "Not delivered", value: "1" }, { label: "Asked for no more", value: "0" }] });
  await expect(use("send_promotion", { id })).rejects.toThrow(/already sent/);
  expect(all(ctx.db, "SELECT text FROM tool_mail WHERE text != ''")).toHaveLength(0);
}, 30_000);

test("if anything changed after the question, nothing is sent", async () => {
  const { tools, letters, use, id } = await ready();
  const request = await ask(use("send_promotion", { id }));
  await use("add_contact", { email: "new@x.example", name: "New", source: "Shop", agreed: true });
  await expect(tools.decide(request.id, true)).rejects.toThrow(/something else than what you approved/);
  await tools.mailer.tick();
  expect(letters).toHaveLength(0);
  const again = await ask(use("send_promotion", { id }));
  expect(again.preview.effects).toMatchObject([{ count: 4 }]);
  await tools.decide(again.id, false);
  await tools.mailer.tick();
  expect(letters).toHaveLength(0);
}, 30_000);

test("Stop, “no more email”, the daily limit and switching off all hold letters back", async () => {
  const { tools, ctx, letters, use, id } = await ready();
  const request = await ask(use("send_promotion", { id }));
  saveSettings(ctx, { paused: true });
  await expect(tools.decide(request.id, true)).rejects.toThrow(/stopped/);
  saveSettings(ctx, { paused: false });
  tools.saveOptions("email-promotions", { dailyEmails: 1 });
  saveSettings(ctx, { paused: false });
  await tools.decide(request.id, true);
  await tools.mailer.tick();
  expect(letters.map((l) => l.to)).toEqual(["ana@x.example"]);
  await tools.mailer.tick();
  expect(letters).toHaveLength(1);
  unsubscribe(ctx, all<{ token: string }>(ctx.db, "SELECT token FROM tool_mail WHERE address = 'dan@x.example'")[0]!.token);
  expect(isOptedOut(ctx, "DAN@x.example")).toBe(true);
  tools.saveOptions("email-promotions", { dailyEmails: 100 });
  tools.setStatus("email-promotions", "off");
  await tools.mailer.tick();
  expect(letters).toHaveLength(1);
  tools.setStatus("email-promotions", "on");
  saveSettings(ctx, { paused: true });
  await tools.mailer.tick();
  expect(letters).toHaveLength(1);
  saveSettings(ctx, { paused: false });
  await tools.mailer.tick();
  expect(letters.map((l) => l.to)).toEqual(["ana@x.example", "mia@x.example"]);
}, 30_000);

test("a broken connection to the mail server never sends a letter twice", async () => {
  const { tools, ctx, letters, use, id } = await ready([], 1);
  await tools.decide((await ask(use("send_promotion", { id }))).id, true);
  await tools.mailer.tick();
  ctx.clock.now += 86_400_000;
  await tools.mailer.tick();
  await tools.mailer.tick();
  const rows = all<{ address: string; status: string }>(ctx.db, "SELECT address, status FROM tool_mail ORDER BY id");
  expect(letters.map((l) => l.to)).toEqual(["ana@x.example"]);
  expect(rows.map((r) => r.status)).toEqual(["sent", "unknown", "unknown"]);
}, 30_000);

test("the assistant can prepare a mailing, but only the owner can send it", async () => {
  const { tools, letters, use, id } = await ready();
  const request = await ask(use("send_promotion", { id }, "assistant"));
  expect(tools.waiting().map((r) => r.id)).toEqual([request.id]);
  await tools.mailer.tick();
  expect(letters).toHaveLength(0);
  await tools.decide(request.id, true);
  await tools.mailer.tick();
  expect(letters).toHaveLength(3);
}, 30_000);

test("who said stop is left out of the normal email channel too", async () => {
  const { ctx } = await workshop();
  const { letters, port } = await withMail(ctx);
  const account = await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(port), from: "owner@shop.example", fromName: "Shop", address: "1 Main St", recipients: "a@x.example b@x.example", consent: true });
  addOptOut(ctx, "A@x.example", "owner");
  const p = createPost(ctx, { title: "News", campaign: "", text: "Hi", mediaIds: [], targets: [{ network: "email", accountId: account.id }], scheduledLocal: null }, "user", true);
  approvePost(ctx, p.id);
  await new Publisher(ctx).tick();
  expect(letters.map((l) => l.to)).toEqual(["b@x.example"]);
}, 20_000);

test("the way out in a letter works also after the tool was deleted", async () => {
  const { tools, ctx, keep } = await workshop({ env: { APP_MODE: "server", TRUST_PROXY: "1", PUBLIC_URL: "https://desk.example.com" } });
  await tools.saveDraft(small(), "", "chat", false);
  keep("small");
  for (const [who, status] of [["ana", "sent"], ["dan", "waiting"]] as const) run(ctx.db, "INSERT INTO tool_mail (tool_id, space, campaign, address, name, subject, text, token, status, created_at) VALUES ('small', 'live', 'c', ?, '', 'Soup', '', ?, ?, 0)", `${who}@x.example`, `token-${who}`, status);
  tools.remove("small");
  unsubscribe(ctx, "token-ana");
  unsubscribe(ctx, "token-dan");
  expect([isOptedOut(ctx, "ana@x.example"), isOptedOut(ctx, "dan@x.example")]).toEqual([true, false]);
}, 30_000);

import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveBrain } from "../src/server/brain.ts";
import { contactFromTalk, getContact } from "../src/server/contacts.ts";
import { all, one, run } from "../src/server/db.ts";
import { Inbox } from "../src/server/inbox.ts";
import { Llm } from "../src/server/llm/service.ts";
import { Regulars } from "../src/server/regulars.ts";
import { EMPTY_BRAIN } from "../src/shared/types.ts";
import { later, testApp } from "./helpers/app.ts";
import { type FakeComment, pageKey } from "./helpers/fake-meta.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";
import { fakeThreads } from "./helpers/fake-threads.ts";
import { site } from "./helpers/site.ts";

const DAY = 86_400_000;

/** A Facebook Page with three posts. Ana wrote under two of them, three times in all. */
async function world() {
  let net!: ReturnType<typeof fakeThreads>;
  const ctx = testApp({ fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch });
  net = fakeThreads(() => ctx.clock.now);
  const meta = net.facebook, at = (ago: number) => new Date(ctx.clock.now - ago * 3_600_000).toISOString().replace(".000Z", "+0000");
  for (const [id, message, ago] of [["111_1", "Pumpkin soup today", 60], ["111_2", "New bread", 40], ["111_3", "Closed on Friday", 20]] as const) meta.facebook.unshift({ id, message, photos: [], at: at(ago) });
  const say = (id: string, post: string, from: string, text: string, ago: number, more: Partial<FakeComment> = {}) => void meta.comments.push({ id, post, from, text, at: at(ago), ...more });
  say("1_1", "111_1", "Ana", "The best soup in town", 50);
  say("1_2", "111_1", "Ana", "I come back tomorrow", 45);
  say("2_1", "111_2", "Ana", "Which flour is it? Write to ana@x.example", 30);
  say("1_3", "111_1", "Ben", "Nice", 50);
  say("1_4", "111_1", "Ben", "Very nice", 49);
  say("1_5", "111_1", "Ben", "Nicest", 48);
  const account = (await connectAccount(ctx, "facebook", { page: "111", token: pageKey("111") })).id;
  const llm = new Llm(ctx), inbox = new Inbox(ctx, llm), regulars = new Regulars(ctx, llm, inbox);
  later(() => inbox.stop());
  const round = async () => { ctx.clock.now += 16 * 60_000; await inbox.tick(); };
  await inbox.tick();
  return { ctx, meta, say, account, llm, inbox, regulars, round };
}

test("a regular wrote three times under two posts, and one loud conversation is not enough", async () => {
  const { ctx, regulars, inbox } = await world();
  const v = regulars.view();
  expect(v).toMatchObject({ people: 2, hidden: 0, channels: true, hasAi: false });
  expect(v.list).toMatchObject([{ author: "Ana", networkName: "Facebook", sure: false, comments: 3, posts: 2, unhappy: false, waiting: true, contact: null, thankedLocal: null, last: { text: expect.stringContaining("Which flour"), post: "New bread" } }]);
  // The Inbox shows the same.
  expect(inbox.view({ show: "all", limit: 20 }).talks.map((t) => [t.comments[0]!.author, t.regular]).sort()).toEqual([["Ana", 3], ["Ana", 3], ["Ana", 3], ["Ben", null], ["Ben", null], ["Ben", null]]);
  // Advertising does not count, and neither does what is older than 90 days.
  run(ctx.db, "UPDATE talks SET kind = 'spam' WHERE id = ?", v.list[0]!.talk!);
  expect(regulars.view().list).toEqual([]);
  run(ctx.db, "UPDATE talks SET kind = 'problem'");
  expect(regulars.view().list).toMatchObject([{ author: "Ana", unhappy: true }]);
  ctx.clock.now += 91 * DAY;
  expect(regulars.view()).toMatchObject({ list: [], people: 0 });
});

test("reviews make nobody a regular", async () => {
  const { ctx, regulars } = await world();
  run(ctx.db, "UPDATE accounts SET network = 'google-business'");
  expect(regulars.view()).toMatchObject({ list: [], people: 0, channels: false });
  expect(() => regulars.thanked("google-business", "Ana")).toThrow(/no longer on the list/);
});

test("the thank-you goes out as an answer, and only then counts", async () => {
  const { ctx, meta, regulars, inbox } = await world();
  const [ana] = regulars.view().list;
  await expect(regulars.thank("facebook", "Ben", ana!.talk!, "Thank you")).rejects.toThrow(/Somebody else wrote/);
  const sent = await regulars.thank("facebook", "Ana", ana!.talk!, "Thank you for being here so often, Ana!");
  expect(sent.failed).toBeNull();
  expect(meta.comments.at(-1)).toMatchObject({ from: "", text: "Thank you for being here so often, Ana!", parent: "2_1" });
  expect(regulars.view().list).toMatchObject([{ author: "Ana", thankedLocal: expect.stringMatching(/^2026-12-23/), waiting: false }]);
  expect(all(ctx.db, "SELECT action, detail FROM audit WHERE action LIKE 'regular%'")).toEqual([{ action: "regular.thanked", detail: '{"network":"facebook"}' }]);
  expect(inbox.count().waiting).toBe(5);
  // After 90 days, it is time for a new one, and who is gone is forgotten.
  ctx.clock.now += 91 * DAY;
  run(ctx.db, "DELETE FROM comments");
  regulars.view();
  expect(all(ctx.db, "SELECT * FROM regulars")).toEqual([]);
});

test("an answer that was not sent is no thank-you", async () => {
  const { ctx, meta, regulars } = await world();
  meta.comments.splice(meta.comments.findIndex((c) => c.id === "2_1"), 1);
  const after = await regulars.thank("facebook", "Ana", regulars.view().list[0]!.talk!, "Thank you!").then((t) => t.failed !== null, () => true);
  expect(after).toBe(true);
  expect(one(ctx.db, "SELECT * FROM regulars")).toBeUndefined();
});

test("somebody can be taken off the list, thanked in another way, and saved as a contact with a group", async () => {
  const { ctx, regulars } = await world();
  const { talk } = regulars.view().list[0]!;
  regulars.thanked("facebook", "Ana");
  expect(regulars.view().list[0]!.thankedLocal).not.toBeNull();
  regulars.hide("facebook", "Ana");
  expect(regulars.view()).toMatchObject({ list: [], hidden: 1 });
  regulars.showAll();
  expect(regulars.view()).toMatchObject({ list: [{ author: "Ana", thankedLocal: expect.any(String) }], hidden: 0 });
  const c = contactFromTalk(ctx, talk!, null, "Regulars");
  expect(getContact(ctx, c.id)).toMatchObject({ name: "Ana", groups: ["From the Inbox", "Regulars"], agreedLocal: null });
  expect(regulars.view().list[0]!.contact).toMatchObject({ id: c.id, sure: true });
});

test("the AI suggests words, but learns neither the name nor the address", async () => {
  const { ctx, llm, regulars } = await world();
  const asked: string[] = [];
  const server = await serve(likeOpenAi((req, res) => {
    asked.push(JSON.stringify(req.json.messages));
    return streamAnswer(res, { text: JSON.stringify({ text: "Rye and wheat. Lovely that you are here so often. We have 40 kinds." }) });
  }));
  later(server.close);
  llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  saveBrain(ctx, { ...EMPTY_BRAIN, name: "Corner Kitchen", summary: "A soup shop." });
  const s = await regulars.suggest("facebook", "Ana");
  expect(s).toMatchObject({ text: expect.stringContaining("Rye and wheat"), verify: ["40"], cost: expect.any(Number) });
  expect(asked[0]).toContain("Which flour is it?");
  expect(asked[0]).not.toMatch(/Ana|ana@x/);
  // Nothing went out.
  expect(regulars.view().list[0]!.thankedLocal).toBeNull();
});

test("the addresses for the page", async () => {
  const { call, login } = site();
  expect((await call("GET", "/api/regulars")).status).toBe(401);
  await login();
  expect((await call("GET", "/api/regulars")).json).toEqual({ list: [], hidden: 0, people: 0, channels: false, hasAi: false });
  expect((await call("POST", "/api/regulars/hide", { network: "facebook", author: "Nobody" })).status).toBe(404);
  expect((await call("GET", "/api/inbox/99")).status).toBe(404);
});

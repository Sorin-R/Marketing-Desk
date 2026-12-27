import { expect, test } from "vitest";
import { accountCredentials, connectAccount, connectorCtx, getAccount, listAccounts } from "../src/server/accounts.ts";
import { connector } from "../src/server/connectors/index.ts";
import type { ConnectorCtx } from "../src/server/connectors/types.ts";
import { all, one } from "../src/server/db.ts";
import { Inbox } from "../src/server/inbox.ts";
import { Llm } from "../src/server/llm/service.ts";
import { SignIns } from "../src/server/signin.ts";
import type { Show } from "../src/shared/inbox.ts";
import { BUSINESS_SCOPE } from "../src/shared/signin.ts";
import { later, testApp } from "./helpers/app.ts";
import { type FakeGoogle, fakeGoogle, GOOGLE_APP, PLACE } from "./helpers/fake-google.ts";
import { inboxAnswer, inboxMaterial, likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";
import { file } from "./helpers/signin.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

async function world(o: { connect?: boolean } = {}) {
  let google!: FakeGoogle;
  const ctx = testApp({ fetch: ((...a: Parameters<typeof fetch>) => google.fetch(...a)) as typeof fetch });
  google = fakeGoogle(() => ctx.clock.now);
  const signIns = new SignIns(ctx);
  const visit = async () => {
    const { ticket, address } = signIns.start("google-business", { ...GOOGLE_APP });
    await signIns.returned("google-business", new URLSearchParams({ state: new URL(address).searchParams.get("state")!, code: "good-code" }));
    return { ticket, address: new URL(address), view: signIns.look(ticket) };
  };
  const connect = async () => {
    const { ticket, view } = await visit();
    if (view.stage !== "asking") throw new Error(view.error ?? view.stage);
    return (await signIns.answer(ticket, { place: PLACE })).account!;
  };
  const llm = new Llm(ctx);
  const inbox = new Inbox(ctx, llm);
  later(() => inbox.stop());
  const view = (show: Show = "waiting") => inbox.view({ show, limit: 300 });
  /** Sends an answer, and shows the conversation afterwards. */
  const answer = async (id: number, text: string) => { await inbox.answer(id, text); return view("all").talks.find((t) => t.id === id)!; };
  const round = async (minutes = 16) => { ctx.clock.now += minutes * MINUTE; await inbox.tick(); };
  const c = connector(ctx, "google-business")!;
  const account = o.connect === false ? null : await connect();
  const cx = (extra: Partial<ConnectorCtx> = {}) => connectorCtx(ctx, c, accountCredentials(ctx, account!.id), { sleep: async () => {}, webAddress: async () => "https://scontent.example/soup.png", ...extra });
  const write = (id: string, who: string, stars: number, text: string | undefined, daysAgo: number) => void google.reviews.push({ id, who, stars, text, at: ctx.clock.now - daysAgo * DAY });
  return { ctx, google, llm, signIns, visit, connect, inbox, answer, view, round, c, cx, account, write };
}

test("sign-in: Google's page, the choice of the business, and the account", async () => {
  const w = await world({ connect: false });
  const { ticket, address, view } = await w.visit();
  expect(address.searchParams.get("scope")).toBe(BUSINESS_SCOPE);
  expect(view).toMatchObject({ stage: "asking", who: "Corner Kitchen Group" });
  // The one that is in both groups stands there once.
  expect(view.fields).toMatchObject([{ key: "place", options: [{ value: PLACE, label: "Corner Kitchen, 1 Soup Street, London" }, { value: "accounts/11/locations/23", label: "Corner Bakery" }] }]);
  expect((await w.signIns.answer(ticket, { place: PLACE })).account).toMatchObject({ network: "google-business", label: "Corner Kitchen", status: "ok", note: null });
  // Pictures go over the Facebook Page, which is not there.
  expect(getAccount(w.ctx, listAccounts(w.ctx)[0]!.id)!.limits.noMedia).toMatch(/connect your Facebook Page too/);
  // The same place again changes the account, another one becomes a second channel.
  await w.connect();
  const again = await w.visit();
  await w.signIns.answer(again.ticket, { place: "accounts/11/locations/23" });
  expect(listAccounts(w.ctx).map((a) => a.label)).toEqual(["Corner Kitchen", "Corner Bakery"]);
  await w.round();
  expect(w.view("all").channels.map((c) => [c.label, c.note])).toEqual([["Corner Kitchen", null], ["Corner Bakery", null]]);
});

test("what is missing at Google is said in words that help", async () => {
  const w = await world({ connect: false });
  w.google.approved = false;
  expect((await w.visit()).view).toMatchObject({ stage: "failed", error: expect.stringMatching(/has not given your project permission yet/) });
  w.google.approved = true;
  w.google.off = "mybusinessbusinessinformation.googleapis.com";
  expect((await w.visit()).view.error).toMatch(/^The My Business Business Information API is not switched on/);
  w.google.off = "";
  w.google.places = false;
  expect((await w.visit()).view.error).toMatch(/looks after no business profile/);
  w.google.places = true;
  // The first service is the one that only a permitted project can switch on.
  w.google.off = "mybusiness.googleapis.com";
  await expect(w.connect()).rejects.toThrow(/Google My Business API is not switched on/);
  w.google.off = "";
  w.google.verified = false;
  expect((await w.connect()).note).toMatch(/has to be verified first\. Google said: The location is not verified\./);
});

test("reviews wait in the Inbox, and an answer goes under the right one", async () => {
  const w = await world();
  w.write("a", "Ana", 5, "Best soup in town", 1);
  w.write("b", "", 2, undefined, 40);
  w.write("c", "Ben", 1, "Cold soup", 200);
  w.write("d", "Eve", 4, "Long ago", 500);
  await w.round();
  const { talks, channels, counts } = w.view("all");
  expect(channels).toMatchObject([{ networkName: "Google Business Profile", cannotRead: null, cannotAnswer: null, unsure: [] }]);
  expect(talks.map((t) => [t.review, t.comments[0]!.author, t.comments[0]!.text])).toEqual([
    [true, "Ana", "★★★★★ 5 of 5 stars\nBest soup in town"], [true, "", "★★☆☆☆ 2 of 5 stars"], [true, "Ben", "★☆☆☆☆ 1 of 5 stars\nCold soup"],
  ]);
  // What was there long before the Inbox waits for nobody.
  expect(counts).toEqual({ waiting: 2, done: 1, all: 3 });
  expect(talks[0]!.post).toMatchObject({ text: "Corner Kitchen", url: "https://maps.google.com/maps?cid=1" });

  const ana = talks[0]!;
  const answered = await w.answer(ana.id, "Thank you, Ana. See you soon.");
  expect(answered).toMatchObject({ failed: null, waiting: false });
  expect(w.google.reviews[0]!.reply).toMatchObject({ text: "Thank you, Ana. See you soon." });
  await w.round();
  expect(w.view().talks.map((t) => t.comments[0]!.text)).toEqual(["★★☆☆☆ 2 of 5 stars"]);

  // There is one answer. The next one takes its place, here at once and at Google.
  expect((await w.answer(ana.id, "Thank you, Ana!")).comments.filter((c) => c.own).map((c) => c.text)).toEqual(["Thank you, Ana!"]);
  expect(w.google.reviews[0]!.reply!.text).toBe("Thank you, Ana!");

  // A review that changes afterwards waits again.
  Object.assign(w.google.reviews[0]!, { stars: 1, text: "Not any more", changed: w.ctx.clock.now + 5 * MINUTE });
  await w.round();
  expect(w.view().talks[0]!.comments.map((c) => c.text)).toEqual(["Thank you, Ana!", "★☆☆☆☆ 1 of 5 stars\nNot any more"]);
});

test("an answer that Google refuses is shown as not visible, and the review waits again", async () => {
  const w = await world();
  w.write("a", "Ana", 5, "Good", 1);
  await w.round();
  const { id } = w.view().talks[0]!;
  await w.inbox.answer(id, "Book now and get 20 % off");
  expect(w.view().talks).toEqual([]);
  // Google decides later.
  Object.assign(w.google.reviews[0]!.reply!, { state: "REJECTED", rule: "ADVERTISING_AND_SOLICITATION" });
  await w.round();
  const [t] = w.view().talks;
  expect(t!.comments.find((c) => c.own)!.refused).toBe("Google does not show this answer, because of this rule: advertising and solicitation. Write it in other words and send it again.");
  // Some reasons have nothing to do with the words.
  for (const [rule, said] of [["LOCATION_SUSPENDED", /wrong with the profile or the account: location suspended\. Look at/], ["GENERIC_VIOLATION", /^Google does not show this answer\. Write/]] as const) {
    w.google.reviews[0]!.reply!.rule = rule;
    await w.round();
    expect(w.view().talks[0]!.comments.find((c) => c.own)!.refused).toMatch(said);
  }
  // The new answer clears the old no.
  expect((await w.answer(id, "Thank you, Ana")).comments.find((c) => c.own)!.refused).toBeNull();
  expect(w.view().talks).toEqual([]);

  w.google.replyState = "REJECTED";
  expect((await w.answer(id, "Once more")).failed).toMatchObject({ error: expect.stringMatching(/^Google does not show this answer/), unsure: false });
});

test("many reviews come in parts, a deleted one disappears, and one that is gone cannot be answered", async () => {
  const w = await world();
  w.google.part = 3;
  for (let i = 0; i < 20; i++) w.write(`r${i}`, `Guest ${i}`, 3, `Review ${i}`, 1 + i / 10);
  await w.round();
  // Four parts are enough.
  expect(w.view("all").counts.all).toBe(12);
  w.google.reviews.shift();
  const first = w.view("all").talks.find((t) => t.comments[0]!.author === "Guest 0")!;
  await expect(w.inbox.answer(first.id, "Thanks")).rejects.toThrow("This review is no longer on Google Business Profile.");
  w.google.part = 50;
  w.google.reviews.length = 2;
  await w.round();
  expect(w.view("all").talks.map((t) => t.comments[0]!.author)).toEqual(["Guest 1", "Guest 2"]);
});

test("reviews stay new, and what was not read for 30 days is deleted", async () => {
  const w = await world();
  w.write("a", "Ana", 5, "Good", 1);
  await w.round();
  // Longer than comments are kept, but read again all the time.
  for (let day = 0; day < 100; day += 20) await w.round(20 * 24 * 60);
  expect(w.view("all").counts.all).toBe(1);
  w.google.onRequest = () => new Response("", { status: 503 });
  await w.round(29 * 24 * 60);
  expect(w.view("all").counts.all).toBe(1);
  await w.round(2 * 24 * 60);
  expect(w.view("all").counts.all).toBe(0);
  expect(all(w.ctx.db, "SELECT id FROM comments")).toEqual([]);
});

test("while Google has not said yes, the Inbox says what is missing, and it comes back by itself", async () => {
  const w = await world();
  w.write("a", "Ana", 5, "Good", 1);
  w.google.approved = false;
  await w.round();
  expect(w.view().channels[0]!.note).toMatch(/has not given your project permission yet/);
  w.google.approved = true;
  for (let i = 0; i < 6 && !w.view("all").counts.all; i++) await w.round(60);
  expect(w.view()).toMatchObject({ counts: { waiting: 1 }, channels: [{ note: null }] });
});

test("posts: words, link button and picture, then change and delete", async () => {
  const w = await world();
  const { c, cx, google } = w;
  const sent = await c.publish(cx(), { title: "", text: "New soup! See https://corner.example/soup.", media: [file()] });
  expect(google.posts[0]).toMatchObject({ summary: "New soup! See https://corner.example/soup.", topicType: "STANDARD", callToAction: { actionType: "LEARN_MORE", url: "https://corner.example/soup" }, media: [{ mediaFormat: "PHOTO", sourceUrl: "https://scontent.example/soup.png" }] });
  expect(sent).toEqual({ id: `${PLACE}/localPosts/900`, url: "https://local.google.com/place?use=posts&lpsid=900" });
  const post = { id: sent.id!, title: "", text: "", media: 1, sentAt: 0 };
  expect(await c.edit!(cx(), post, { title: "", text: "Sold out" })).toBe("done");
  expect(google.posts[0]).toMatchObject({ summary: "Sold out" });
  expect(google.posts[0]!.callToAction).toBeUndefined();
  expect(google.posts[0]!.media).toHaveLength(1);
  expect(await c.remove!(cx(), post)).toBe("done");
  expect(await c.remove!(cx(), post)).toBe("gone");
  expect(await c.edit!(cx(), post, { title: "", text: "x" })).toBe("gone");

  google.postState = "REJECTED";
  await expect(c.publish(cx(), { title: "", text: "Call 020 7946 0000", media: [] })).rejects.toMatchObject({ kind: "fatal", message: expect.stringMatching(/against its rules for posts/) });
  // A lost answer may have made a post, so nothing is sent twice.
  google.postState = "LIVE";
  google.onRequest = (m) => (m === "POST" ? "drop" : undefined);
  await expect(c.publish(cx(), { title: "", text: "Hello", media: [] })).rejects.toMatchObject({ kind: "unknown" });
  google.onRequest = (m) => (m === "POST" ? new Response("", { status: 503 }) : undefined);
  await expect(c.publish(cx(), { title: "", text: "Hello", media: [] })).rejects.toMatchObject({ kind: "unknown" });
});

test("an event, an offer, and other buttons", async () => {
  const { c, cx, google } = await world();
  const say = (options: Record<string, string>, text = "Soup day, see https://corner.example") => c.publish(cx(), { title: "", text, media: [], options });
  await say({ as: "EVENT", title: "Soup day", from: "2027-01-09T10:00", to: "2027-01-09T16:30", button: "BOOK", link: "https://corner.example/book" });
  expect(google.posts[0]).toMatchObject({
    topicType: "EVENT", callToAction: { actionType: "BOOK", url: "https://corner.example/book" },
    event: { title: "Soup day", schedule: { startDate: { year: 2027, month: 1, day: 9 }, startTime: { hours: 10, minutes: 0 }, endDate: { year: 2027, month: 1, day: 9 }, endTime: { hours: 16, minutes: 30 } } },
  });
  await say({ as: "OFFER", title: "Two for one", from: "2027-01-09T10:00", to: "2027-01-16T10:00", coupon: "SOUP2", terms: "Once per person" });
  expect(google.posts[1]).toMatchObject({ topicType: "OFFER", event: { title: "Two for one" }, offer: { couponCode: "SOUP2", termsConditions: "Once per person" } });
  expect(google.posts[1]!.callToAction).toBeUndefined();
  await say({ button: "CALL" });
  expect(google.posts[2]!.callToAction).toEqual({ actionType: "CALL" });
  await say({ button: "none" });
  expect(google.posts[3]!.callToAction).toBeUndefined();
  // A button that is wanted needs somewhere to go.
  await say({ button: "ORDER" }, "Soup");
  expect(google.posts[4]!.callToAction).toBeUndefined();
});

test("a sign-in that ended says so, and no key appears in a message", async () => {
  const w = await world();
  w.google.onRequest = (_, url) => (url.host === "mybusiness.googleapis.com" ? Response.json({ error: { code: 403, message: "The caller ya29.invented does not have permission" } }, { status: 403 }) : undefined);
  await expect(w.c.publish(w.cx(), { title: "", text: "Hello", media: [] })).rejects.toMatchObject({ message: "Google does not allow this. The account that you signed in with has to be an owner or a manager of the business profile. Google said: The caller [hidden] does not have permission." });
  w.google.onRequest = () => Response.json({ error: { code: 401, message: "no" } }, { status: 401 });
  await expect(w.c.publish(w.cx(), { title: "", text: "Hello", media: [] })).rejects.toMatchObject({ login: true });
  await expect(connectAccount(w.ctx, "google-business", { ...GOOGLE_APP })).rejects.toThrow();
  expect(one<{ n: number }>(w.ctx.db, "SELECT count(*) AS n FROM accounts")!.n).toBe(1);
});

test("the AI knows that it answers a review, who refused an answer and why, but no names", async () => {
  const w = await world();
  const asked: { system: string; text: string }[] = [];
  const server = await serve(likeOpenAi((req, res) => {
    const text = String(req.json?.messages?.at(-1)?.content ?? "");
    asked.push({ system: String(req.json?.messages?.[0]?.content ?? ""), text });
    return streamAnswer(res, { text: JSON.stringify(inboxAnswer(text)) });
  }));
  later(server.close);
  w.llm.create({ provider: "custom", baseUrl: `${server.url}/v1`, model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  w.write("a", "Ana Lopes", 5, "Great soup", 1);
  w.google.reviews[0]!.reply = { text: "Get 20 % off", at: w.ctx.clock.now, state: "REJECTED", rule: "ADVERTISING_AND_SOLICITATION" };
  await w.round();
  await w.inbox.sort();
  expect(w.view().talks[0]!.suggestion).not.toBe("");
  expect(inboxMaterial(asked[0]!.text)).toMatchObject([{ post: "(a review of the business, not a comment)", longest_answer: 1_000, conversation: [{ from: "person 1", text: "★★★★★ 5 of 5 stars\nGreat soup" }, { from: "the business", nobody_sees_it: expect.stringMatching(/advertising and solicitation/) }] }]);
  expect(asked[0]!.text).not.toContain("Lopes");
  expect(asked[0]!.system).toMatch(/Never offer anything in return for a review/);
});

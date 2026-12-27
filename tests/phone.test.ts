import { expect, test } from "vitest";
import { connectAccount } from "../src/server/accounts.ts";
import { saveSettings } from "../src/server/context.ts";
import { all, one, run } from "../src/server/db.ts";
import { addCover, addMedia, addPaper, copyMedia } from "../src/server/media.ts";
import { approvePost, createPost, decideTarget, deletePost, getPost, type PostInput, updatePost, withdrawPost } from "../src/server/posts.ts";
import { PNG } from "./helpers/app.ts";
import { MP4 } from "./helpers/signin.ts";
import { site } from "./helpers/site.ts";
import { FakeTelegram, OWNER, type Sent, STRANGER, TOKEN } from "./helpers/telegram.ts";

const jpeg = (width: number, height: number, mark = 0) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, mark, 0, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 0xff, 0xd9]);
const JPEG = jpeg(1080, 1920);

const HOOK = "https://discord.com/api/webhooks/1/secret-hook";
const MINUTE = 60_000;

/** The app with one channel, and a pretend Telegram. It is noon on Wednesday, 23 December 2026. */
async function desk() {
  const tg = new FakeTelegram();
  const discord = { posts: [] as string[], fail: 0 };
  const s = site({}, (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.host === "api.telegram.org") return tg.fetch(url, init);
    if ((init?.method ?? "GET") === "GET") return Response.json({ name: "Shop", guild_id: "g" });
    if (discord.fail) return new Response("{}", { status: discord.fail });
    discord.posts.push(String(init?.body));
    return Response.json({ id: `m${discord.posts.length}`, channel_id: "c" });
  }) as typeof fetch);
  await s.login();
  const { ctx, phone } = s;
  saveSettings(ctx, { timezone: "Europe/London" });
  const account = await connectAccount(ctx, "discord", { webhook: HOOK });
  const input = (more: Partial<PostInput> = {}): PostInput => ({ title: "", campaign: "", text: "Fresh soup today", mediaIds: [], targets: [{ network: "discord", accountId: account.id }], scheduledLocal: "2026-12-24T16:00", ...more });
  const post = (more: Partial<PostInput> = {}) => createPost(ctx, input(more), "agent", true).id;
  const hear = () => phone.hear(0);
  /** Enough time that a post counts as ready. */
  const settle = async (ms = 6 * MINUTE) => {
    ctx.clock.now += ms;
    await phone.tick();
  };
  const code = async (): Promise<string> => (await s.call("POST", "/api/phone", { token: TOKEN })).json.code.code;
  const pair = async () => {
    tg.write(`/start ${(await code()).replace("-", "")}`);
    await hear();
    tg.messages.length = tg.answers.length = 0;
  };
  const press = async (button: string, message?: Sent, from?: { id: number }) => {
    tg.press(button, message, from);
    await hear();
    await phone.idle();
  };
  return { ...s, tg, discord, account, input, post, hear, settle, code, pair, press };
}

test("the phone is connected with a code that only the owner sees, and strangers get nowhere", async () => {
  const { ctx, app, call, tg, hear, code } = await desk();
  expect((await call("GET", "/api/phone")).json).toMatchObject({ bot: null, person: null, code: null });
  expect((await app.request("http://localhost:4600/api/phone", { headers: { host: "localhost:4600" } })).status).toBe(401);
  expect((await call("POST", "/api/phone", { token: "hello" })).json.error).toMatch(/BotFather/);
  expect((await call("POST", "/api/phone", { token: "123456789:another-invented-key-of-a-bot-xxxxx" })).json.error).toMatch(/does not know this key/);
  tg.hook = "https://elsewhere.example/hook";
  expect((await call("POST", "/api/phone", { token: TOKEN })).status).toBe(409);
  tg.hook = "";

  const first = await code();
  expect(await hear()).toBe(true);
  tg.write("/start");
  tg.write("/start ABCDE-FGHJK", STRANGER);
  tg.write(first, OWNER, { id: -100, type: "group" });
  await hear();
  expect((await call("GET", "/api/phone")).json.person).toBeNull();
  expect(tg.messages.map((m) => m.chat)).toEqual([OWNER.id, STRANGER.id]);
  expect(tg.last.text).toMatch(/send me the code/);

  // A code is worth nothing after a quarter of an hour. Nobody listens any more then.
  ctx.clock.now += 16 * MINUTE;
  tg.write(first);
  expect(await hear()).toBe(false);
  expect((await call("GET", "/api/phone")).json).toMatchObject({ bot: "ana_desk_bot", code: null });
  const second = (await call("POST", "/api/phone/code")).json.code;
  expect(second.link).toBe(`https://t.me/ana_desk_bot?start=${second.code.replace("-", "")}`);
  await hear();
  expect((await call("GET", "/api/phone")).json.person).toBeNull();
  tg.write(second.code.toLowerCase());
  await hear();
  expect((await call("GET", "/api/phone")).json).toMatchObject({ person: { name: "Ana, @ana_pop" }, code: null, problem: null });

  // One person is enough. The same code does nothing for the next one, and gets no answer.
  tg.messages.length = 0;
  tg.write(second.code, STRANGER);
  await hear();
  expect(tg.messages).toEqual([]);
  expect((await call("POST", "/api/phone", { token: TOKEN })).status).toBe(409);
  expect((await call("POST", "/api/phone/code")).status).toBe(409);

  // The key is locked in the database, and no screen shows it.
  expect(one<{ token: string }>(ctx.db, "SELECT token FROM phone")!.token).not.toContain("invented");
  expect(JSON.stringify([(await call("GET", "/api/phone")).json, (await call("GET", "/api/activity")).json, (await call("GET", "/api/state")).json])).not.toContain("invented-key");
});

test("a waiting post comes to the phone, and Approve does the same as in the app", async () => {
  const { ctx, call, tg, publisher, discord, post, settle, pair, press } = await desk();
  await pair();
  const picture = await addMedia(ctx, "soup.png", PNG, { alt: "A bowl of soup" });
  const id = post({ mediaIds: [picture.id] });
  // Somebody may still be working on it.
  await settle(MINUTE);
  expect(tg.messages).toEqual([]);
  await settle();
  expect(tg.messages.map((m) => m.files)).toEqual([["soup.png"], []]);
  for (const part of ["Thursday 24 December, 16:00", "Discord", "Fresh soup today", "A bowl of soup"]) expect(tg.last.text).toContain(part);
  expect(tg.last).toMatchObject({ chat: OWNER.id, silent: false, buttons: [{ text: "Approve" }, { text: "Not now" }] });
  await settle();
  expect(tg.messages).toHaveLength(2);

  // Only the owner's own finger counts, even if somebody else could reach the button.
  await press("Approve", tg.last, STRANGER);
  expect(getPost(ctx, id).status).toBe("review");
  expect(tg.answers).toEqual([]);

  await press("Not now");
  expect(getPost(ctx, id).status).toBe("review");
  expect(tg.last.text).toMatch(/It waits in the app/);
  await settle();
  expect(tg.messages).toHaveLength(2);

  await press("Approve");
  expect(getPost(ctx, id)).toMatchObject({ status: "approved", targets: [{ status: "queued" }] });
  expect(tg.last.text).toMatch(/Approved\. It goes out on Thursday 24 December, 16:00\.$/);
  expect(tg.last.text).not.toContain("Not now.");
  expect((await call("GET", "/api/activity")).json[0]).toMatchObject({ actor: "phone", action: "post.approved" });

  // As long as it is not out, it can be taken back.
  await press("Take it back");
  expect(getPost(ctx, id).status).toBe("review");
  await press("Approve");
  expect(discord.posts).toHaveLength(0);
  ctx.clock.now = Date.parse("2026-12-24T16:00:05Z");
  await publisher.tick();
  await settle(0);
  expect(discord.posts).toHaveLength(1);
  expect(tg.messages[1]!.buttons).toEqual([]);
  expect(tg.last).toMatchObject({ silent: true, buttons: [] });
  expect(tg.last.text).toMatch(/^Online now/);
  await settle();
  expect(tg.messages).toHaveLength(3);
});

test("only what the message showed can be approved", async () => {
  const { ctx, account, tg, input, post, settle, pair, press } = await desk();
  await pair();
  const picture = await addMedia(ctx, "soup.png", PNG);
  const id = post({ mediaIds: [picture.id] });
  const change = (more: Partial<PostInput>) => updatePost(ctx, id, input({ mediaIds: [picture.id], ...more }), "agent", true);
  const other = await copyMedia(ctx, picture.id);
  run(ctx.db, "UPDATE media SET sha256 = 'other' WHERE id = ?", other);
  const second = run(ctx.db, "INSERT INTO accounts (network, label, credentials, status, created_at) SELECT network, 'Second shop', credentials, status, created_at FROM accounts WHERE id = ?", account.id).id;
  for (const [what, doIt] of Object.entries({
    text: () => change({ text: "Stale soup today" }),
    time: () => change({ scheduledLocal: "2026-12-25T16:00" }),
    picture: () => change({ mediaIds: [other] }),
    description: () => run(ctx.db, "UPDATE media SET alt = 'Something else' WHERE id = ?", picture.id),
    channel: () => change({ targets: [{ network: "discord", accountId: second }] }),
  })) {
    change({});
    run(ctx.db, "UPDATE media SET alt = 'Soup' WHERE id = ?", picture.id);
    await settle();
    const old = tg.last;
    expect(old.buttons, what).toHaveLength(2);
    doIt();
    await press("Approve", old);
    expect(getPost(ctx, id).status, what).toBe("review");
    expect(tg.answers.at(-1), what).toMatchObject({ alert: true, text: expect.stringMatching(/changed in the meantime/) });
    // The old one is closed, and the new version is there at once.
    expect(old.buttons, what).toEqual([]);
    expect(tg.last.id, what).toBeGreaterThan(old.id);
    expect(tg.last.buttons, what).toHaveLength(2);
  }
  const old = tg.last;
  // An old button that Telegram delivers late, and one that never existed.
  tg.pressData("yes", tg.messages[1]!);
  tg.pressData("sure; drop", old);
  await settle();
  expect(getPost(ctx, id).status).toBe("review");
});

test("a post without a time asks twice, because it is public at once", async () => {
  const { ctx, tg, discord, post, hear, settle, pair, press } = await desk();
  await pair();
  const id = post({ scheduledLocal: null });
  await settle();
  expect(tg.last.text).toContain("as soon as you approve it");
  await press("Approve and post now");
  expect(getPost(ctx, id).status).toBe("review");
  await press("No");
  await press("Approve and post now");
  await press("Yes, post it now");
  await expect.poll(() => discord.posts.length).toBe(1);
  // A second press of the same button that was still on its way.
  tg.pressData("sure", tg.messages[0]!);
  await hear();
  expect(discord.posts).toHaveLength(1);

  // The owner sees that nothing goes out while publishing is stopped.
  saveSettings(ctx, { paused: true });
  post({ text: "Another" });
  await settle();
  const another = tg.messages.find((m) => m.text.includes("Another"))!;
  await press("Approve", another);
  expect(another.text).toMatch(/publishing is stopped/);
});

test("what was decided in the app is shown on the phone", async () => {
  const { ctx, tg, input, post, settle, pair, press } = await desk();
  await pair();
  const [a, b, c, d] = [post({ text: "One" }), post({ text: "Two" }), post({ text: "Three" }), post({ text: "Four" })];
  await settle();
  const [one1, two, three, four] = tg.messages as [Sent, Sent, Sent, Sent];
  approvePost(ctx, a!);
  deletePost(ctx, b!);
  updatePost(ctx, c!, input({ text: "Three again" }), "user", false);
  await press("Approve", four);
  withdrawPost(ctx, d!);
  await settle(0);
  expect(one1).toMatchObject({ buttons: [], text: expect.stringMatching(/This post is approved\.$/) });
  expect(two).toMatchObject({ buttons: [], text: expect.stringMatching(/was deleted\.$/) });
  expect(three).toMatchObject({ buttons: [], text: expect.stringMatching(/changed in the app\.$/) });
  expect(four).toMatchObject({ buttons: [], text: expect.stringMatching(/taken back in the app\.$/) });
  expect(tg.messages).toHaveLength(4);
  // Taken back means it waits again.
  await settle();
  expect(tg.messages).toHaveLength(5);
  // Nobody can approve it after its time.
  await settle(3 * 86_400_000);
  expect(tg.messages[4]).toMatchObject({ buttons: [], text: expect.stringMatching(/planned time has passed/) });
});

test("problems come once, and can be solved with a button", async () => {
  const { ctx, account, tg, publisher, discord, post, settle, pair, press } = await desk();
  const old = post({ text: "Old trouble" });
  approvePost(ctx, old);
  run(ctx.db, "UPDATE post_targets SET status = 'failed', error = 'Old' WHERE post_id = ?", old);
  await pair();
  await settle();
  // The owner knows about this one already.
  expect(tg.messages).toEqual([]);

  const id = post();
  approvePost(ctx, id);
  discord.fail = 400;
  ctx.clock.now = Date.parse("2026-12-24T16:00:05Z");
  await publisher.tick();
  await settle(0);
  await settle();
  expect(tg.messages.filter((m) => /A post did not go out/.test(m.text))).toHaveLength(1);
  const failed = tg.messages.find((m) => /A post did not go out/.test(m.text))!;
  // It fails again, so it is told again.
  await press("Send it now", failed);
  await publisher.tick();
  await settle(0);
  expect(tg.messages.filter((m) => /A post did not go out/.test(m.text))).toHaveLength(2);
  discord.fail = 0;
  await press("Send it now");
  await publisher.tick();
  expect(getPost(ctx, id).targets[0]!.status).toBe("sent");
  await settle(0);
  expect(tg.messages.filter((m) => m.buttons.length)).toEqual([]);

  // Solved in the app: the buttons go away.
  run(ctx.db, "UPDATE post_targets SET status = 'unknown', error = 'The connection broke.' WHERE post_id = ?", id);
  await settle(0);
  expect(tg.last.buttons.map((b) => b.text)).toEqual(["It is online", "It is not there: send it", "Leave it out"]);
  const unknown = tg.last;
  decideTarget(ctx, getPost(ctx, id).targets[0]!.id, "posted");
  await settle(0);
  expect(unknown).toMatchObject({ buttons: [], text: expect.stringMatching(/taken care of/) });

  // A channel tells it once, and again only after it had worked in between.
  const broken = () => tg.messages.filter((m) => /A channel stopped working/.test(m.text)).length;
  const channel = (status: string, error: string | null) => run(ctx.db, "UPDATE accounts SET status = ?, last_error = ? WHERE id = ?", status, error, account.id);
  channel("error", "The key was withdrawn.");
  await settle();
  await settle();
  expect(broken()).toBe(1);
  channel("ok", null);
  await settle();
  channel("error", "The key was withdrawn.");
  await settle();
  expect(broken()).toBe(2);
  // Days that count down are no news.
  channel("ok", "This key ends in 5 days.");
  await settle();
  channel("ok", "This key ends in 4 days.");
  await settle();
  expect(tg.messages.filter((m) => /needs you soon/.test(m.text))).toHaveLength(1);
});

test("a post by hand comes with everything to copy", async () => {
  const { ctx, tg, publisher, settle, pair, press } = await desk();
  await pair();
  const picture = await addMedia(ctx, "soup.png", PNG);
  const id = createPost(ctx, { title: "", campaign: "", text: "Copy me", mediaIds: [picture.id], targets: [{ network: "whatsapp-channels", accountId: null }], scheduledLocal: null }, "agent", true).id;
  await settle();
  expect(tg.last.text).toMatch(/You post it by hand on: /);
  await press("Approve and post now");
  await press("Yes, post it now");
  await publisher.tick();
  tg.messages.length = 0;
  await settle(0);
  expect(tg.messages.map((m) => m.files.length || m.text)).toEqual([1, "Copy me", expect.stringMatching(/^Time to post by hand/)]);
  await press("Done");
  expect(getPost(ctx, id)).toMatchObject({ status: "finished", targets: [{ status: "done" }] });
});

test("the owner chooses what comes, and nothing makes a sound at night", async () => {
  const { ctx, call, tg, post, settle, pair } = await desk();
  await pair();
  expect((await call("PUT", "/api/phone", { ask: false, problems: false, online: false, ideas: false })).json.tell).toEqual({ ask: false, problems: false, online: false, ideas: false });
  const id = post({ scheduledLocal: "2026-12-26T16:00" });
  await settle();
  expect(tg.messages).toEqual([]);
  await call("PUT", "/api/phone", { ask: true, problems: true, online: true, ideas: true });
  ctx.clock.now = Date.parse("2026-12-23T22:30:00Z");
  await settle(0);
  expect(tg.last.silent).toBe(true);
  expect(getPost(ctx, id).status).toBe("review");
  // Many posts at once do not flood the phone.
  for (let i = 0; i < 15; i++) post({ text: `Number ${i}`, scheduledLocal: "2026-12-26T16:00" });
  await settle();
  expect(tg.messages).toHaveLength(10);
});

test("what cannot be shown whole cannot be approved there", async () => {
  const { ctx, tg, post, settle, pair } = await desk();
  await pair();
  const id = createPost(ctx, { title: "", campaign: "", text: "word ".repeat(1200), mediaIds: [], targets: [{ network: "facebook-groups", accountId: null }], scheduledLocal: "2026-12-26T16:00" }, "agent", true).id;
  await settle();
  expect(tg.last.buttons).toEqual([]);
  expect(tg.last.text).toMatch(/longer than Telegram can show/);
  tg.pressData("yes", tg.last);

  const picture = await addMedia(ctx, "soup.png", PNG);
  const second = post({ mediaIds: [picture.id] });
  tg.refuse.set("sendPhoto", [400, "Bad Request: IMAGE_PROCESS_FAILED"]);
  await settle();
  expect(tg.last).toMatchObject({ buttons: [], text: expect.stringMatching(/Not every file/) });
  expect([id, second].map((x) => getPost(ctx, x).status)).toEqual(["review", "review"]);

  // One message that Telegram does not take is no reason to be silent about the next.
  tg.refuse.clear();
  tg.refuse.set("sendMessage", [400, "Bad Request: strange text"]);
  post({ text: "Strange" });
  await settle();
  tg.refuse.clear();
  post({ text: "Normal" });
  await settle();
  expect(tg.last.text).toContain("Normal");
  expect(tg.messages.filter((m) => m.text.includes("Strange"))).toEqual([]);
});

test("the message shows the cover, the title and the settings of every channel, and a story without its text", async () => {
  const { ctx, tg, post, settle, pair } = await desk();
  await pair();
  const add = (network: string) => run(ctx.db, "INSERT INTO accounts (network, label, credentials, meta, created_at) VALUES (?, 'Shop', ?, '{}', 1)", network, ctx.vault.encryptJson({})).id;
  const [youtube, instagram, linkedin] = [add("youtube"), add("instagram"), add("linkedin-page")];
  const film = await addMedia(ctx, "soup.mp4", MP4);
  run(ctx.db, "UPDATE media SET width = 1080, height = 1920, seconds = 20 WHERE id = ?", film.id);
  const cover = await addCover(ctx, [JPEG], false);
  post({ title: "Soup", mediaIds: [film.id], targets: [
    { network: "youtube", accountId: youtube, title: "Soup in 20 minutes", options: { cover: cover.id, privacy: "unlisted", tags: ["soup", "bread"] } },
    { network: "instagram", accountId: instagram, text: "Never shown", options: { as: "story" } },
  ] });
  await settle();
  const { text, buttons } = tg.last;
  expect(buttons).not.toEqual([]);
  expect(text).toContain("Above: the picture or video, and the cover");
  expect(text).toMatch(/YouTube[^\n]*: Title: Soup in 20 minutes; [^\n]*Tags: soup, bread/);
  expect(text).toMatch(/Instagram[^\n]*As a story/i);
  expect(text).not.toContain("Never shown");
  expect(tg.messages.filter((m) => /photo|video|group/i.test(JSON.stringify(m))).length).toBeGreaterThan(0);

  // A PDF comes as a document that opens on the phone.
  const paper = await addPaper(ctx, "Menu.pdf", Buffer.from("%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n"));
  post({ targets: [{ network: "linkedin-page", accountId: linkedin, options: { paper: paper.id, title: "Menu" } }] });
  await settle();
  expect(tg.last.buttons).not.toEqual([]);
  expect(tg.last.text).toContain("With the document: Menu.pdf");
  expect(tg.calls).toContain("sendDocument");
  tg.refuse.set("sendDocument", [400, "Bad Request"]);
  const again = await addPaper(ctx, "Prices.pdf", Buffer.from("%PDF-1.7\n%âãÏÓ\n2 0 obj\n<<>>\nendobj\n"));
  post({ targets: [{ network: "linkedin-page", accountId: linkedin, options: { paper: again.id, title: "Prices" } }] });
  await settle();
  expect(tg.last).toMatchObject({ buttons: [], text: expect.stringMatching(/Prices\.pdf[\s\S]*Not every file/) });
});

test("a broken line loses nothing, and the owner sees why the phone is silent", async () => {
  const { ctx, call, tg, post, hear, settle, pair, press } = await desk();
  await pair();
  const id = post();
  tg.down = true;
  await settle();
  expect((await call("GET", "/api/phone")).json.problem).toBeNull();
  await settle();
  expect((await call("GET", "/api/phone")).json.problem).toMatch(/Could not reach api\.telegram\.org/);
  await expect(hear()).rejects.toThrow();
  tg.down = false;
  tg.refuse.set("sendMessage", [403, "Forbidden: bot was blocked by the user"]);
  await settle();
  expect((await call("GET", "/api/phone")).json.problem).toMatch(/press Start or Restart/);
  expect((await call("POST", "/api/phone/test")).status).toBe(502);
  tg.refuse.clear();
  expect((await call("POST", "/api/phone/test")).json.problem).toBeNull();
  await settle();
  expect(tg.last.buttons).toHaveLength(2);

  // The answer in Telegram gets lost, but the decision stays, and it is made only once.
  tg.refuse.set("editMessageText", [500, "Internal"]);
  await press("Approve");
  expect(getPost(ctx, id).status).toBe("approved");
  expect(all(ctx.db, "SELECT * FROM audit WHERE action = 'post.approved'")).toHaveLength(1);
});

test("after disconnecting, no button works any more", async () => {
  const { ctx, call, tg, post, hear, settle, pair } = await desk();
  await pair();
  const id = post();
  await settle();
  const message = tg.last;
  expect((await call("DELETE", "/api/phone")).json).toMatchObject({ bot: null, person: null });
  expect(tg.last.text).toMatch(/disconnected/);
  tg.press("Approve", message);
  expect(await hear()).toBe(false);
  // Not even with the same bot, connected again.
  await pair();
  expect(getPost(ctx, id).status).toBe("review");
  expect(one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM phone_notes WHERE about LIKE 'post:%'")!.n).toBe(0);
  const locked = JSON.stringify(all(ctx.db, "SELECT * FROM audit"));
  expect(locked).toContain("phone.disconnected");
  expect(locked).not.toContain("invented-key");
});

test("the running app listens by itself, and lets go of the line when it stops", async () => {
  const { ctx, tg, phone, post, code } = await desk();
  const id = post();
  ctx.clock.now += 6 * MINUTE;
  phone.start();
  tg.write(await code());
  await expect.poll(() => phone.view().person?.name).toBe("Ana, @ana_pop");
  await phone.tick();
  await expect.poll(() => tg.last.buttons.length).toBe(2);
  tg.press("Approve");
  await expect.poll(() => getPost(ctx, id).status, { timeout: 3_000 }).toBe("approved");
  const from = Date.now();
  await phone.stop();
  expect(Date.now() - from).toBeLessThan(2_000);
});

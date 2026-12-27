/**
 * Starts the app with an invented business, so that you can look at everything without any account:
 *
 *   npm run demo
 *
 * The networks and the AI are pretended. They live inside this program, nothing leaves your computer, and the data is
 * thrown away at the next start. Set PORT to use another port.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { connectAccount } from "../src/server/accounts.ts";
import { Auth } from "../src/server/auth.ts";
import { getBrain, saveBrain } from "../src/server/brain.ts";
import { openHub } from "../src/server/businesses.ts";
import { addPurchase, createContact } from "../src/server/contacts.ts";
import { type Ctx, saveSettings } from "../src/server/context.ts";
import { run, transaction } from "../src/server/db.ts";
import { Desk } from "../src/server/desk.ts";
import { loadEnv } from "../src/server/env.ts";
import { createApp } from "../src/server/http.ts";
import { testConnection } from "../src/server/llm/test.ts";
import { addMedia } from "../src/server/media.ts";
import { Moves } from "../src/server/move.ts";
import { approvePost, createPost } from "../src/server/posts.ts";
import { pageKey } from "../tests/helpers/fake-meta.ts";
import { cleverEnough, likeOpenAi, serve as serveAi, streamAnswer } from "../tests/helpers/fake-services.ts";
import { fakeThreads, LASTING } from "../tests/helpers/fake-threads.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.now();
const LOGIN = { name: "Demo", password: "just-for-the-demo" };
const port = Number(process.env.PORT ?? 4601);
const root = path.resolve(import.meta.dirname, "..");
const dataDir = path.join(os.tmpdir(), `marketing-desk-demo-${port}`);
fs.rmSync(dataDir, { recursive: true, force: true });

/** Always the same row of "chances", so that the charts look the same at every start. */
let seed = 11;
const chance = () => (seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296) / 4_294_967_296;
const pick = <T>(list: readonly T[]): T => list[Math.floor(chance() * list.length)]!;
const day = (ago: number) => new Date(now - ago * DAY).toISOString().slice(0, 10);
const minutesAgo = (n: number) => new Date(now - n * 60_000).toISOString();

// 1. The pretend networks, with a few posts and what people wrote under them.
const threads = fakeThreads(Date.now);
const meta = threads.facebook;
const POSTS = { soup: "111_1", hours: "111_2", vegan: "18000000000000001", question: "4001" };
meta.facebook.push(
  { id: POSTS.hours, message: "We close at 14:00 on Friday and are back on Monday.", photos: [], at: minutesAgo(4000) },
  { id: POSTS.soup, message: "Pumpkin soup is back! A big bowl with our own bread, today from 10:00.", photos: [], at: minutesAgo(1500) },
);
meta.instagram.push({ id: POSTS.vegan, caption: "Pumpkin soup, slowly cooked for four hours. Who is hungry?", ai: false, items: [], at: minutesAgo(1400) });
threads.posts.push({ id: POSTS.question, text: "Which soup should we cook next week?", ai: false, link: "https://www.threads.com/@cornerkitchen/post/a", pictures: [], at: minutesAgo(900), more: {} });
const comment = (id: string, post: string, from: string, text: string, ago: number, parent?: string) => meta.comments.push({ id, post, from, text, at: minutesAgo(ago), ...(parent && { parent }) });
comment("1_10", POSTS.soup, "Ana Lopes", "How much is the big bowl, and can I order two for Friday?", 70);
comment("1_11", POSTS.soup, "Ben Carter", "My soup was cold when I came in yesterday. I had looked forward to it all week.", 160);
comment("1_12", POSTS.soup, "Mia", "The best bread in town. Thank you!", 420);
comment("1_14", POSTS.hours, "Emil", "Are you open on Saturday?", 3000);
comment("701", POSTS.vegan, "carla.eats", "Is it vegan?", 1300);
comment("702", POSTS.vegan, "", "Yes, with coconut milk!", 1290, "701");
comment("703", POSTS.vegan, "carla.eats", "And without gluten?", 200, "701");
threads.replies.push({ id: "801", post: POSTS.question, to: POSTS.question, from: "eva.k", text: "Tomato with basil, please.", at: minutesAgo(300) });

const pretendWeb = (async (input: string | URL | Request, init?: RequestInit) => {
  const { host } = new URL(input instanceof Request ? input.url : input);
  if (/(facebook|instagram|threads)\.(com|net)$/.test(host)) return threads.fetch(input, init);
  throw new Error(`The demo has no connection to ${host}.`);
}) as typeof fetch;

// 2. The pretend AI. It knows a few answers and gives them again and again.
const NEXT_WEEK = `Here is a plan for next week. It builds on what worked: **evening posts with a picture** did better than all others on Instagram.

| Day | Channel | Idea |
| --- | --- | --- |
| Monday, 18:30 | Instagram, Facebook | The pumpkin soup, with a close picture of the bowl |
| Wednesday, 12:00 | LinkedIn | How the bread is made, in four short sentences |
| Friday, 17:00 | Threads | Ask which soup should come back |

Shall I write the three posts? They wait for your approval, and *nothing goes out before that*.`;
const answers = cleverEnough(40);
const ai = await serveAi(likeOpenAi(async (req, res) => {
  const last = req.json?.messages?.at(-1);
  // Only the chat has tools.
  return req.json?.tools?.length && last?.role === "user" && /next week/i.test(JSON.stringify(last.content)) ? streamAnswer(res, { text: NEXT_WEEK }, 40) : answers(req, res);
}));

// 3. The app itself, exactly as it starts otherwise.
const hub = openHub(loadEnv({ DATA_DIR: dataDir, PORT: String(port) }), { fetch: pretendWeb });
const auth = new Auth(hub);
const desk = new Desk(hub);
const moves = new Moves(hub, auth, desk);
const { ctx, llm, planner, inbox } = desk.first();
await auth.setup(LOGIN, "local");
const model = llm.create({ provider: "openai", label: "Pretend AI", baseUrl: `${ai.url}/v1`, apiKey: "sk-invented-for-the-demo", model: "fake-1", effort: "medium", priceIn: 2, priceOut: 10, monthlyLimit: 20 });
await testConnection(ctx, llm, model.id, () => undefined);
saveSettings(ctx, { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
saveBrain(ctx, {
  ...getBrain(ctx), name: "Corner Kitchen", summary: "A small soup kitchen in the old town. It cooks fresh every morning and bakes its own bread.",
  audience: "Office workers and neighbours", tone: "Friendly and short", website: "https://www.corner.example", contact: "hello@corner.example",
  facts: ["Open Monday to Friday, 10:00 to 18:00", "Soups from 6 €"], languages: ["English"], countries: ["United Kingdom"], colors: ["#c2452d", "#f2c14e", "#1f4e5f"],
});

const pretendAccount = (on: Ctx, network: string, label: string) =>
  Number(run(on.db, "INSERT INTO accounts (network, label, credentials, meta, created_at) VALUES (?, ?, ?, '{}', ?)", network, label, on.vault.encrypt("{}"), now - 200 * DAY).id);
const channels = {
  instagram: (await connectAccount(ctx, "instagram", { account: "17841400000000111", page: "111", token: pageKey("111") })).id,
  facebook: (await connectAccount(ctx, "facebook", { page: "111", token: pageKey("111") })).id,
  threads: (await connectAccount(ctx, "threads", { token: LASTING })).id,
  "linkedin-page": pretendAccount(ctx, "linkedin-page", "Corner Kitchen Ltd"),
  youtube: pretendAccount(ctx, "youtube", "Corner Kitchen"),
  telegram: pretendAccount(ctx, "telegram", "@cornerkitchen"),
};
type Channel = keyof typeof channels;
run(ctx.db, "UPDATE accounts SET scopes = ? WHERE network IN ('facebook', 'instagram')", JSON.stringify(meta.scopes));

const pictures: Record<string, number> = {};
for (const [name, alt] of [["soup", "A bowl of pumpkin soup on a wooden table"], ["bread", "A loaf of fresh bread on a board"], ["kitchen", "A big red pot steams in the kitchen"], ["shop", "Two guests sit at the window of the Corner Kitchen"], ["pumpkins", "Three pumpkins on a table"]] as const) {
  pictures[name] = (await addMedia(ctx, `${name}.jpg`, fs.readFileSync(path.join(root, `scripts/demo/${name}.jpg`)), { alt })).id;
}

// 4. Half a year of posts with numbers. Evenings and pictures do better, so that the app has something to find.
const TEXTS: [text: string, picture: string][] = [
  ["Pumpkin soup is back! Slowly cooked for four hours, with our own bread.", "soup"],
  ["Five in the morning: the first loaves are in the oven.", "bread"],
  ["Which soup should we cook next week? Tell us below.", "kitchen"],
  ["Lunch in ten minutes, warm and fresh. From 6 € at the counter.", "soup"],
  ["Meet Ana, who has baked our bread for eleven years.", "bread"],
  ["Thank you to everybody who came by this week.", "shop"],
  ["Leek, potato and a little nutmeg. Nothing else.", "kitchen"],
  ["How we choose our pumpkins: small, heavy and a dull sound.", "pumpkins"],
];
const HISTORY: { network: Channel; skip: number; views: number; rate: number; followers: number; daily: number }[] = [
  { network: "instagram", skip: 0.12, views: 900, rate: 0.075, followers: 1840, daily: 6.2 },
  { network: "facebook", skip: 0.25, views: 620, rate: 0.041, followers: 1212, daily: 1.8 },
  { network: "threads", skip: 0.45, views: 240, rate: 0.052, followers: 388, daily: 2.4 },
  { network: "linkedin-page", skip: 0.62, views: 150, rate: 0.03, followers: 96, daily: 0.4 },
];
const sent: { post: number; network: Channel }[] = [];
transaction(ctx.db, () => {
  for (let ago = 178; ago >= 1; ago--) {
    if (chance() > 0.44) continue;
    const hour = pick([8, 9, 12, 12, 13, 17, 18, 18, 19, 20]);
    const at = Math.floor((now - ago * DAY) / DAY) * DAY + hour * HOUR + Math.floor(chance() * 50) * 60_000;
    const [text, picture] = pick(TEXTS);
    const media = chance() < 0.7 ? [pictures[picture]!] : [];
    const post = Number(run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at, campaign) VALUES (?, ?, 'finished', ?, ?, ?, ?)", text, JSON.stringify(media), at, at, at, ago < 40 ? "Winter menu" : "").id);
    for (const { network, skip, views: usual, rate } of HISTORY) {
      if (chance() < skip) continue;
      const liked = (media.length ? 1.2 : 0.75) * (hour >= 17 ? 1.35 : 0.9) * (0.45 + chance() * 1.15);
      const views = Math.round(usual * (0.55 + 0.75 * (1 - ago / 178)) * liked);
      const all = views * rate * (0.6 + chance() * 0.8);
      const numbers = { views, likes: Math.round(all * 0.78), comments: Math.round(all * 0.12), shares: Math.round(all * 0.07), ...(network === "instagram" && { saves: Math.round(all * 0.05), reach: Math.round(views * 0.82) }) };
      const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, remote_url, sent_at) VALUES (?, ?, ?, 0, 'sent', ?, 'https://social.example/post', ?)", post, network, channels[network], `demo-${post}-${network}`, at).id;
      run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at) VALUES (?, ?, ?, ?)", target, JSON.stringify(numbers), now, now + 900 * DAY);
      if (ago < 80) sent.push({ post, network });
    }
  }
  for (const { network, followers, daily } of HISTORY) {
    let count = followers - daily * 120;
    for (let ago = 120; ago >= 0; ago--) {
      count += daily * (0.2 + chance() * 1.6);
      const numbers = { now: { followers: Math.round(count) }, recent: network === "linkedin-page" ? {} : { views: Math.round(9000 + chance() * 900), viewers: 4100, interactions: 620, profileVisits: 212, follows: Math.round(daily * 28) } };
      run(ctx.db, "INSERT OR REPLACE INTO account_numbers (account_id, day, numbers, read_at) VALUES (?, ?, ?, ?)", channels[network], day(ago), JSON.stringify(numbers), now - ago * DAY);
    }
  }
});

// These two have their numbers already, so that the app does not look for them in the internet.
const numbersToday = (on: Ctx, account: number, followers: number) =>
  run(on.db, "INSERT INTO account_numbers (account_id, day, numbers, read_at) VALUES (?, ?, ?, ?)", account, day(0), JSON.stringify({ now: { followers }, recent: {} }), now);
numbersToday(ctx, channels.youtube, 74);
numbersToday(ctx, channels.telegram, 152);

// 5. Customers, planned posts, a post to work on, and older chats.
const NAMES = ["Ana Lopes", "Ben Carter", "Carla Ruiz", "Dan Brooks", "Eva Klein", "Finn Moore", "Grace Hall", "Hugo Petit", "Ida Lund", "Jack Reed", "Kim Park", "Leo Costa", "Mia Novak", "Noah Weiss", "Olga Sand", "Paul Gray", "Rosa Vidal", "Sam Field"];
for (const [i, name] of NAMES.entries()) {
  const from = pick(sent);
  const found = i % 6 === 4 ? null : i % 5 === 3 ? { way: "friend", network: null, post: null } as const : { way: "channel", network: from.network, post: i % 3 ? from.post : null } as const;
  const id = createContact(ctx, { name, greeting: name.split(" ")[0]!, email: `${name.split(" ")[0]!.toLowerCase()}@guest.example`, phone: "", note: "", groups: i % 3 ? ["Newsletter"] : ["Regular customers", "Newsletter"], agreed: i % 7 !== 5, how: "At the counter", lastOrder: null, found });
  if (i % 2 || i % 3 === 0) addPurchase(ctx, id, { day: day(i * 3), amount: 600 + Math.floor(chance() * 5000) });
}
const local = (days: number, time: string) => `${day(-days)}T${time}`;
const to = (...list: Channel[]) => list.map((network) => ({ network, accountId: channels[network] }));
const plan = (days: number, time: string, [text, picture]: [string, string], approve: boolean, ...list: Channel[]) => {
  const post = createPost(ctx, { title: "", campaign: "Winter menu", text, mediaIds: [pictures[picture]!], targets: to(...list), scheduledLocal: local(days, time) }, "user", true);
  if (approve) approvePost(ctx, post.id);
};
plan(1, "10:30", ["Five in the morning: the first loaves are in the oven.", "bread"], true, "facebook", "instagram");
plan(2, "18:00", ["A table by the window is waiting for you.", "shop"], true, "facebook", "threads");
plan(4, "12:00", ["How we choose our pumpkins: small, heavy and a dull sound.", "pumpkins"], false, "facebook", "instagram", "threads");
createPost(ctx, {
  title: "Pumpkin soup is back", campaign: "Winter menu", text: "Pumpkin soup is back! Slowly cooked for four hours, with our own bread. Come in from 10:00.", mediaIds: [pictures.soup!], scheduledLocal: local(5, "17:30"),
  targets: [
    { network: "instagram", accountId: channels.instagram, text: "Pumpkin soup is back! 🎃 Slowly cooked for four hours, with our own bread.\n\n#soup #pumpkin #lunch", options: { place: true } },
    { network: "facebook", accountId: channels.facebook },
    { network: "threads", accountId: channels.threads, text: "Pumpkin soup is back. Bread or croutons with it?", options: { topic: "Soup season" } },
    { network: "linkedin-page", accountId: channels["linkedin-page"] },
    { network: "telegram", accountId: channels.telegram },
  ],
}, "user", false);
for (const [title, ago] of [["Opening hours for all channels", 1.1], ["Ideas for the new bread", 2], ["Which networks fit a small restaurant?", 4], ["Make the summer campaign shorter", 33]] as const) {
  run(ctx.db, "INSERT INTO chats (title, created_at, updated_at) VALUES (?, ?, ?)", title, now - ago * DAY, now - ago * DAY);
}
const second = desk.add({ name: "Harbour Books" });
numbersToday(second.ctx, pretendAccount(second.ctx, "facebook", "Harbour Books"), 48);
await planner.make("user");
await inbox.checkNow();
await inbox.sort();

const app = createApp({ hub, auth, desk, moves, webDir: path.join(root, "dist") });
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  if (!fs.existsSync(path.join(root, "dist/index.html"))) console.log("\n  The screens are missing. Build them first with: npm run build");
  console.log(`\n  The demo is running.\n\n  Open:      http://localhost:${port}\n  Name:      ${LOGIN.name}\n  Password:  ${LOGIN.password}\n\n  Everything in it is invented. Ctrl+C stops it.\n`);
  desk.start();
});

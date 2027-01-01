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
import { addAiKey } from "../src/server/ai-apps.ts";
import { Auth } from "../src/server/auth.ts";
import { getBrain, saveBrain } from "../src/server/brain.ts";
import { openHub } from "../src/server/businesses.ts";
import { addPurchase, createContact } from "../src/server/contacts.ts";
import { type Ctx, saveSettings } from "../src/server/context.ts";
import { all, one, run, transaction } from "../src/server/db.ts";
import { Desk } from "../src/server/desk.ts";
import { loadEnv } from "../src/server/env.ts";
import { createApp } from "../src/server/http.ts";
import { testConnection } from "../src/server/llm/test.ts";
import { addMedia } from "../src/server/media.ts";
import { Moves } from "../src/server/move.ts";
import { approvePost, createPost } from "../src/server/posts.ts";
import { Updates } from "../src/server/updates.ts";
import { Wifi } from "../src/server/wifi.ts";
import { parsePage } from "../src/server/page.ts";
import { NotRead } from "../src/server/sources.ts";
import { setSlots } from "../src/server/slots.ts";
import { firstWords } from "../src/shared/signup.ts";
import type { Place as MarketPlace } from "../src/server/market.ts";
import { type FakePublic, fakeNetworks } from "../tests/helpers/fake-competitors.ts";
import { pageKey } from "../tests/helpers/fake-meta.ts";
import { filming, studio } from "../tests/helpers/fake-filming.ts";
import { cleverEnough, likeOpenAi, mailServer, openAiVoice, reply, serve as serveAi, streamAnswer } from "../tests/helpers/fake-services.ts";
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
// Two people who come back again and again.
comment("1_15", POSTS.hours, "Mia", "Enjoy the free days! I will miss my soup.", 2900);
comment("1_16", POSTS.soup, "Mia", "Is there bread with seeds tomorrow?", 45);
comment("704", POSTS.vegan, "carla.eats", "I made it at home, but yours is better.", 100);
threads.replies.push({ id: "802", post: POSTS.question, to: POSTS.question, from: "eva.k", text: "And something with lentils!", at: minutesAgo(200) });
threads.replies.push({ id: "801", post: POSTS.question, to: POSTS.question, from: "eva.k", text: "Tomato with basil, please.", at: minutesAgo(300) });

// What the invented competitors have posted. Now and then something does much better than usual.
const rivals = fakeNetworks();
rivals.keys = [pageKey("111")];
/** Each with the topic that the pretended AI finds in it, and how well people like it. */
const RIVAL_POSTS: [text: string, topic: string, liked: number][] = [
  ["Our lentil soup in three steps. Save it for a cold evening! #recipe #lentils #soup", "Recipes to cook at home", 1.7], ["Meet Tom. He has stood behind our counter since the first day, and he knows every guest by name. #team", "People behind the counter", 2.1],
  ["New on the menu: roasted carrot soup with ginger. #soup #newmenu", "New on the menu", 1], ["Sunday is family day: children eat for free. #familytime", "Offers and lower prices", 0.9], ["A look into the pot. Can you guess what it will be? #soup #kitchen", "A look into the kitchen", 1.4],
  ["We are looking for somebody who likes early mornings. Write to us! #jobs", "Jobs", 0.5], ["Thank you for a great week. See you on Monday.", "", 0.8], ["Half price on all large bowls, only this Thursday from 14:00. #soup #offer #lunch", "Offers and lower prices", 0.8],
  ["The first snow, and the first pea soup of the winter. #soup #winter", "New on the menu", 1.1], ["Which topping do you like best: seeds, herbs or croutons? #lunch", "Questions to the guests", 1.2],
];
const OWN_TOPICS: [RegExp, string][] = [[/pumpkin soup|leek/i, "New on the menu"], [/first loaves|our pumpkins/i, "A look into the kitchen"], [/which soup/i, "Questions to the guests"], [/from 6 €/i, "Offers and lower prices"]];
const topicOf = (text: string) => RIVAL_POSTS.find(([t]) => t.startsWith(text.slice(0, 30)))?.[1] || OWN_TOPICS.find(([r]) => r.test(text))?.[1] || "";
const sorted = (content: string) => ({ topics: [...Map.groupBy([...content.matchAll(/^([to]\d+): (.*)$/gm)], (m) => topicOf(m[2]!))].filter(([name]) => name).map(([name, found]) => ({ name, posts: found.map((m) => m[1]!) })) });
const rivalPosts = (name: string, usual: number, everyHours: number, hits: number[], views = 0): FakePublic[] => Array.from({ length: 26 }, (_, i) => {
  const [text, , liked] = RIVAL_POSTS[(i * 3 + name.length) % RIVAL_POSTS.length]!;
  const likes = Math.round(usual * (hits.includes(i) ? 3.4 + chance() : liked * (0.8 + chance() * 0.4))), video = i % 4 === 1;
  return { id: `${name}${i}`, at: now - (i + 0.3) * everyHours * HOUR, text, likes, comments: Math.round(likes * 0.06), shares: 0, video, ...(video && views && { views: views * (i === 13 ? 9 : 1) * likes }) };
});
rivals.instagram.harboursoups = { followers: 5230, posts: rivalPosts("harboursoups", 180, 31, [2, 9], 14) };
rivals.instagram.theladle = { followers: 2110, posts: rivalPosts("theladle", 64, 52, [4], 11) };
rivals.bluesky["theladle.example"] = { followers: 390, posts: rivalPosts("theladle.example", 14, 60, [1]) };
rivals.bluesky["greenbowl.example"] = { followers: 720, posts: rivalPosts("greenbowl.example", 22, 40, [6]) };

// The ads that they pay for, as Meta's ad library would show them.
const AD_PAGES = { harbour: "100064000000001", ladle: "100064000000002", other: "100064000000003" };
const ADS: { id: string; page: string; name: string; text: string; title: string; ago: number; ended?: true; versions?: number }[] = [
  { id: "9101", page: AD_PAGES.harbour, name: "Harbour Soups", title: "Your lunch in five minutes", text: "No time to cook? Order until 11:00, and your soup waits for you at noon. Five minutes from the office, with a seat by the water.", ago: 164, versions: 3 },
  { id: "9102", page: AD_PAGES.harbour, name: "Harbour Soups", title: "Soup for the whole team", text: "Twelve people, one order. We bring warm soup, bread and bowls to your office, and take the bowls back again.", ago: 71 },
  { id: "9103", page: AD_PAGES.harbour, name: "Harbour Soups", title: "New: roasted carrot with ginger", text: "The soup for grey days. This week every bowl comes with bread.", ago: 5 },
  { id: "9201", page: AD_PAGES.ladle, name: "The Ladle", title: "Three places, one price", text: "Soup to take away from 5.20 €. Find the place that is closest to you.", ago: 92 },
  { id: "9202", page: AD_PAGES.ladle, name: "The Ladle", title: "Cook with us", text: "We are looking for a cook for the early shift. Home at two o'clock, every day.", ago: 18 },
  { id: "9301", page: AD_PAGES.other, name: "Harbour Soups Rotterdam", title: "Open again", text: "We are back with fish soup.", ago: 9 },
];
rivals.onRequest = (url) => {
  const q = url.searchParams;
  if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: "invented-long-key", token_type: "bearer", expires_in: 5_184_000 });
  if (!url.pathname.endsWith("/ads_archive")) return undefined;
  const page = /^\[(\d+)\]$/.exec(q.get("search_page_ids") ?? "")?.[1], words = (q.get("search_terms") ?? "").toLowerCase();
  const list = ADS.filter((a) => !a.ended && (page ? a.page === page : `${a.name} ${a.text}`.toLowerCase().includes(words)));
  return Response.json({ data: list.flatMap((a) => Array.from({ length: a.versions ?? 1 }, (_, i) => ({ id: `${a.id}${i}`, page_id: a.page, page_name: a.name, ad_creative_bodies: [a.text], ad_creative_link_titles: [a.title], ad_delivery_start_time: day(a.ago), publisher_platforms: ["facebook", "instagram"] }))) });
};

// What people say about them on Mastodon, and what the local paper writes.
const SAID: [about: string, by: string, text: string, ago: number][] = [
  ["Harbour Soups", "nina", "The new carrot soup at #HarbourSoups is worth the queue.", 0.4], ["Harbour Soups", "tomke", "Twenty people in front of me at #HarbourSoups today. What happened?", 0.9], ["Harbour Soups", "lars_eats", "Half price at #HarbourSoups on Thursday, and everybody knew but me.", 1.6],
  ["Harbour Soups", "office_ana", "We ordered lunch for the team at #HarbourSoups. Warm, on time, and they took the bowls back.", 2.3], ["Harbour Soups", "mo", "Is the terrace of #HarbourSoups open in winter?", 3.1], ["Harbour Soups", "jule", "Lentils again. #HarbourSoups", 4.4], ["Harbour Soups", "pia", "Good bread, but the soup was too salty this time. #HarbourSoups", 5.8],
  ["Harbour Soups", "ben", "A quiet lunch by the water. #HarbourSoups", 12], ["Harbour Soups", "ute", "#HarbourSoups has new chairs.", 17], ["The Ladle", "sam", "#TheLadle now opens in the old town too.", 3.5], ["The Ladle", "kim", "Pea soup from #TheLadle on the train. Good idea, bad lid.", 11], ["The Ladle", "rosa", "#TheLadle, three times this week. I should learn to cook.", 19],
  ["Corner Kitchen", "eva.k", "Whoever bakes the bread at #CornerKitchen: thank you.", 2], ["Corner Kitchen", "carla", "#CornerKitchen has pumpkin soup again!", 6], ["Corner Kitchen", "emil", "Is #CornerKitchen open on Saturday?", 9], ["Corner Kitchen", "mia", "Sourdough from #CornerKitchen for breakfast.", 16], ["Corner Kitchen", "jon", "First visit to #CornerKitchen. Not the last.", 23], ["Green Bowl", "vera", "Vegan lunch at #GreenBowl with a view over the roofs.", 8],
];
const PAPER = [["Three places for a warm lunch in the old town", "We tried Corner Kitchen, Harbour Soups and The Ladle on a cold day.", 4.2], ["The harbour gets new lights", "The work begins in March.", 6], ["Green Bowl opens its roof garden to visitors", "On the first Sunday of every month, guests can see where the herbs grow.", 13]] as const;

const pretendWeb = (async (input: string | URL | Request, init?: RequestInit) => {
  const { host } = new URL(input instanceof Request ? input.url : input);
  if (String(input instanceof Request ? input.url : input).includes("/ads_archive") || String(input instanceof Request ? input.url : input).includes("client_id=4600123")) return rivals.fetch(input, init);
  if (host === "public.api.bsky.app" || String(input instanceof Request ? input.url : input).includes("business_discovery")) return rivals.fetch(input, init);
  if (/(facebook|instagram|threads)\.(com|net)$/.test(host)) return threads.fetch(input, init);
  throw new Error(`The demo has no connection to ${host}.`);
}) as typeof fetch;

// Four more businesses that "Find competitors for me" can find. One of them turns programs away, and one website is gone.
const TOWN: Record<string, [name: string, about: string]> = {
  "the-soup-yard.example": ["The Soup Yard", "Four soups a day, cooked in the yard behind the market hall."],
  "pot-and-spoon.example": ["Pot & Spoon", "Warm lunch in a glass, delivered to offices by bicycle."],
  "old-town-deli.example": ["Old Town Deli", "Sandwiches, salads and one soup of the day."],
};
/** The homepages of the three competitors. */
const HOMES: Record<string, [name: string, about: string, ...text: string[]]> = {
  "harbour-soups.example": ["Harbour Soups", "Soups and sandwiches at the old harbour since 2009.", "Your lunch is ready in five minutes.", "60 seats and a terrace by the water.", "Open Monday to Friday, 11:00 to 15:00."],
  "the-ladle.example": ["The Ladle", "Soup to take away, in three places in town.", "Every cup costs less than ten euros.", "We cook once a day and deliver to all three places.", "No seats: we are made for taking away."],
  "green-bowl.example": ["Green Bowl", "Plants only, for you and for the planet.", "Everything is vegan, and most of it is without gluten.", "We grow our own herbs on the roof.", "Closed on Mondays."],
};
const townPage = async (address: string) => {
  const { hostname, pathname } = new URL(address), shop = TOWN[hostname], home = pathname === "/" ? HOMES[hostname] : undefined;
  if (home) return parsePage(`<title>${home[0]}</title><meta name="description" content="${home[1]}"><h1>${home[0]}</h1>${home.slice(2).map((t) => `<p>${t}</p>`).join("")}`, address);
  if (hostname === "stock-room.example") throw new NotRead("This website turns programs away.", undefined, true);
  if (!shop) throw new NotRead("This website does not answer.");
  return parsePage(`<title>${shop[0]}</title><meta name="description" content="${shop[1]}"><h1>${shop[0]}</h1><p>${shop[1]}</p><a href="https://bsky.app/profile/greenbowl.example">Bluesky</a><a href="/menu">Menu</a>`, address);
};
/** What the pretended AI assistants answer to customers. Each answer names a few places, and not always the same ones. */
const PLACES: [name: string, why: string, site: string, often: number][] = [
  ["Harbour Soups", "ready in five minutes, with seats by the water", "https://harbour-soups.example/menu", 0.75], ["The Ladle", "three places in town, all to take away", "https://the-ladle.example/our-prices", 0.55],
  ["Corner Kitchen", "cooked fresh every morning, with bread from their own oven", "https://www.corner.example/", 0.38], ["The Soup Yard", "four soups a day behind the market hall", "https://the-soup-yard.example/", 0.5], ["Pot & Spoon", "brings warm lunch to offices by bicycle", "https://pot-and-spoon.example/", 0.3],
];
const CUSTOMERS_ASK = ["Where can I get a good soup for lunch in the old town?", "Who brings warm lunch to an office with twelve people?", "Which place in town bakes its own sourdough bread?", "Where can I eat vegan and quickly near the harbour?"];
const recommends = (question: string) => {
  const some = PLACES.filter(([name, , , often]) => chance() < (/bread/.test(question) && name === "Corner Kitchen" ? 0.95 : /office/.test(question) && name === "Pot & Spoon" ? 0.95 : /vegan/.test(question) && name === "Corner Kitchen" ? 0 : often));
  const list = some.length ? some : PLACES.slice(0, 1);
  return { text: `Here are ${list.length === 1 ? "one place" : "some places"} that people like:\n\n${list.map(([name, why]) => `- **${name}**: ${why}`).join("\n")}\n\nLook at their opening hours before you go.`, searches: [["https://town-guide.example/lunch", ...(chance() < 0.4 ? ["https://eat-here.example/soups"] : []), ...list.slice(0, 2).map(([, , site]) => site)]] };
};
const FOUND = {
  searches: [["https://town-guide.example/lunch"], ["https://the-soup-yard.example/", "https://pot-and-spoon.example/"]],
  text: JSON.stringify({ businesses: [
    { name: "The Soup Yard", site: "https://the-soup-yard.example", what: "Soups at the market hall.", why: "It cooks fresh every day for the same office workers, five minutes from the old town.", source: "https://town-guide.example/lunch" },
    { name: "Pot & Spoon", site: "https://pot-and-spoon.example", what: "Lunch in a glass.", why: "Offices that want a warm lunch can choose between the two.", source: "https://pot-and-spoon.example/" },
    { name: "The Stock Room", site: "https://stock-room.example", what: "Broths and stews to take away.", why: "It sells warm food at lunchtime to people who are in a hurry.", source: "https://town-guide.example/lunch" },
    { name: "Old Town Deli", site: "https://old-town-deli.example", what: "Sandwiches and salads.", why: "Its guests are the neighbours that you want to reach too.", source: "" },
    { name: "Grandma's Kettle", site: "https://grandmas-kettle.example", what: "Soups.", why: "It sells soups.", source: "" },
  ] }),
};

/** What the search for profiles on social networks finds. */
const PROFILES = {
  searches: [["https://www.instagram.com/thesoupyard/", "https://www.tiktok.com/@thesoupyard"], ["https://www.facebook.com/brothandbowl", "https://www.snapchat.com/add/brothandbowl"], ["https://x.com/ladlelane", "https://town-guide.example/lunch"]],
  text: JSON.stringify({ businesses: [
    { name: "The Soup Yard", profiles: ["https://www.instagram.com/thesoupyard/", "https://www.tiktok.com/@thesoupyard"], site: "https://the-soup-yard.example", what: "Soups at the market hall.", why: "It cooks fresh every day for the same office workers.", source: "https://www.instagram.com/thesoupyard/" },
    { name: "Broth & Bowl", profiles: ["https://www.facebook.com/brothandbowl", "https://www.snapchat.com/add/brothandbowl"], site: "", what: "A soup van near the station. It has no website.", why: "Its guests want a quick warm lunch in the same streets.", source: "https://www.facebook.com/brothandbowl" },
    { name: "Ladle Lane", profiles: ["https://x.com/ladlelane"], site: "", what: "Soup by bicycle.", why: "Offices can order from either of the two.", source: "https://x.com/ladlelane" },
    { name: "Kettle Corner", profiles: ["https://www.instagram.com/kettle.corner/"], site: "", what: "Soup and bread.", why: "It sells the same kind of lunch.", source: "https://town-guide.example/lunch" },
  ] }),
};

// 2. The pretend AI. It knows a few answers and gives them again and again.
const NEXT_WEEK = `Here is a plan for next week. It builds on what worked: **evening posts with a picture** did better than all others on Instagram.

| Day | Channel | Idea |
| --- | --- | --- |
| Monday, 18:30 | Instagram, Facebook | The pumpkin soup, with a close picture of the bowl |
| Wednesday, 12:00 | LinkedIn | How the bread is made, in four short sentences |
| Friday, 17:00 | Threads | Ask which soup should come back |

Shall I write the three posts? They wait for your approval, and *nothing goes out before that*.`;
/** What it reads on the things that the owner added. */
const SEEN = { whose: "c2", shown: "Harbour Soups", kind: "leaflet", title: "Winter lunch at the harbour", summary: "A leaflet for the winter. Every soup comes with bread, and lunch costs less for groups.", date: "", people: [], faces: false, matters: "yes" };
const LEAFLET = {
  ...SEEN, prices: [["Lentil soup with bread", "7.40 €", "8.20 €"], ["Fish soup with bread", "9.80 €", ""], ["Lunch for the office", "from 42 €", ""]].map(([name, price, was]) => ({ name, price, was })), offers: [{ text: "Four soups for the price of three", starts: "", ends: "" }],
  why: "Groups pay less there. Your delivery for offices begins at 45 €.", move: "Show on one picture what an office gets from you for 45 €.",
};
const FILM = {
  ...SEEN, whose: "c3", shown: "The Ladle", kind: "video", title: "From an empty pot to a full one", summary: "In 24 seconds, a pot fills up step by step. At the end, somebody takes the first spoon.", prices: [], offers: [],
  opening: "An empty pot from above, with the question “Can you guess the soup?”. People stay because they want to know the answer.",
  parts: ["A question that is answered only at the end", "Five short pictures of the ingredients, one a second", "The steam, close to the camera, without any words", "The answer and the first spoon"], screen: ["Can you guess the soup?", "Leek", "Potato", "A little nutmeg", "Leek and potato!"],
  worked: "It may work because the question keeps people until the end, and because it is easy to answer in a comment.", sound: "talk", why: "It explains a simple soup, which is what you do every day.", move: "Film one of your own soups in the morning, with a question at the beginning.",
};
const LETTER = { ...SEEN, whose: "none", shown: "Soup & Friends", kind: "newsletter", title: "A new lunch card for regular guests", summary: "A newsletter about a card for regular guests. The tenth lunch is free.", prices: [], offers: [{ text: "The tenth lunch is free", starts: "", ends: "" }], why: "It rewards guests who come often.", move: "Ask your regular guests whether they would like a card." };
const OWN_FILM = { idea: "How our pumpkin soup is made, told as a small riddle. It begins with the empty red pot and the question: Which soup is it today? Then come three pictures, one after the other: the pumpkins on the table, the bread from the oven, the steam above the pot. It ends with a full bowl by the window and an invitation to come by for lunch." };
/** The cards. Every fact stands word for word on a page of the pretended town, or the app would leave it out. */
const says = (text: string, proof: string) => ({ text, source: "s1", proof });
const ANSWERS = [{ says: "They are cheaper", answer: "I understand, the price matters. Our lentil soup is cooked fresh every morning, and there is bread from our own oven." }, { says: "They are faster", answer: "If you are in a hurry, order in the morning, and your soup waits for you at lunchtime." }];
const CARDS: Record<string, object> = {
  "Harbour Soups": {
    who: says("A lunch place at the old harbour, open since 2009.", "Soups and sandwiches at the old harbour since 2009"), promise: says("Lunch is ready in five minutes.", "Your lunch is ready in five minutes"),
    sells: [says("Soups and sandwiches", "Soups and sandwiches"), says("Lunch for the office", "Lunch for the office")],
    strong: [says("They promise lunch in five minutes.", "ready in five minutes"), says("60 seats and a terrace by the water.", "60 seats and a terrace by the water"), says("Four soups for the price of three.", "Four soups for the price of three")],
    weak: [says("Closed at the weekend, and in the evening.", "Open Monday to Friday, 11:00 to 15:00")], replies: ANSWERS,
  },
  "The Ladle": {
    who: says("Soup to take away, in three places in town.", "Soup to take away, in three places in town"), promise: says("Every cup costs less than ten euros.", "Every cup costs less than ten euros"),
    sells: [says("Soups to take away", "Soup to take away"), says("Food for weddings and parties", "we also cook for weddings and parties")],
    strong: [says("Three places, so one is always near.", "in three places in town")], weak: [says("There is nowhere to sit.", "No seats: we are made for taking away"), says("They cook once a day, not in every place.", "We cook once a day and deliver")], replies: ANSWERS,
  },
  "Green Bowl": {
    who: says("A kitchen that cooks only with plants.", "Plants only, for you and for the planet"), promise: says("Everything is vegan.", "Everything is vegan"),
    sells: [says("Bowls", "Green lentil bowl")], strong: [says("Most dishes are without gluten.", "most of it is without gluten"), says("They grow their own herbs on the roof.", "We grow our own herbs on the roof")], weak: [says("Closed on Mondays.", "Closed on Mondays")], replies: ANSWERS.slice(0, 1),
  },
};
/** For the page Ideas. */
const learns = (system: string, text: string): object | null => {
  if (system.startsWith("You help the business described below to learn from its own posts")) {
    const again = ["Name the exact time and what happens then, before anything else.", "Say what goes into the pot, and what does not.", "Ask one question that people can answer in a word.", "Put one person of the team into the first line.", "Show how you choose, not only what you sell."];
    return { posts: [...text.matchAll(/"id": "(p\d+)"/g)].map(([, id], i) => ({ id, why: "It probably did well because it shows one real moment, while the ordinary posts name an offer.", again: again[i % again.length] })) };
  }
  if (system.startsWith("You read the headlines")) {
    const id = (about: RegExp) => [...text.matchAll(/"id": "(n\d+)"[^}]*?"title": "([^"]*)"/g)].filter(([, , t]) => about.test(t!)).map(([, n]) => n);
    return { trends: [
      { topic: "Lentils are popular this winter", news: id(/lentil/i), works: "w1", why: "Your guests ask for lentils, and now others write about them too.", brief: "Show how the lentil soup of the shop is made, from the dry lentils to the bowl. Invite people to try it this week." },
      { topic: "The market in the old town moves", news: id(/market/i), works: "", why: "The market is close to your door, so more people may walk past.", brief: "Welcome the market as a new neighbour, and say what is warm and quick on a market day." },
    ] };
  }
  if (system.startsWith("You write one short, personal thank-you")) return { text: "Yes, with sunflower seeds, fresh from the oven at ten. It is lovely that you come by so often. Thank you!" };
  if (system.startsWith("You write all words of the newsletter form")) return { lang: "de", words: Object.fromEntries(Object.entries(firstWords("Corner Kitchen")).map(([k, v]) => [k, ({ heading: "Neues aus der Corner Kitchen", text: "Einmal im Monat: neue Suppen und was im Topf passiert.", button: "Anmelden" } as Record<string, string>)[k] ?? v])) };
  if (!system.startsWith("You read what people write")) return null;
  const said = [...text.matchAll(/"id": "(c\d+)",\s*"text": "([^"]*)"/g)], ids = (about: RegExp) => said.filter(([, , t]) => about.test(t!)).map(([, id]) => id);
  return { topics: [
    { topic: "What is vegan or free from gluten", kind: "question", comments: ids(/vegan|gluten/i), answered: false, brief: "Show which soups on the menu are vegan and which are free from gluten, in one simple list. Invite people to ask at the counter." },
    { topic: "Soup that was no longer hot", kind: "problem", comments: ids(/cold/i), answered: false, brief: "Show how the soup stays hot until it is on the table, and what a guest can say if it is not." },
    { topic: "Opening hours on Saturday", kind: "question", comments: ids(/saturday/i), answered: true, brief: "Say when the shop is open, and what is quiet and good on that day." },
    { topic: "Ordering for a certain day", kind: "wish", comments: ids(/order/i), answered: false, brief: "Explain in three steps how to order soup for a day in advance." },
  ] };
};
const reads = (system: string, content: unknown): object | null => {
  const learnt = learns(system, String(content));
  if (learnt) return learnt;
  if (system.startsWith("Write eight questions that people type")) return { questions: CUSTOMERS_ASK };
  if (system.startsWith("The answers below come from AI assistants")) return { names: ["The Soup Yard", "Pot & Spoon"] };
  if (system.startsWith("You sort posts of several businesses")) return sorted(typeof content === "string" ? content : JSON.stringify(content).replaceAll("\\n", "\n"));
  if (system.startsWith("You write a card about a competitor")) return CARDS[/is called \\?"([^"\\]+)/.exec(JSON.stringify(content))?.[1] ?? ""] ?? CARDS["Green Bowl"]!;
  if (system.includes("Write the idea for a video")) return OWN_FILM;
  if (!system.startsWith("The owner of the business below saw something of a competitor")) return null;
  const text = JSON.stringify(content);
  return text.includes("A video of ") ? FILM : text.includes("One file.") ? LETTER : LEAFLET;
};
/** It types slowly like a real one, but not while the demo starts. */
let pace = 0;
const quick = cleverEnough(0), slow = cleverEnough(40);
const answers: typeof slow = (req, res) => (pace ? slow : quick)(req, res);
/** While a long video is being written down, one sentence after the other. */
const TALK = ["Why does a good soup take a whole morning?", "We start with the onions, and they need twenty minutes on a small flame.", "Nobody can hurry an onion.", "Now let us talk about pumpkins. Take a small one, about as large as a football.", "You can eat the skin as well, so you do not have to peel it.", "A soup tastes better on the second day, because everything has had time to come together."];
let said = 0;
const listens = () => desk && one(desk.first().ctx.db, "SELECT id FROM films WHERE lines IS NULL");
const hears = openAiVoice(() => (listens() ? TALK[said++ % TALK.length]! : "Write a post about our new pumpkin soup, please."));
const thinks = likeOpenAi(async (req, res) => {
  const last = req.json?.messages?.at(-1), seen = reads(String(req.json?.messages?.[0]?.content), last?.content);
  if (seen) return streamAnswer(res, { text: JSON.stringify(seen) }, pace);
  if (String(req.json?.messages?.[0]?.content).startsWith("You are a helpful assistant. Somebody asks")) return streamAnswer(res, recommends(JSON.stringify(last?.content)), pace);
  if (String(req.json?.messages?.[0]?.content).startsWith("You find the profiles of competitors")) return streamAnswer(res, PROFILES, pace);
  if (String(req.json?.messages?.[0]?.content).startsWith("You find the competitors")) return streamAnswer(res, FOUND, pace);
  // Only the chat has tools.
  return req.json?.tools?.length && last?.role === "user" && /next week/i.test(JSON.stringify(last.content)) ? streamAnswer(res, { text: NEXT_WEEK }, pace) : answers(req, res);
});
const ai = await serveAi(async (req, res) => { if (!(await hears(req, res))) await thinks(req, res); });

// 3. The app itself, exactly as it starts otherwise. DEMO_SERVER shows what only an app on a server can do.
const hub = openHub(loadEnv({ DATA_DIR: dataDir, PORT: String(port), PUBLIC_URL: process.env.DEMO_SERVER }), {
  fetch: pretendWeb,
  // Videos from links come from a pretended downloader too. Without it, the page asks to get the real one.
  helper: process.env.DEMO_WITHOUT_HELPER ? undefined : process.env.DEMO_HELPER ? [process.env.DEMO_HELPER] : [process.execPath, path.join(root, "tests/helpers/fake-downloader.mjs"), path.join(dataDir, "downloads.txt"), path.join(root, "docs/video/marketing-desk.mp4")],
});
const auth = new Auth(hub);
const desk = new Desk(hub);
const moves = new Moves(hub, auth, desk);
const { ctx, llm, planner, inbox, competitors, ownNews, trends, signUps, digests } = desk.first();
await auth.setup(LOGIN, "local");
const model = llm.create({ provider: "openai", label: "Pretend AI", baseUrl: `${ai.url}/v1`, apiKey: "sk-invented-for-the-demo", model: "fake-1", effort: "medium", priceIn: 2, priceOut: 10, monthlyLimit: 20 });
// DEMO_FILMING=1 adds a pretended Google that "films" with a ready-made video. It is extra, because it changes the choices for pictures and voices.
if (process.env.DEMO_FILMING) {
  const stage = studio(fs.readFileSync(path.join(root, "docs/video/marketing-desk.mp4")));
  const films = await serveAi(async (req, res) => {
    // Some time passes, so that the page can show that it waits.
    if (req.path.startsWith("/v1beta/interactions")) await new Promise((r) => setTimeout(r, 9_000));
    if (!(await filming(stage)(req, res))) reply(res, 404, {});
  });
  llm.create({ provider: "gemini", label: "Pretend Google", baseUrl: films.url, apiKey: "invented-for-the-demo", model: "gemini-3.5-flash", effort: "auto", priceIn: 1, priceOut: 5, monthlyLimit: null });
}
await testConnection(ctx, llm, model.id, () => undefined);
saveSettings(ctx, { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
saveBrain(ctx, {
  ...getBrain(ctx), name: "Corner Kitchen", summary: "A small soup kitchen in the old town. It cooks fresh every morning and bakes its own bread.",
  audience: "Office workers and neighbours", tone: "Friendly and short", website: "https://www.corner.example", contact: "hello@corner.example",
  facts: ["Open Monday to Friday, 10:00 to 18:00", "Soups from 6 €"],
  products: ([["Lentil soup", "6.80 €"], ["Pumpkin soup", "7.50 €"], ["Soup of the day", "6 €"], ["Sourdough bread", "4.20 €"], ["Soup delivery for offices", "from 45 €"]] as const).map(([name, price]) => ({ name, price, description: "", url: "" })), languages: ["English"], countries: ["United Kingdom"], colors: ["#c2452d", "#f2c14e", "#1f4e5f"],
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
  // Two that did far better and are old enough to come back in new words.
  for (const [ago, text, picture] of [[104, "At six the kitchen is dark, and the first pot is already warm. This is what our morning looks like.", "kitchen"], [131, "Until 15 September: every second bowl of leek soup for 3 €.", "soup"]] as const) {
    const at = Math.floor((now - ago * DAY) / DAY) * DAY + 18 * HOUR;
    const post = Number(run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at, campaign) VALUES (?, ?, 'finished', ?, ?, ?, '')", text, JSON.stringify([pictures[picture]!]), at, at, at).id);
    const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, remote_url, sent_at) VALUES (?, 'instagram', ?, 0, 'sent', ?, 'https://social.example/post', ?)", post, channels.instagram, `demo-old-${post}`, at).id;
    run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at) VALUES (?, ?, ?, ?)", target, JSON.stringify({ views: 2600, likes: 214, comments: 31, shares: 22 }), now, now + 900 * DAY);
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

// 6. Three competitors. Their websites are invented, so what the app would have found there is written in directly.
const rival = (name: string, about: string, ...addresses: string[]) =>
  competitors.add({ name, site: `https://${name.toLowerCase().replaceAll(" ", "-")}.example`, about, places: addresses.map((address) => ({ address })) });
const harbour = await rival("Harbour Soups", "Soups and sandwiches at the old harbour", "https://www.instagram.com/harboursoups", "https://www.facebook.com/harboursoups");
const theLadle = await rival("The Ladle", "Soup to take away, in three places", "https://www.instagram.com/theladle", "https://bsky.app/profile/theladle.example", "https://www.tiktok.com/@theladle");
const green = await rival("Green Bowl", "Plants only", "https://bsky.app/profile/greenbowl.example", "https://www.instagram.com/greenbowl", "https://www.linkedin.com/company/greenbowl");
competitors.visitor.page = townPage;
await competitors.idle();
transaction(ctx.db, () => {
  for (const p of all<{ id: number; followers: number }>(ctx.db, "SELECT id, followers FROM competitor_places WHERE followers IS NOT NULL")) {
    for (let ago = 1; ago <= 26; ago++) run(ctx.db, "INSERT OR IGNORE INTO competitor_days VALUES (?, ?, ?)", p.id, day(ago), Math.round(p.followers * (1 - ago * 0.0016)));
  }
  const place = (competitor: number, kind: string, handle: string, url: string, followers: number | null = null, total: number | null = null) =>
    Number(run(ctx.db, "INSERT INTO competitor_places (competitor_id, kind, handle, url, followers, total, seen, read_at, next_at) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)", competitor, kind, handle, url, followers, total, now - 2 * HOUR, now + 3650 * DAY).id);
  const changed = (id: number, ago: number, gone: string[], added: string[]) => run(ctx.db, "INSERT INTO competitor_changes (place_id, at, gone, added) VALUES (?, ?, ?, ?)", id, now - ago * DAY, JSON.stringify(gone), JSON.stringify(added));
  const menu = "https://harbour-soups.example/menu", offers = "https://green-bowl.example/offers", ladle = "https://the-ladle.example/our-prices", deals = "https://the-ladle.example/lunch-deals";
  changed(place(harbour, "page", menu, menu), 1.2, ["Lentil soup 6.50 €", "Soup of the day 7 €"], ["Lentil soup 5.60 €", "Soup of the day 7.50 €", "Roasted carrot soup with ginger 7.90 €"]);
  changed(place(green, "page", offers, offers), 3.4, [], ["Delivery is free from 25 €"]);
  // Their pages on several days, read by the app itself.
  const read = (id: number, ago: number, ...lines: string[]) => {
    const p = one<MarketPlace>(ctx.db, "SELECT * FROM competitor_places WHERE id = ?", id)!;
    competitors.events.add(p.competitor_id, id, competitors.market.page(p, { lines }, now - ago * DAY).news, now - ago * DAY);
  };
  const soups = (lentil: string, day: string, ...more: string[]) => ["Our menu", `Lentil soup ${lentil} €`, `Soup of the day ${day} €`, "Pumpkin soup 7.20 €", "Fish soup 8.90 €", "Sourdough bread 3.90 €", "Cheese sandwich 5.40 €", "Lemonade 3 €", ...more];
  const atHarbour = one<{ id: number }>(ctx.db, "SELECT id FROM competitor_places WHERE url = ?", menu)!.id, atGreen = one<{ id: number }>(ctx.db, "SELECT id FROM competitor_places WHERE url = ?", offers)!.id;
  read(atHarbour, 96, ...soups("5.90", "6.50"));
  read(atHarbour, 41, ...soups("6.50", "7"));
  read(atHarbour, 1.2, ...soups("5.60", "7.50", "Roasted carrot soup with ginger 7.90 €"));
  read(atGreen, 60, "Green lentil bowl 9.50 €", "Kitchen tour every first Sunday", "10% off for students");
  read(atGreen, 3.4, "Green lentil bowl 9.50 €", "Kitchen tour every first Sunday", `The second bowl is half price until ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(now + 12 * DAY)}`, "Delivery is free from 25 €");
  const atLadle = place(theLadle, "page", ladle, ladle);
  read(atLadle, 33, "Tomato soup 5.20 €", "Lentil soup 6.20 €", "Pea soup 5.80 €", "Lunch for the office from 38 €", "We cook in three places in town, and every place has its own chef.");
  read(atLadle, 6, "Tomato soup 5.20 €", "Lentil soup 6.40 €", "Lunch for the office from 38 €", "From March we also cook for weddings and parties.");
  read(place(theLadle, "page", deals, deals), 2, "5 €", "6 €", "7 €", "9 €");
  const site = place(theLadle, "site", "https://the-ladle.example", "https://the-ladle.example/");
  const pages = [{ url: "https://the-ladle.example/places/old-town", title: "The Ladle in the Old Town", kind: "town" as const }, { url: "https://the-ladle.example/jobs/cook", title: "A cook for the early shift", kind: "job" as const }];
  competitors.events.add(theLadle, site, competitors.market.site(one<MarketPlace>(ctx.db, "SELECT * FROM competitor_places WHERE id = ?", site)!, pages.map((p) => p.url), pages, now - 2.1 * DAY), now - 2.1 * DAY);
  // Older posts, so that there is a history.
  for (const p of all<{ id: number; followers: number; first: number }>(ctx.db, "SELECT id, followers, (SELECT MIN(at) FROM competitor_posts WHERE place_id = competitor_places.id) AS first FROM competitor_places WHERE kind IN ('instagram', 'bluesky') AND followers IS NOT NULL")) {
    for (let i = 0; i < 70; i++) {
      const [text, , liked] = pick(RIVAL_POSTS), likes = Math.round(p.followers * 0.03 * liked * (0.7 + chance() * 0.6));
      run(ctx.db, "INSERT INTO competitor_posts (place_id, remote_id, at, text, url, form, numbers, read_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)", p.id, `old${i}`, Math.round(p.first - (i * 2.4 + 1 + chance() * 2) * DAY), text, i % 4 ? "picture" : "video", JSON.stringify({ likes, comments: Math.round(likes * 0.06) }), now);
    }
  }
  const films = place(harbour, "youtube", "@harboursoups", "https://www.youtube.com/@harboursoups", 860, 41);
  for (const [i, title] of ["How our lentil soup is made", "A morning at the harbour", "Three soups in one minute"].entries()) {
    run(ctx.db, "INSERT INTO competitor_posts (place_id, remote_id, at, text, url, form, numbers, read_at) VALUES (?, ?, ?, ?, NULL, 'video', ?, ?)", films, `film${i}`, now - (i * 11 + 4) * DAY, title, JSON.stringify({ views: 1240 - i * 310, likes: 58 - i * 13, comments: 4 }), now);
  }
});
// What the owner saw somewhere and added.
const sees = (name: string) => new Uint8Array(fs.readFileSync(path.join(root, `scripts/demo/${name}.jpg`)));
const add = (name: string, form: "picture" | "video" | "file", views: Uint8Array[], file: string | null = null) =>
  competitors.finds.add({ about: { name, form, competitorId: null, note: "", seconds: form === "video" ? 24 : null, postId: null, linkId: null }, views, sound: null, file: file === null ? null : { name, bytes: new TextEncoder().encode(file) } });
add("leaflet.jpg", "picture", [sees("soup"), sees("bread")]);
add("the-ladle.mp4", "video", [sees("kitchen"), sees("pumpkins")]);
add("Pasted text.txt", "file", [], "Soup & Friends. Dear guests, from now on there is a card for everybody who comes often. The tenth lunch is free.");
await competitors.finds.idle();
await competitors.write("user");
// The third card is missing, so that the button can be tried.
competitors.cards.setNote(theLadle, "Two guests told me that the soup was not hot any more when they came home.");
await competitors.cards.write([harbour, theLadle]);
if (!process.env.DEMO_WITHOUT_TOPICS) await competitors.trade.sort();
if (!process.env.DEMO_WITHOUT_ANSWERS) {
  competitors.asked.save({ questions: CUSTOMERS_ASK, times: 3, models: [], monthly: false });
  for (const ago of [61, 30, 0.2]) {
    await competitors.asked.ask();
    run(ctx.db, "UPDATE asked_runs SET at = ? WHERE id = (SELECT MAX(id) FROM asked_runs)", Math.round(now - ago * DAY));
  }
}
run(ctx.db, "UPDATE competitors SET created_at = ?", now - 70 * DAY);
if (!process.env.DEMO_WITHOUT_CAMPAIGN) {
  // One point that the owner has answered already, and an AI app that reads along.
  await competitors.answers.make(competitors.events.view().points.at(-1)!.id, { posts: 3, days: 14, letter: true });
  addAiKey(ctx, "Claude on this computer");
  run(ctx.db, "UPDATE ai_keys SET app = 'Claude', used_at = ?", now - 3 * HOUR);
}
// Their ads, and who is talked about. The app has done both for a while.
await competitors.ads.connect({ appId: "4600123", appSecret: "invented", token: "invented-short-key" });
await competitors.ads.idle();
competitors.ads.link(harbour, AD_PAGES.harbour, "Harbour Soups");
competitors.ads.link(theLadle, AD_PAGES.ladle, "The Ladle");
await competitors.ads.idle();
await competitors.ads.read(true);
ADS.find((a) => a.id === "9202")!.ended = true;
await competitors.ads.read(true);
const visitor = competitors.visitor, reallyAsk = visitor.data.bind(visitor);
visitor.data = (async (address: string) => {
  const tag = /^https:\/\/mastodon\.social\/api\/v1\/timelines\/tag\/([^?]+)/.exec(address)?.[1];
  if (!tag) return reallyAsk(address);
  return SAID.filter(([about]) => about.toLowerCase().replaceAll(" ", "") === tag).map(([, by, text, ago], i) => ({ id: `${tag}${i}`, uri: `https://town.example/${tag}/${i}`, created_at: new Date(now - ago * DAY).toISOString(), content: `<p>${text}</p>`, url: `https://town.example/@${by}/${i}`, account: { acct: by } }));
}) as typeof visitor.data;
visitor.feed = async (address) => address.includes("paper") ? PAPER.map(([title, text, ago], i) => ({ id: `article${i}`, title, text, url: `https://old-town-paper.example/${i + 1}`, at: Math.round(now - ago * DAY) })) : null;
if (!process.env.DEMO_WITHOUT_TALK) {
  competitors.talk.turn(true);
  await competitors.talk.idle();
  await competitors.talk.addFeed("https://old-town-paper.example/feed");
  await competitors.talk.read(true);
  transaction(ctx.db, () => {
    run(ctx.db, "UPDATE talk_names SET since = ?", now - 80 * DAY);
    for (const [who, often] of [[0, 1.6], [harbour, 1.9], [theLadle, 1.2], [green, 0.5]] as const) for (let ago = 29; ago < 104; ago += 7) for (let i = 0; i < Math.round(often * (0.3 + chance() * 1.7)); i++) {
      run(ctx.db, "INSERT INTO talk_mentions (who, source, remote_id, at, author, text, url) VALUES (?, 'mastodon', ?, ?, '', '', NULL)", who, `before${who}-${ago}-${i}`, Math.round(now - (ago + i * 0.7) * DAY));
    }
  });
}
// The own blog, with one article that came today, and the reports of the own numbers.
if (!process.env.DEMO_WITHOUT_NEWS) {
  const blog = [["Why our soup cooks for four hours", "Good stock needs time. This is what happens in the pot between six and ten in the morning.", 9], ["Bread from yesterday is not old", "Five ideas for the last slice, from our own kitchen.", 23]] as [string, string, number][];
  ownNews.visitor.open = (async (url: string) => ({ url, status: 200, text: "<title>Corner Kitchen</title>", type: "text/html" })) as never;
  ownNews.visitor.feed = async (address) => address.endsWith("/feed/") ? blog.map(([title, text, ago]) => ({ id: title, title, text, url: `https://www.corner.example/blog/${title.toLowerCase().replace(/[^a-z]+/g, "-")}`, at: Math.round(now - ago * DAY) })) : null;
  ownNews.visitor.page = async (url) => parsePage("<p>The oven is on from five in the morning.</p>", url);
  await ownNews.addSite("www.corner.example/blog");
  blog.unshift(["What we cook in January", "Four new soups, and one that comes back because so many of you asked for it.", 0.1]);
  await ownNews.read(true);
  await ownNews.idle();
  setSlots(ctx, `instagram/${channels.instagram}`, [1, 3, 5].map((day) => ({ day, at: "18:00" })));
  setSlots(ctx, `facebook/${channels.facebook}`, [3, 5].map((day) => ({ day, at: "18:00" })));
  digests.now("month");
  digests.choose({ every: "week", phone: true, email: "" });
}
// News from two websites, matched to what works.
if (!process.env.DEMO_WITHOUT_TRENDS) {
  const papers: Record<string, [title: string, text: string, ago: number][]> = {
    "food-trade.example": [["Lentils sell out in many shops", "Buyers speak of the strongest winter for years.", 1], ["New rules for kitchen waste from March", "What small kitchens have to change.", 2], ["Prices for butter go down", "After a long year.", 3]],
    "old-town-news.example": [["Why the whole town cooks lentils", "Three cooks and their recipes.", 0.6], ["The weekly market moves to Mill Lane", "From January, every Wednesday.", 1.4], ["Snow until the weekend", "The buses run late.", 0.2]],
  };
  trends.visitor.open = (async (url: string) => ({ url, status: 200, text: "<title>News</title><link rel='alternate' type='application/rss+xml' href='/feed.xml'>", type: "text/html" })) as never;
  trends.visitor.feed = async (address) => papers[new URL(address).hostname]?.map(([title, text, ago], i) => ({ id: `n${i}`, title, text, url: `https://${new URL(address).hostname}/${i + 1}`, at: Math.round(now - ago * DAY) })) ?? null;
  for (const p of Object.keys(papers)) await trends.add(p);
  trends.look();
  await trends.idle();
}
if (process.env.DEMO_SERVER) {
  // A pretend mail server. What it gets is shown here, with the address of the demo in the link.
  const post = await mailServer([], Infinity, 0, (l) => console.log(`\n  LETTER to ${l.to}: ${/\/join\/yes\/[\w-]+/.exec(l.data.replace(/=\n/g, ""))?.[0] ?? ""}`));
  await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(post.port), from: "hello@corner.example", fromName: "Corner Kitchen", address: "1 Mill Lane, Old Town" });
  for (let i = 0; i < 9; i++) run(ctx.db, "INSERT INTO signups (address, name, words, token, state, at, done_at) VALUES ('', '', '', ?, 'done', ?, ?)", `demo${i}`, now - i * 5 * DAY, now - i * 5 * DAY);
  signUps.change({ ...signUps.form(), privacy: "https://www.corner.example/privacy" });
}
await inbox.checkNow();
await inbox.sort();

const app = createApp({ hub, auth, desk, moves, wifi: new Wifi(hub), updates: new Updates(hub, { root, way: "hand", again: () => undefined }, desk.all), webDir: path.join(root, "dist") });
const demo: typeof app.fetch = (req, ...more) => new URL(req.url).pathname.endsWith("/llm/signin")
  ? Response.json({ error: "The demo signs in nowhere. Install the app to use your own account." }, { status: 409 }) : app.fetch(req, ...more);
pace = 40;
serve({ fetch: demo, port, hostname: "127.0.0.1" }, () => {
  if (!fs.existsSync(path.join(root, "dist/index.html"))) console.log("\n  The screens are missing. Build them first with: npm run build");
  console.log(`\n  The demo is running.\n\n  Open:      http://localhost:${port}\n  Name:      ${LOGIN.name}\n  Password:  ${LOGIN.password}\n\n  Everything in it is invented. Ctrl+C stops it.\n`);
  desk.start();
});

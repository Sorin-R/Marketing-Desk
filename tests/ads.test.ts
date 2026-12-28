import { expect, test } from "vitest";
import { Competitors } from "../src/server/competitors.ts";
import { all, one, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { adAddress, pageIn } from "../src/shared/ads.ts";
import { later, testApp } from "./helpers/app.ts";
import { fakeNetworks } from "./helpers/fake-competitors.ts";
import { metaError } from "./helpers/fake-meta.ts";

const DAY = 86_400_000;
const PAGE = "100064123456789012";
interface Ad { id: string; page: string; name: string; text: string[]; title?: string; since: string; over?: boolean }

/** Meta's ad library, as its documentation describes it. */
function library(ads: Ad[]) {
  const state = { ads, key: "EAAlasting", open: true, asked: [] as URLSearchParams[], most: 100 };
  const net = fakeNetworks();
  net.onRequest = (url) => {
    const q = url.searchParams;
    if (url.pathname.endsWith("/oauth/access_token")) return q.get("client_secret") === "right" ? Response.json({ access_token: "EAAlasting", token_type: "bearer", expires_in: 5_184_000 }) : metaError(1, "Error validating client secret.");
    if (!url.pathname.endsWith("/ads_archive")) return undefined;
    state.asked.push(q);
    if (!state.open) return metaError(10, "Application does not have permission for this action");
    if (!state.key) return metaError(190, "Error validating access token");
    const pages = /^\[(\d+)\]$/.exec(q.get("search_page_ids") ?? "")?.[1];
    const fit = state.ads.filter((a) => (pages ? a.page === pages : `${a.name} ${a.text.join(" ")}`.toLowerCase().includes(q.get("search_terms")!.toLowerCase())) && (q.get("ad_active_status") !== "ACTIVE" || !a.over));
    const from = Number(q.get("after") ?? 0), list = fit.slice(from, from + state.most);
    return Response.json({
      data: list.map((a) => ({ id: a.id, page_id: a.page, page_name: a.name, ad_creative_bodies: a.text, ad_creative_link_titles: a.title ? [a.title] : undefined, ad_delivery_start_time: a.since, publisher_platforms: ["facebook", "instagram"] })),
      paging: { cursors: { after: String(from + list.length) }, ...(from + list.length < fit.length && { next: `https://graph.facebook.com/next?access_token=${state.key}` }) },
    });
  };
  return { state, net };
}
const keys = { appId: "123456", appSecret: "right", token: "EAAshort" };

function start(ads: Ad[]) {
  const { state, net } = library(ads);
  const ctx = testApp({ fetch: net.fetch });
  ctx.clock.now = Date.parse("2026-12-20T09:00:00Z");
  const c = new Competitors(ctx, new Llm(ctx));
  later(() => c.stop());
  const id = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('Soup House', '', '', 1)").id;
  return { ctx, c, id, state };
}

test("the number of a page is found in what people copy", () => {
  expect(pageIn(`https://www.facebook.com/ads/library/?active_status=active&country=ALL&view_all_page_id=${PAGE}`)).toBe(PAGE);
  expect(pageIn("facebook.com/profile.php?id=1000641234")).toBe("1000641234");
  expect(pageIn(` ${PAGE} `)).toBe(PAGE);
  for (const no of ["https://www.facebook.com/souphouse", `https://evil.example/?view_all_page_id=${PAGE}`, "soup", ""]) expect(pageIn(no)).toBeNull();
});

test("connecting: the secret is used once, the key is kept encrypted, and Meta's no is explained", async () => {
  const { ctx, c, id, state } = start([]);
  await expect(c.ads.connect({ ...keys, appSecret: "wrong" })).rejects.toThrow("App secret is not right");
  await expect(c.ads.find(id, "")).rejects.toThrow("not connected yet");
  state.open = false;
  await expect(c.ads.connect(keys)).rejects.toThrow("Confirm your identity at facebook.com/ID");
  expect(c.ads.library().connected).toBe(false);
  state.open = true;
  await c.ads.connect(keys);
  expect(c.ads.library()).toEqual({ connected: true, since: ctx.clock.now, endsAt: ctx.clock.now + 60 * DAY, problem: null });
  const kept = JSON.stringify(one(ctx.db, "SELECT * FROM ad_library"));
  expect(kept).not.toMatch(/EAA|right/);
  ctx.clock.now += 54 * DAY;
  expect(c.ads.library().problem).toContain("ends within a week");
  c.ads.disconnect();
  expect(one(ctx.db, "SELECT key FROM ad_library")).toEqual({ key: null });
});

test("the owner chooses the page, and from then on new, long and ended ads are told", async () => {
  const soup = { page: PAGE, name: "Soup House London" };
  const { ctx, c, id, state } = start([
    { ...soup, id: "11", text: ["Hot soup for {{product.name}}", "x"], title: "Lunch for £5", since: "2026-10-24" },
    { ...soup, id: "12", text: ["Hot soup for {{product.name}}"], title: "Lunch for £5", since: "2026-11-02" },
    { ...soup, id: "13", text: ["Old one"], since: "2026-05-01" },
    { ...soup, id: "14", text: ["Over already"], since: "2026-04-01", over: true },
    { page: "555555", name: "Bags", id: "21", text: ["A bag for your soup house"], since: "2026-12-01" },
  ]);
  await c.ads.connect(keys);
  expect((await c.ads.find(id, "")).map((p) => [p.id, p.name, p.ads])).toEqual([[PAGE, "Soup House London", 4], ["555555", "Bags", 1]]);
  expect(() => c.ads.link(id, "https://www.facebook.com/souphouse", "")).toThrow("view_all_page_id");
  c.ads.link(id, PAGE, "Soup House London");
  await c.ads.idle();
  // All digits of the number arrive, and nothing at the first look is news.
  expect(state.asked.at(-1)!.get("search_page_ids")).toBe(`[${PAGE}]`);
  expect(c.ads.viewOne(id)).toMatchObject({
    page: { id: PAGE }, note: null, ended: [],
    running: [{ text: "Old one", versions: 1, days: 233 }, { title: "Lunch for £5", text: "Hot soup for …", versions: 2, days: 57, where: ["Facebook", "Instagram"], url: adAddress("11") }],
  });
  expect(c.events.of(id)).toEqual([]);
  expect(c.ads.view()).toMatchObject({ rivals: [{ name: "Soup House", running: 2 }], open: [], longest: [{ text: "Old one" }, { versions: 2 }] });

  // Five days later: one more version, one new ad, one is gone, and one passes 60 days.
  ctx.clock.now += 5 * DAY;
  state.ads = [...state.ads.filter((a) => a.id !== "13"), { ...soup, id: "15", text: ["Hot soup for {{product.name}}"], title: "Lunch for £5", since: "2026-12-24" }, { ...soup, id: "16", text: ["Free bread this week"], since: "2026-12-24" }];
  state.most = 2;
  await c.tick();
  expect(c.events.of(id).map((e) => [e.kind, e.title, e.after]).sort()).toEqual([["ad", "A new ad on Facebook and Instagram", "Free bread this week"], ["ad", "An ad runs for 60 days already", "Lunch for £5\nHot soup for …"]]);
  expect(c.ads.viewOne(id)).toMatchObject({ running: [{ versions: 3 }, { text: "Free bread this week" }], ended: [{ text: "Old one", endedAt: ctx.clock.now }] });
  expect(JSON.stringify(c.material())).toContain("ads_running_now_on_facebook_and_instagram");
  // The same day again tells nothing twice, and asks nobody.
  const n = state.asked.length;
  await c.tick();
  expect([state.asked.length, c.events.of(id).length]).toEqual([n, 2]);

  ctx.clock.now += 2 * DAY;
  state.ads = [];
  await c.tick();
  expect(c.events.of(id)[0]).toMatchObject({ title: "No ads on Facebook and Instagram any more", weight: 1 });
  c.ads.unlink(id);
  expect(all(ctx.db, "SELECT * FROM competitor_ads")).toEqual([]);
});

test("a key that ended stops the reading, and connecting again goes on", async () => {
  const { ctx, c, id, state } = start([{ page: PAGE, name: "Soup House", id: "11", text: ["Soup"], since: "2026-12-01" }]);
  await c.ads.connect(keys);
  await c.ads.idle();
  c.ads.link(id, PAGE, "");
  await c.ads.idle();
  expect(c.ads.view().rivals).toMatchObject([{ page: "Soup House", running: 1 }]);
  state.key = "";
  ctx.clock.now += 2 * DAY;
  await c.tick();
  expect(c.ads.library().problem).toContain("Connect it again");
  // What was seen stays, and Meta is not asked every minute.
  const n = state.asked.length;
  await c.tick();
  expect([state.asked.length, c.ads.viewOne(id).running.length, c.events.of(id).length]).toEqual([n, 1, 0]);
  state.key = "EAAlasting";
  await c.ads.connect(keys);
  await c.ads.idle();
  expect(c.ads.library().problem).toBeNull();
  // Two competitors cannot have the same page.
  const other = run(ctx.db, "INSERT INTO competitors (name, site, about, created_at) VALUES ('Other', '', '', 1)").id;
  expect(() => c.ads.link(other, PAGE, "")).toThrow("belongs to Soup House already");
});

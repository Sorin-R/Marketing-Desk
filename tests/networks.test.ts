import { expect, test } from "vitest";
import { AREAS, filterNetworks, NOTHING, searchNetworks, suggestNetworks } from "../src/shared/find-networks.ts";
import { BEST, NETWORKS, USES, WORLDWIDE } from "../src/shared/networks.ts";

const find = (text: string) => searchNetworks(NETWORKS, text).found.map((n) => n.id);

test("the search finds names, countries, themes and types, also with everyday words", () => {
  expect(find("")).toHaveLength(NETWORKS.length);
  expect(find("albania")).toEqual(["bota-shqiptare"]);
  expect(find("japan")).toHaveLength(10);
  expect(find("japan blog").sort()).toEqual(["ameba", "hatena", "note", "qiita", "zenn"]);
  for (const [text, id] of [
    ["asia", "weibo"], ["europe", "jodel"], ["africa", "nairaland"], ["uk", "the-dots"], ["latin america", "voz-pe"], ["japanese", "note"], ["korea", "tistory"],
    ["cars", "drive2"], ["photography", "vsco"], ["photos", "flickr"], ["food", "smaker"], ["movies", "letterboxd"], ["memes", "9gag"], ["schoo", "dcard"], ["school", "skool"], ["education", "researchgate"], ["forum", "feddit-org"], ["messages", "telegram"], ["ads", "etsy"],
    ["twitter", "x"], ["devto", "devto"], ["dev.to", "devto"], ["book", "facebook"], ["sozluk", "uludag"], ["微博", "weibo"], ["ВКонтакте", "vk"],
  ] as const) expect(find(text), text).toContain(id);
});

test("the search does not find too much", () => {
  // Short words are taken at their beginning, and small words are ignored.
  expect(find("x").length).toBeLessThan(8);
  expect(find("dev.to")).toEqual(["devto"]);
  expect(find("cars and")).toEqual(["drive2"]);
  expect(find("art")).not.toContain("medium");
  expect(find("ads")).not.toContain("threads");
  expect(find("japan cars")).toEqual([]);
  expect(find("zzz")).toEqual([]);
});

test("a typing mistake still finds the network, and the app says so", () => {
  for (const [text, id] of [["instgram", "instagram"], ["tikotk", "tiktok"], ["facbook", "facebook"], ["fotography", "flickr"], ["pintrest", "pinterest"]] as const) {
    expect(searchNetworks(NETWORKS, text).guessed, text).toBe(true);
    expect(find(text), text).toContain(id);
  }
  expect(searchNetworks(NETWORKS, "instagram").guessed).toBe(false);
  // With four letters or fewer, a mistake could mean anything.
  expect(find("fozd")).toEqual([]);
});

test("the filters work together, and each choice says how many networks it would show", () => {
  const show = (wanted: Partial<typeof NOTHING>, ways?: Parameters<typeof filterNetworks>[2]) => filterNetworks(NETWORKS, { ...NOTHING, ...wanted }, ways);
  expect(show({}).found).toHaveLength(NETWORKS.length);
  expect(show({ theme: "Photography", country: WORLDWIDE }).found.map((n) => n.id).sort()).toEqual(["500px", "clickasnap", "flickr", "pixelfed", "vsco", "youpic"]);
  expect(show({ use: "messages" }).found.every((n) => n.uses.includes("messages"))).toBe(true);
  // A channel in Telegram is a post, a chat is a message.
  for (const use of ["posts", "messages"]) expect(show({ use }).found.map((n) => n.id)).toContain("telegram");
  expect(show({ use: "messages" }).found.map((n) => n.id)).not.toContain("facebook");
  expect(show({ country: "Europe", type: "forum" }).found.map((n) => n.id)).toEqual(expect.arrayContaining(["feddit-org", "tal-canal"]));
  expect(show({ how: "hand" }, (n) => (n.id === "reddit" ? ["hand"] : ["later"])).found.map((n) => n.id)).toEqual(["reddit"]);
  // Every number is what a click on that choice gives.
  const wanted = { q: "", use: "posts", country: "Asia", best: "video" };
  const { counts } = show(wanted);
  for (const [filter, numbers] of Object.entries(counts)) for (const [value, count] of numbers) expect(show({ ...wanted, [filter]: value }).found.length, `${filter} ${value}`).toBe(count);
  expect(counts.theme.size).toBeGreaterThan(1);
  expect(counts.theme.has("Cars")).toBe(false);
});

test("every network has the facts that the filters need", () => {
  const areas = new Set(Object.values(AREAS).flat());
  expect(NETWORKS.filter((n) => n.country !== WORLDWIDE && !areas.has(n.country)).map((n) => n.country)).toEqual([]);
  expect([...areas].filter((c) => !NETWORKS.some((n) => n.country === c))).toEqual([]);
  expect(NETWORKS.filter((n) => !n.uses.length || n.uses.some((u) => !(u in USES)) || !n.best.length || n.best.some((b) => !(b in BEST))).map((n) => n.id)).toEqual([]);
});

test("the assistant asks in whole phrases and gets the best matches first", () => {
  const first = suggestNetworks(NETWORKS, "photography networks in the UK").slice(0, 9).map((n) => n.id);
  expect(first).toEqual(expect.arrayContaining(["flickr", "vsco"]));
  expect(suggestNetworks(NETWORKS, "German forum")[0]!.id).toBe("feddit-org");
  expect(suggestNetworks(NETWORKS, "zzz")).toEqual([]);
});

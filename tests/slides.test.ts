import { expect, test } from "vitest";
import { all, run } from "../src/server/db.ts";
import { Llm } from "../src/server/llm/service.ts";
import { addMedia, allPictures, forPosts, getMedia, madePictures } from "../src/server/media.ts";
import { openings } from "../src/server/openings.ts";
import { createPost } from "../src/server/posts.ts";
import { openSeries, saveSeries, writeSlides } from "../src/server/slides.ts";
import { LEVELS, reading, splitOpening, withOpening } from "../src/shared/reading.ts";
import { cut, type Series, slideSays, slidesFrom, TEXT_MOST } from "../src/shared/slides.ts";
import { later, PNG, testApp } from "./helpers/app.ts";
import { likeOpenAi, serve, streamAnswer } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x05, 0x46, 0x04, 0x38, 1, 1, 0x11, 0, 0xff, 0xd9]);
const plan = (more: Partial<Series> = {}): Series => ({ slides: [{ id: "a", title: "One", text: "First words", picture: null }, { id: "b", title: "Two", text: "", picture: null }], look: "colour", colour: "#0a6e55", name: "Soup Shop", logo: null, shape: null, ...more });
async function ai(...answers: object[]) {
  const server = await serve(likeOpenAi(async (_, res) => streamAnswer(res, { text: JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]) })));
  later(server.close);
  const ctx = testApp(), llm = new Llm(ctx);
  llm.create({ provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "sk-test-0123456789", model: "fake-1", effort: "auto", priceIn: 2, priceOut: 10 });
  return { ctx, llm, asked: () => server.requests.at(-1)!.body };
}

test("a text becomes slides without an AI, in its own order and without hashtags", () => {
  const s = slidesFrom("", "Our soup takes a whole morning. First we fry the onions. They need time. Then comes the pumpkin. Stock follows. Come by from 6.50 € today!\n\n#soup #lunch");
  expect(s.map((x) => x.title)).toEqual(["Our soup takes a whole morning.", "First we fry the onions.", "They need time.", "Then comes the pumpkin.", "Stock follows.", "Come by from 6.50 € today!"]);
  expect(JSON.stringify(s)).not.toContain("#");
  // More sentences than slides: they share them, and none is lost.
  const many = slidesFrom("Title", Array.from({ length: 11 }, (_, i) => `Sentence number ${i + 1}.`).join(" "), 5);
  expect(many).toHaveLength(5);
  for (let i = 1; i <= 11; i++) expect(many.map((x) => `${x.title} ${x.text}`).join(" ")).toContain(`number ${i}.`);
  expect(slidesFrom("Three reasons", "Good to know:\n- Fresh\n- Warm\n- **Cheap**\nSee you soon.").map((x) => x.title)).toEqual(["Three reasons", "Fresh", "Warm", "Cheap", "See you soon."]);
  expect(slidesFrom("", "  \n#soup")).toEqual([]);
  expect(cut("word ".repeat(100), TEXT_MOST).length).toBeLessThanOrEqual(TEXT_MOST);
  expect(slideSays({ title: "Fresh", text: "Every day" }, 2, 6)).toBe("Slide 2 of 6. Fresh. Every day.");
});

test("the AI writes the words of the slides, and invents no figures", async () => {
  const { ctx, llm, asked } = await ai({ slides: [{ title: "Soup for lunch", text: "From 6 € at the counter. 98% of our guests come back." }, { title: "Only 3 left", text: "" }, { title: "Cooked slowly", text: "x".repeat(400) }, { title: "Come by", text: "" }] });
  const r = await writeSlides(ctx, llm, { title: "", text: "Soup from 6 € at the counter.", wish: "simple words", count: 4 });
  expect(r.slides).toHaveLength(3);
  expect(r.slides[0]).toEqual({ title: "Soup for lunch", text: "From 6 € at the counter." });
  expect(r.slides[1]!.text.length).toBeLessThanOrEqual(TEXT_MOST);
  expect(r.cost).toBeGreaterThan(0);
  expect(asked()).toContain("Write exactly 4 slides");
  expect(asked()).toContain("simple words");
  await expect(writeSlides(ctx, llm, { title: "", text: " ", wish: "", count: 4 })).rejects.toThrow("Write the text of the post first");
});

test("slides belong to their post, can be opened again, and do not fill the page Pictures", async () => {
  const ctx = testApp();
  const photo = await addMedia(ctx, "soup.png", PNG);
  const series = plan({ slides: [{ id: "a", title: "One", text: "First words", picture: photo.id }, { id: "b", title: "Two", text: "", picture: 999 }], logo: photo.id });
  const saved = await saveSeries(ctx, series, [JPG, JPG, JPG, JPG]);
  expect(saved.map((m) => [m.name, m.alt, m.series, m.ai, m.versions.length])).toEqual([["slide-1.jpg", "Slide 1 of 2. One. First words.", true, false, 1], ["slide-2.jpg", "Slide 2 of 2. Two.", true, false, 1]]);
  expect(photo.series).toBeUndefined();
  for (const list of [madePictures(ctx, 50), allPictures(ctx, 50), forPosts(ctx, 50)]) expect(list.some((m) => m.name.startsWith("slide"))).toBe(false);
  // Every slide knows the whole series. A picture that is gone leaves its place empty.
  const again = openSeries(ctx, saved[1]!.id);
  expect(again.series.slides.map((s) => [s.title, s.picture])).toEqual([["One", photo.id], ["Two", null]]);
  expect(again.series.logo).toBe(photo.id);
  expect(again.pictures.map((p) => p.id)).toEqual([photo.id]);
  expect(() => openSeries(ctx, photo.id)).toThrow("not part of a series");
  await expect(saveSeries(ctx, series, [JPG, JPG, JPG])).rejects.toThrow("Some slides are missing");
  await expect(saveSeries(ctx, series, [JPG, PNG])).rejects.toThrow("JPG");
  // Slides that no post took are gone after a day. Those of a post stay.
  createPost(ctx, { title: "", campaign: "", text: "Soup", mediaIds: [saved[0]!.id], targets: [], scheduledLocal: null }, "user", false);
  run(ctx.db, "UPDATE media SET created_at = created_at - 90000000");
  await saveSeries(ctx, plan(), [JPG, JPG]);
  expect(getMedia(ctx, saved[0]!.id).versions).toHaveLength(1);
  // The photo, the slide of the post, and the two new ones.
  expect(all(ctx.db, "SELECT id FROM media WHERE version_of IS NULL")).toHaveLength(4);
});

test("slides over the web: saved with their plan, refused without", async () => {
  const s = site();
  await s.login();
  const form = (p: unknown, n: number) => { const f = new FormData(); f.append("series", JSON.stringify(p)); for (let i = 0; i < n; i++) f.append("file", new File([JPG], "a.jpg")); return f; };
  const ok = await s.call("POST", "/api/series", form(plan(), 2));
  expect(ok.status).toBe(200);
  const [first] = ok.json as { id: number }[];
  expect((await s.call("GET", `/api/series/${first!.id}`)).json.series.name).toBe("Soup Shop");
  expect((await s.call("POST", "/api/series", form(plan({ colour: "red" }), 2))).status).toBe(400);
  expect((await s.call("POST", "/api/series", form(null, 2))).status).toBe(400);
  expect((await s.call("POST", "/api/series/write", { title: "", text: "", wish: "", count: 4 })).status).toBe(400);
});

test("the beginning of a text can be changed, and nothing else moves", () => {
  const text = "\nHello! Our new soup is here. It is warm.\n\nCome by.";
  const p = splitOpening(text);
  expect(p.opening).toBe("Hello! Our new soup is here.");
  expect(p.before + p.opening + p.rest).toBe(text);
  expect(withOpening(text, " What is warm? ")).toBe("\nWhat is warm? It is warm.\n\nCome by.");
  expect(withOpening("One line without an end\nand more", "New")).toBe("New\nand more");
  expect(splitOpening("")).toEqual({ before: "", opening: "", rest: "" });
});

test("the AI offers other beginnings, without the old one, twins and invented figures", async () => {
  const { ctx, llm, asked } = await ai({ openings: [
    { way: "question", text: "What tastes like home?" }, { way: "moment", text: "Our new soup is here!" }, { way: "fact", text: "9 of 10 guests love it." }, { way: "use", text: "what tastes like home" }, { way: "surprise", text: "Soup needs patience." },
  ] });
  const r = await openings(ctx, llm, { text: "Our new soup is here. It is warm.", network: "instagram" });
  expect(r.openings).toEqual([{ way: "question", text: "What tastes like home?" }, { way: "surprise", text: "Soup needs patience." }]);
  expect(asked()).toContain("The post goes to Instagram");
  await expect(openings(ctx, llm, { text: "  ", network: null })).rejects.toThrow("Write the text");
});

test("the check says how easy a text is, and what to change", () => {
  expect(reading("Our soup is warm. We cook it each morning. Come by and taste it today. It is good for you.")).toEqual({ level: "easy", tips: [] });
  const long = "The aforementioned establishment provides comprehensive nutritional opportunities throughout extraordinarily complicated circumstances, notwithstanding considerable organisational difficulties which management nevertheless continuously endeavours to counteract through professional communication and permanent qualification of all responsible participants.";
  const hard = reading(long);
  expect(LEVELS[hard.level!]).toBe("Hard to read");
  expect(hard.tips.map((t) => t.say).join(" ")).toMatch(/first line has \d+ characters.*This sentence has 3\d words/);
  expect(reading("Too short.")).toEqual({ level: null, tips: [] });
  // Web addresses and hashtags are no sentences, and a language without spaces gets no wrong mark.
  expect(reading(`Our soup is warm. We cook it each morning. Come by and taste it. https://soup.example/${"a".repeat(80)}`).level).not.toBe("hard");
  expect(reading("今日は新しいスープがあります。毎朝作ります。".repeat(6))).toEqual({ level: null, tips: [] });
  expect(reading("COME NOW AND TASTE THIS GREAT SOUP. We cook it each morning for you and your friends.").tips.map((t) => t.say)).toEqual(["Many words in capitals look like shouting."]);
});

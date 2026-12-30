import { expect, test } from "vitest";
import { all, one, run } from "../src/server/db.ts";
import { hearFilm } from "../src/server/llm/speech.ts";
import { Llm } from "../src/server/llm/service.ts";
import { captionsIn } from "../src/shared/captions.ts";
import { type Line, lineAt, linesIn, linesOf, partOf, phrases, quietest, SPEECH_RATE, type SpokenFilm, spread, srtOf, wordsOf } from "../src/shared/said.ts";
import { wavOf } from "../src/shared/sound.ts";
import { later, PNG, testApp } from "./helpers/app.ts";
import { clipsAnswer, likeOpenAi, openAiVoice, reply, serve, streamAnswer } from "./helpers/fake-services.ts";
import { phoneFilm } from "./helpers/films.ts";
import { site } from "./helpers/site.ts";

const RATE = SPEECH_RATE;
/** Sound with pauses: [seconds of voice, seconds of silence after it], with a little noise everywhere. */
function talk(...parts: [number, number][]): Float32Array {
  const out: number[] = [];
  for (const [voice, pause] of parts) {
    for (let i = 0; i < Math.round(voice * RATE); i++) out.push(0.3 * Math.sin(i * 0.08));
    for (let i = 0; i < Math.round(pause * RATE); i++) out.push(0.0005 * Math.sin(i * 1.3));
  }
  return Float32Array.from(out);
}
const say = (text: string, from: number, each = 0.4) => wordsOf(text).map((w, i) => ({ text: w, from: from + i * each, to: from + (i + 1) * each }));

test("only what is spoken is sent, in pieces that end in a pause", () => {
  const cut = phrases(talk([0, 2], [4, 1.5], [5, 3]), RATE);
  expect(cut.map((c) => [Math.round(c.from * 10) / 10, Math.round(c.to * 10) / 10])).toEqual([[1.9, 6.2], [7.4, 12.7]]);
  expect(phrases(new Float32Array(RATE * 5), RATE)).toEqual([]);
  // Somebody who never stops is cut anyway, and nothing gets lost in between.
  const long = phrases(talk([40, 0.5]), RATE);
  expect(long.every((c) => c.to - c.from <= 12.5)).toBe(true);
  for (const [i, c] of long.slice(1).entries()) expect(c.from).toBeCloseTo(long[i]!.to, 5);
  expect(quietest(talk([3, 0.6], [3, 0]), RATE, 1, 6)).toBeCloseTo(3.3, 0);
});

test("words keep their signs, in every language", () => {
  expect(wordsOf("It's well-known: soup,  at 7.50 €, “helps”.")).toEqual(["It's", " well-known:", " soup,", " at", " 7.50", " €,", " “helps”."]);
  expect(wordsOf("汤很好喝。").join("")).toBe("汤很好喝。");
  expect(wordsOf("  ")).toEqual([]);
});

test("a sentence starts where the voice starts again", () => {
  const sound = talk([0, 1], [3, 0.6], [2, 0.5]), words = spread("Good soup takes time. Nobody can hurry it.", sound, RATE);
  expect(words.map((w) => w.text).join("")).toBe("Good soup takes time. Nobody can hurry it.");
  expect(words[0]!.from).toBeCloseTo(1, 1);
  expect(words.find((w) => w.text === " Nobody")!.from).toBeCloseTo(4.6, 1);
  expect(words.at(-1)!.to).toBeCloseTo(6.6, 1);
  for (const [i, w] of words.entries()) { expect(w.to).toBeGreaterThan(w.from); if (i) expect(w.from).toBeGreaterThanOrEqual(words[i - 1]!.from); }
  // Even many words in a tiny sound all get a time.
  expect(spread("one two three four five", talk([0.05, 0]), RATE)).toHaveLength(5);
});

test("lines are short, end with a sentence, and stay a moment", () => {
  const lines = linesOf([...say("Good morning. Dr. Lee likes soup, and in the winter there is nothing better than a warm bowl of it.", 0), ...say("Yes!", 20)]);
  expect(lines[0]!.text).toBe("Good morning.");
  expect(lines[1]!.text).toMatch(/^Dr\. Lee likes soup,/);
  expect(lines.at(-1)!.text).toBe("Yes!");
  expect(lines.every((l) => l.text.length <= 42 && l.to - l.from <= 6)).toBe(true);
  expect(lines.map((l) => l.text).join(" ")).toBe("Good morning. Dr. Lee likes soup, and in the winter there is nothing better than a warm bowl of it. Yes!");
  for (const [i, l] of lines.slice(1).entries()) expect(l.from).toBeGreaterThanOrEqual(lines[i]!.to - 1e-9);
  expect(linesOf([])).toEqual([]);
});

const LINES: Line[] = [
  { from: 1, to: 4, text: "Welcome to our kitchen." }, { from: 4.2, to: 8, text: "Why does soup take a morning?" }, { from: 8.1, to: 14, text: "We start with the onions," },
  { from: 14, to: 20, text: "and they need twenty minutes." }, { from: 20.5, to: 27, text: "Nobody can hurry an onion." }, { from: 28, to: 33, text: "Now to the pumpkins." }, { from: 33.2, to: 39, text: "Take a small one." },
];
test("a file with subtitles that the networks can read", () => {
  const srt = srtOf(LINES);
  expect(srt.startsWith("1\n00:00:01,000 --> 00:00:04,000\nWelcome to our kitchen.\n\n2\n00:00:04,200 --> ")).toBe(true);
  expect(captionsIn(srt)).toHaveLength(LINES.length);
  expect(srtOf([{ from: 3661.5, to: 3662.25, text: "Late" }])).toContain("01:01:01,500 --> 01:01:02,250");
});

test("a clip does not begin with the end of the sentence before it", () => {
  const part = linesIn(LINES, 4, 27.4);
  expect(part.map((l) => l.text)).toEqual(LINES.slice(1, 5).map((l) => l.text));
  expect(part[0]!.from).toBeCloseTo(0.2);
  expect(lineAt(part, 0)).toBe("");
  expect(lineAt(LINES, 4.1)).toBe("Welcome to our kitchen.");
  expect(lineAt(LINES, 27.9)).toBe("");
  // It is moved to whole sentences, and gets longer or shorter where the length asks for it.
  expect(partOf(LINES, 3, 3, { least: 15, most: 30 }, 60)).toEqual({ from: 8, to: 27.4 });
  expect(partOf(LINES, 1, 6, { least: 10, most: 30 }, 60)).toEqual({ from: 4, to: 33.2 });
  expect(partOf(LINES, 9, 12, { least: 10, most: 30 }, 60)).toBeNull();
});

const TEXTS = ["Why does soup take a morning?", "We start with the onions.", "Nobody can hurry an onion.", "Now to the pumpkins.", "Take a small one."];
/** Each sentence has its own length, because the requests arrive in any order. */
const LONG = [3, 3.4, 3.8, 4.2, 4.6], heardIn = (seconds: number) => TEXTS[LONG.reduce((best, l, i) => (Math.abs(l + 0.3 - seconds) < Math.abs(LONG[best]! + 0.3 - seconds) ? i : best), 0)]!;
/** An app with an AI that hears these sentences. */
async function kitchen(say: (n: number, heard: string) => string | number = (_, heard) => heard) {
  let n = 0;
  const recordings: { name: string; type: string; size: number; keywords: string[] }[] = [], asked: string[] = [], hears = openAiVoice((seconds) => say(n++, heardIn(seconds)), recordings);
  const thinks = likeOpenAi((req, res) => {
    const system = String(req.json.messages[0].content), text = JSON.stringify(req.json.messages.at(-1).content).replaceAll("\\n", "\n");
    asked.push(system, text);
    return streamAnswer(res, { text: JSON.stringify({ clips: clipsAnswer(system, text) }) });
  });
  const server = await serve(async (req, res) => { if (!(await hears(req, res))) await thinks(req, res); });
  later(() => server.close());
  const w = site();
  await w.login();
  const connect = () => w.call("POST", "/api/llm/connections", { provider: "openai", baseUrl: `${server.url}/v1`, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1 });
  const send = (id: number, from: number, sound: Float32Array) => w.call("POST", `/api/films/${id}/heard?from=${from}`, wavOf(sound, RATE));
  return { w, connect, recordings, asked, send };
}
/** A sentence begins every 5 seconds: 25 seconds. */
const FIVE = talk(...LONG.map((l): [number, number] => [l, 5 - l]));

test("a film on the owner's computer is written down part by part, and nothing is paid twice", async () => {
  const { w, connect, recordings, send } = await kitchen();
  const film = (await w.call("POST", "/api/films", { name: "Talk.mp4", size: 900_000_000, seconds: 50 })).json as SpokenFilm;
  expect(film).toMatchObject({ name: "Talk.mp4", media: null, heard: 0, lines: null, clips: [] });
  expect((await w.call("GET", `/api/films/${film.id}`)).json.ears).toBeNull();
  expect((await send(film.id, 0, FIVE)).json.error).toMatch(/API key of OpenAI or Google Gemini/);
  await connect();
  expect((await w.call("GET", `/api/films/${film.id}`)).json.ears).toEqual({ name: "OpenAI", perMinute: 0.0045 });
  const half = (await send(film.id, 0, FIVE)).json as SpokenFilm;
  expect(half).toMatchObject({ heard: 25, lines: null });
  expect(recordings).toHaveLength(5);
  expect(half.cost).toBeCloseTo(5 * 0.0009, 6);
  // The answer got lost and the browser sends the same part again.
  expect((await send(film.id, 0, FIVE)).json).toMatchObject({ heard: 25 });
  expect(recordings).toHaveLength(5);
  // The same file, chosen once more, goes on where it stopped.
  expect((await w.call("POST", "/api/films", { name: "Talk.mp4", size: 900_000_000, seconds: 50.1 })).json).toMatchObject({ id: film.id, heard: 25 });
  const done = (await send(film.id, 25, FIVE)).json as SpokenFilm;
  expect(done.heard).toBe(50);
  expect(done.lines).toHaveLength(10);
  expect(done.lines!.map((l) => l.text)).toEqual([...TEXTS, ...TEXTS]);
  done.lines!.forEach((l, i) => { expect(Math.abs(l.from - i * 5)).toBeLessThan(0.2); });
  expect((await w.call("GET", "/api/films")).json.films).toMatchObject([{ id: film.id, name: "Talk.mp4", here: false, ready: true, clips: 0, made: 0 }]);
});

test("a part that did not work is asked for again, and the first ones stay", async () => {
  const { w, connect, send } = await kitchen((n, heard) => (n >= 5 && n < 10 ? 500 : heard));
  await connect();
  const { id } = (await w.call("POST", "/api/films", { name: "a.mp4", size: 5, seconds: 50 })).json;
  await send(id, 0, FIVE);
  expect((await send(id, 25, FIVE)).status).toBeGreaterThanOrEqual(400);
  expect((await w.call("GET", `/api/films/${id}`)).json.film).toMatchObject({ heard: 25, lines: null });
  expect((await w.call("POST", `/api/films/${id}/heard?from=25`, new Uint8Array(20))).json.error).toMatch(/did not arrive/);
  expect((await w.call("POST", `/api/films/${id}/suggest`, { length: "medium", count: 3, about: "" })).json.error).toMatch(/First have written down/);
  for (let i = 0; i < 5 && (await w.call("GET", `/api/films/${id}`)).json.film.lines === null; i++) await send(id, 25, FIVE);
  expect((await w.call("GET", `/api/films/${id}`)).json.film.heard).toBe(50);
});

test("silence costs nothing, and a very long film is refused", async () => {
  const { w, connect, recordings, send } = await kitchen();
  await connect();
  const { id } = (await w.call("POST", "/api/films", { name: "quiet.mp4", size: 5, seconds: 20 })).json;
  expect((await send(id, 0, new Float32Array(RATE * 20))).json).toMatchObject({ heard: 20, lines: [], cost: 0 });
  expect(recordings).toEqual([]);
  expect((await w.call("POST", `/api/films/${id}/suggest`, { length: "medium", count: 3, about: "" })).json.error).toMatch(/Nobody speaks/);
  expect((await w.call("POST", "/api/films", { name: "x.mp4", size: 5, seconds: 4 * 3600 })).json.error).toMatch(/longer than 3 hours/);
});

/** A film that is written down: the 50 seconds from above, with the known lines. */
async function heard() {
  const k = await kitchen();
  await k.connect();
  const { id } = (await k.w.call("POST", "/api/films", { name: "Talk.mp4", size: 9, seconds: 50 })).json;
  await k.send(id, 0, FIVE);
  const film = (await k.send(id, 25, FIVE)).json as SpokenFilm, at = `/api/films/${id}`;
  return { ...k, id, film, at, now: async () => (await k.w.call("GET", at)).json.film as SpokenFilm };
}

test("the owner corrects the lines, but not over the changes of another window", async () => {
  const { w, film, at } = await heard();
  const lines = [{ ...film.lines![1]!, text: "  We begin with\nthe onions. " }, { ...film.lines![0]!, to: 99 }, { from: 9, to: 9.5, text: "   " }];
  const saved = (await w.call("PUT", `${at}/lines`, { lines, updatedAt: film.updatedAt })).json as SpokenFilm;
  expect(saved.lines!.map((l) => l.text)).toEqual([TEXTS[0], "We begin with\nthe onions."]);
  expect(saved.lines![0]!.to).toBeLessThanOrEqual(saved.lines![1]!.from);
  expect((await w.call("PUT", `${at}/lines`, { lines, updatedAt: film.updatedAt })).status).toBe(409);
});

test("the AI suggests parts from whole sentences, and what the owner chose or made stays", async () => {
  const { w, asked, film, at, now } = await heard();
  const first = (await w.call("POST", `${at}/suggest`, { length: "short", count: 2, about: "Tips about onions" })).json as SpokenFilm;
  expect(first.clips).toHaveLength(2);
  expect(first.clips[0]).toMatchObject({ own: false, file: null, title: "Why does soup take a morning?" });
  expect(first.cost).toBeGreaterThan(film.cost);
  expect(asked[0]).toMatch(/Choose at most 2 parts\. Each one lasts 10 to 30 seconds/);
  expect(asked[1]).toContain("Tips about onions");
  expect(asked[1]).toContain("1 [0:00] Why does soup take a morning?");
  for (const c of first.clips) { expect(c.to - c.from).toBeGreaterThanOrEqual(9.9); expect(c.to - c.from).toBeLessThanOrEqual(30.5); }
  const [one1, two] = first.clips;
  // Changed by the owner, so it is theirs now.
  await w.call("PUT", `${at}/clips/${one1!.id}`, { from: one1!.from, to: one1!.to - 1, title: "Onions" });
  const again = (await w.call("POST", `${at}/suggest`, { length: "short", count: 3, about: "" })).json as SpokenFilm;
  expect(again.clips.find((c) => c.id === one1!.id)).toMatchObject({ title: "Onions", own: true });
  expect(again.clips.some((c) => c.id === two!.id)).toBe(false);
  for (const c of again.clips.slice(1)) expect(Math.min(c.to, one1!.to - 1) - Math.max(c.from, one1!.from)).toBeLessThan(5);
  expect((await w.call("DELETE", `${at}/clips/${one1!.id}`)).json.clips.some((c: { id: number }) => c.id === one1!.id)).toBe(false);
  expect((await now()).clips).toHaveLength(again.clips.length - 1);
});

test("a finished clip becomes a video of the owner, with its own subtitles for free", async () => {
  const { w, at, recordings, now } = await heard();
  expect((await w.call("POST", `${at}/clips`, { from: 10, to: 11, title: "" })).json.error).toMatch(/at least 3 seconds/);
  expect((await w.call("POST", `${at}/clips`, { from: 0, to: 999, title: "All" })).json.clips[0]).toMatchObject({ from: 0, to: 50, own: true });
  const clip = (await w.call("POST", `${at}/clips`, { from: 5, to: 9, title: "Onions first" })).json.clips[1];
  const file = `${at}/clips/${clip.id}/file`, mp4 = phoneFilm({ count: 120 });
  expect((await w.call("POST", `${file}?from=5&to=12`, mp4)).json.error).toMatch(/changed in the meantime/);
  expect((await w.call("POST", `${file}?from=5&to=9`, PNG)).json.error).toMatch(/MP4/);
  expect((await w.call("POST", `${file}?from=5&to=9`, phoneFilm({ count: 60 }))).json.error).toMatch(/not as long/);
  const made = ((await w.call("POST", `${file}?from=5&to=9`, mp4)).json as SpokenFilm).clips[1]!;
  expect(made.file).toMatchObject({ name: "Onions first.mp4", mime: "video/mp4" });
  expect(JSON.parse(one<{ made: string }>(w.ctx.db, "SELECT made FROM media WHERE id = ?", made.file!.id)!.made)).toMatchObject({ said: "We start with the onions." });
  // It stands among the videos that were uploaded.
  expect(JSON.stringify((await w.call("GET", "/api/videos")).json.clips)).toContain("Onions first.mp4");
  const paid = recordings.length, own = (await w.call("POST", "/api/films", { media: made.file!.id })).json as SpokenFilm;
  expect(own.lines).toMatchObject([{ text: "We start with the onions." }]);
  expect(own.lines![0]!.from).toBeLessThan(0.3);
  expect(recordings).toHaveLength(paid);
  // Made again, the unused file goes. With other times, the file is no longer this clip, but it stays.
  const twice = ((await w.call("POST", `${file}?from=5&to=9`, phoneFilm({ count: 119 }))).json as SpokenFilm).clips[1]!;
  expect(twice.file!.id).not.toBe(made.file!.id);
  await w.call("PUT", `${at}/clips/${clip.id}`, { from: 5, to: 9.5, title: "Onions first" });
  expect((await now()).clips[1]!.file).toBeNull();
  expect(one(w.ctx.db, "SELECT id FROM media WHERE id = ?", twice.file!.id)).toBeTruthy();
  // Without the words, the finished clips stay too.
  expect((await w.call("DELETE", at)).json).toEqual({ ok: true });
  expect((await w.call("GET", at)).status).toBe(404);
  expect(one(w.ctx.db, "SELECT id FROM media WHERE id = ?", twice.file!.id)).toBeTruthy();
  expect(all(w.ctx.db, "SELECT id FROM film_clips WHERE film_id = ?", 1)).toEqual([]);
});

test("a video in the app: one entry for each, and the words go with it", async () => {
  const { w } = await kitchen();
  const film = (await w.call("POST", "/api/videos/clips?name=a.mov", phoneFilm({ count: 120, brand: "qt  " }))).json as { id: number };
  const a = (await w.call("POST", "/api/films", { media: film.id })).json as SpokenFilm;
  expect(a).toMatchObject({ media: { id: film.id }, seconds: 4 });
  expect((await w.call("POST", "/api/films", { media: film.id })).json.id).toBe(a.id);
  // Only opened, nothing done: it stands among the uploaded videos anyway.
  expect((await w.call("GET", "/api/films")).json.films).toEqual([]);
  run(w.ctx.db, "DELETE FROM media WHERE id = ?", film.id);
  expect((await w.call("GET", `/api/films/${a.id}`)).status).toBe(404);
  const form = new FormData();
  form.set("file", new File([PNG], "a.png"));
  const picture = (await w.call("POST", "/api/media", form)).json;
  expect((await w.call("POST", "/api/films", { media: picture.id })).json.error).toMatch(/Choose a video/);
});

test("another business and strangers see nothing of it", async () => {
  const { w, id, at } = await heard();
  const other = (await w.call("POST", "/api/businesses", { name: "Harbour" })).json;
  const key = other.id ?? other.business?.id;
  expect((await w.call("GET", `/api/b/${key}/films`)).json.films).toEqual([]);
  expect((await w.call("GET", `/api/b/${key}/films/${id}`)).status).toBe(404);
  w.forget();
  for (const [method, url] of [["GET", "/api/films"], ["GET", at], ["DELETE", at], ["POST", `${at}/suggest`], ["POST", `${at}/heard?from=0`]] as const) expect((await w.call(method, url, method === "POST" ? {} : undefined)).status).toBe(401);
});

test("Google says when each word comes, also behind letters that are longer than a byte", async () => {
  const text = "Grüße aus der Küche. “Soup” hilft!", bytes = (s: string) => Buffer.byteLength(s), orders: any[] = [];
  const list: [string, number, number][] = [["Grüße", 0.1, 0.6], ["aus", 0.6, 0.8], ["der", 0.8, 0.9], ["Küche", 0.9, 1.4], ["Soup", 2, 2.4], ["hilft", 2.4, 2.9]];
  let exact = true;
  const server = await serve((req, res) => {
    orders.push(req.json);
    const annotations = exact ? list.map(([word, a, b]) => { const start = bytes(text.slice(0, text.indexOf(word))); return { type: "word_info", text: word, start_offset: `${a.toFixed(3)}s`, end_offset: `${b.toFixed(3)}s`, start_index: start, end_index: start + bytes(word) }; }) : [];
    reply(res, 200, { id: "int_1", object: "interaction", model: req.json.model, status: "completed", created: "2026-12-30T12:00:00Z", updated: "2026-12-30T12:00:02Z", steps: [{ type: "model_output", content: [{ type: "text", text, annotations }] }], usage: { total_input_tokens: 100, total_output_tokens: 20, total_tokens: 120 } });
  });
  later(() => server.close());
  const llm = new Llm(testApp());
  llm.create({ provider: "gemini", baseUrl: server.url, apiKey: "k-0123456789", model: "gemini-x", effort: "auto" });
  const costs: number[] = [], wav = wavOf(talk([3, 0.5]), RATE), words = await hearFilm(llm, wav, ["Corner <Kitchen>"], undefined, (n) => costs.push(n));
  expect(words.map((w) => w.text)).toEqual(["Grüße", " aus", " der", " Küche.", " “Soup”", " hilft!"]);
  expect(words.map((w) => [w.from, w.to])).toEqual(list.map(([, a, b]) => [a, b]));
  expect(orders).toMatchObject([{ model: "gemini-transcribe-1", store: false, generation_config: { transcription_config: { mode: { type: "verbatim", timestamp_granularities: ["word"] }, custom_vocabulary: ["Corner Kitchen"] } } }]);
  expect(costs[0]).toBeCloseTo((100 * 1.25 + 20 * 7.5) / 1e6, 9);
  // Without times, the app works them out.
  exact = false;
  const guess = await hearFilm(llm, wav, []);
  expect(guess.map((w) => w.text).join("")).toBe(text);
  expect(guess.at(-1)!.to).toBeLessThanOrEqual(3.5);
});

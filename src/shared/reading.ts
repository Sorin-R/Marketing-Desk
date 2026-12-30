/** How easy a text is to read, and where it begins. Works without an AI, in every language. */

export interface Tip { say: string; /** The place in the text that this is about. */ about: string }
export interface Reading { /** null: too short to say, or a language that writes without spaces. */ level: "easy" | "fine" | "hard" | null; tips: Tip[] }
export const LEVELS = { easy: "Easy to read", fine: "Quite easy to read", hard: "Hard to read" } as const;

/** Networks show about this much before people have to press “more”. */
export const FIRST_LOOK = 125;
const LONG_SENTENCE = 25;
const LONG_BLOCK = 450;
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

const segments = (text: string, granularity: "sentence" | "word" | "grapheme") => [...new Intl.Segmenter(undefined, { granularity }).segment(text)];
const wordsOf = (text: string) => segments(text, "word").filter((s) => s.isWordLike).map((s) => s.segment);
const start = (text: string) => { const w = text.trim().split(/\s+/); return w.length > 8 ? `${w.slice(0, 8).join(" ")}…` : w.join(" "); };

export function reading(text: string): Reading {
  // Nobody reads a web address or a row of hashtags as a sentence.
  const plain = text.replace(/https?:\/\/\S+/g, "").replace(/(?<![\p{L}\p{N}])[#@][\p{L}\p{N}_.]+/gu, "").replace(/[*_`]+/g, "").replace(/^#{1,6}\s+/gm, "");
  const spaced = (plain.match(NO_SPACES)?.length ?? 0) < plain.length * 0.2;
  const words = wordsOf(plain);
  const lines = segments(plain, "sentence").map((s) => s.segment.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
  const counted = lines.map((s) => ({ s, n: wordsOf(s).length }));
  const tips: Tip[] = [];

  const first = text.trim().split("\n")[0]!.trim(), letters = segments(first, "grapheme").length;
  if (spaced && letters > FIRST_LOOK) tips.push({ say: `The first line has ${letters} characters. Most apps show only about ${FIRST_LOOK} before people press “more”, so the main point belongs at the very start.`, about: start(first) });
  if (spaced) for (const { s, n } of counted.filter((x) => x.n > LONG_SENTENCE).sort((a, b) => b.n - a.n).slice(0, 2)) tips.push({ say: `This sentence has ${n} words. Two shorter ones are easier to read.`, about: start(s) });
  const block = text.split(/\n\s*\n|\n/).find((p) => p.length > LONG_BLOCK);
  if (block) tips.push({ say: "This part is one long block. An empty line in the middle gives the eyes a rest.", about: spaced ? start(block) : `${block.trim().slice(0, 16)}…` });
  const loud = words.filter((w) => w.length > 3 && w === w.toUpperCase() && w !== w.toLowerCase());
  if (loud.length >= 3) tips.push({ say: "Many words in capitals look like shouting.", about: loud.slice(0, 3).join(", ") });

  if (!spaced || words.length < 12) return { level: null, tips: tips.slice(0, 3) };
  const average = words.length / Math.max(1, lines.length);
  // The LIX number of Björnsson: long sentences and long words make a text hard, in most languages with an alphabet.
  const lix = average + (100 * words.filter((w) => [...w].length > 6).length) / words.length;
  return { level: average > 22 || lix > 60 ? "hard" : average <= 14 && lix <= 46 ? "easy" : "fine", tips: tips.slice(0, 3) };
}

/** Where the text begins: its first sentence, or the first two when the first is only “Hello!”. The three parts together are the text. */
export function splitOpening(text: string): { before: string; opening: string; rest: string } {
  const before = /^\s*/.exec(text)![0];
  const line = text.slice(before.length).split("\n")[0]!;
  let opening = "";
  for (const { segment } of segments(line, "sentence")) {
    opening += segment;
    if (opening.trim().length >= 15) break;
  }
  opening = opening.trimEnd();
  return { before, opening, rest: text.slice(before.length + opening.length) };
}
export const withOpening = (text: string, opening: string): string => { const p = splitOpening(text); return p.before + opening.trim() + p.rest; };

export const WAYS = { question: "A question", moment: "A small scene", use: "What people get", fact: "A fact", surprise: "Something unexpected" } as const;
export type Way = keyof typeof WAYS;
export const WAY_IDS = Object.keys(WAYS) as [Way, ...Way[]];
export interface Opening { way: Way; text: string }

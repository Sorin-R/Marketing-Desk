/** What is said in a film: when each word comes, the subtitles made from it, and good places to cut. Nothing here needs an AI. */
import type { MediaItem } from "./types.ts";

export interface Word { text: string; from: number; to: number }
/** A line under the picture. Times are in seconds from the start of the film. */
export interface Line { from: number; to: number; text: string }

/** Speech needs no better sound than this. */
export const SPEECH_RATE = 16_000;
/** So much is sent to be written down at once. If something breaks off, only this much is lost. */
export const HEARD_PART = 240;
/** The longest film that is written down. */
export const MOST_HEARD = 3 * 3600;

const STEP = 0.02;
interface Loud { parts: number[]; speaks: (part: number) => boolean }
/** How loud every fiftieth of a second is, and what counts as a sound in this recording. */
function loudness(samples: Float32Array, rate: number): Loud {
  const step = Math.round(rate * STEP);
  const parts = Array.from({ length: Math.floor(samples.length / step) }, (_, i) => {
    let sum = 0;
    for (let j = i * step; j < (i + 1) * step; j++) sum += samples[j]! ** 2;
    return Math.sqrt(sum / step);
  });
  const sorted = parts.toSorted((a, b) => a - b), of = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? 0;
  // Between the noise of the room and the voice, nearer to the noise.
  const [low, high] = [of(0.1), of(0.95)], line = high < 0.003 ? Infinity : Math.max(0.0025, low > high * 0.5 ? 0 : low + (high - low) * 0.12);
  return { parts, speaks: (p) => p >= line };
}

/** Stretches with sound, each short enough for one request. Long ones are cut where it is quietest, and everything else is not sent. */
export function phrases(samples: Float32Array, rate: number, longest = 12): { from: number; to: number }[] {
  const { parts, speaks } = loudness(samples, rate);
  const total = samples.length / rate, PAUSE = 0.3, most = Math.round(longest / STEP);
  const runs: [number, number][] = [];
  parts.forEach((p, i) => {
    if (!speaks(p)) return;
    const last = runs.at(-1);
    if (last && (i - last[1]) * STEP < PAUSE) last[1] = i + 1;
    else runs.push([i, i + 1]);
  });
  const cut: [number, number][] = [];
  for (let [from, to] of runs.filter(([a, b]) => (b - a) * STEP >= 0.08)) {
    while (to - from > most) {
      let best = from + most;
      for (let i = from + Math.round(most * 0.5), low = Infinity; i < from + most; i++) {
        const quiet = parts.slice(i - 4, i + 5).reduce((n, x) => n + x, 0);
        if (quiet < low) { low = quiet; best = i; }
      }
      cut.push([from, best]);
      from = best;
    }
    cut.push([from, to]);
  }
  // A single word alone is hard to understand, so short ones go together with the next one.
  const joined: [number, number][] = [];
  for (const [from, to] of cut) {
    const last = joined.at(-1);
    if (last && (last[1] - last[0]) * STEP < 3 && (from - last[1]) * STEP < 1 && to - last[0] <= most) last[1] = to;
    else joined.push([from, to]);
  }
  return joined.map(([from, to], i) => ({
    from: Math.max(joined[i - 1] ? (joined[i - 1]![1] * STEP + from * STEP) / 2 : 0, from * STEP - 0.15),
    to: Math.min(joined[i + 1] ? (joined[i + 1]![0] * STEP + to * STEP) / 2 : total, to * STEP + 0.2),
  }));
}

/** The best place to cut the sound between these two moments: the middle of the quietest quarter of a second. */
export function quietest(samples: Float32Array, rate: number, from: number, to: number): number {
  const { parts } = loudness(samples, rate), wide = Math.round(0.25 / STEP);
  let best = to, low = Infinity;
  for (let i = Math.floor(from / STEP); i + wide <= Math.min(parts.length, Math.floor(to / STEP)); i++) {
    const n = parts.slice(i, i + wide).reduce((a, b) => a + b, 0);
    if (n < low) { low = n; best = (i + wide / 2) * STEP; }
  }
  return best;
}

/** Words as they stand in the text, with the signs behind them. Also for languages that write without spaces. A space in front belongs to the word. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  let gap = "";
  for (const { segment, isWordLike } of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text.replace(/\s+/g, " ").trim())) {
    if (/^\s+$/.test(segment)) { gap = " "; continue; }
    const last = out.length - 1;
    // Signs without a space in front belong to the word before. So does "s" in "it's" and the second half of "well-known".
    if (last >= 0 && !gap && (!isWordLike || /[\p{L}\p{N}][-'’.,:/@&]$/u.test(out[last]!) || !/[\p{L}\p{N}]$/u.test(out[last]!) && !/[\p{L}\p{N}]/u.test(out[last]!))) out[last] += segment;
    else out.push(gap + segment);
    gap = "";
  }
  return out;
}

const ENDS = /[.!?…。！？]["'”’»)]*$/u, RESTS = /[,;:–—、，；：]["'”’»)]*$/u;
/** "Dr." and "J." end no sentence. */
const SHORTENED = /^\s?(?:\p{Lu}|[Mm]rs?|[Dd]r|[Ss]t|e\.g|i\.e|z\.B)\.$/u;
const ends = (word: string) => ENDS.test(word) && !SHORTENED.test(word);

/**
 * Gives every word of a text its time, when only the text is known. Long words take longer, nobody speaks in a pause,
 * and where a sentence ends there usually is one.
 */
export function spread(text: string, samples: Float32Array, rate: number, from = 0, to = samples.length / rate): Word[] {
  const words = wordsOf(text);
  if (!words.length) return [];
  const { parts, speaks } = loudness(samples.subarray(Math.floor(from * rate), Math.ceil(to * rate)), rate);
  let heard = parts.flatMap((p, i) => (speaks(p) ? [i] : []));
  if (heard.length < words.length) heard = parts.map((_, i) => i);
  if (!heard.length) heard = [0];
  const weight = words.map((w) => 1.5 + [...w.trim()].length), before = [0];
  for (const w of weight) before.push(before.at(-1)! + w);
  const all = before.at(-1)!;
  /** Places in `heard` before which it was quiet for a moment. */
  const pauses = heard.flatMap((h, i) => (i && (h - heard[i - 1]!) * STEP >= 0.12 ? [{ i, long: Math.min(1, (h - heard[i - 1]!) * STEP) }] : []));
  // Fixed points: word number and place in the sound. Between them the words are spread evenly.
  const fixed: [number, number][] = [[0, 0]];
  words.forEach((w, n) => {
    if (n === words.length - 1 || !(ends(w) || RESTS.test(w))) return;
    const [word, place] = fixed.at(-1)!, guess = place + ((before[n + 1]! - before[word]!) / (all - before[word]!)) * (heard.length - place), far = (ends(w) ? 1.3 : 0.7) / STEP;
    const best = pauses.filter((p) => p.i > place && Math.abs(p.i - guess) < far).map((p) => ({ i: p.i, good: p.long * 2 - Math.abs(p.i - guess) / far })).sort((a, b) => b.good - a.good)[0];
    if (best && best.good > -0.4) fixed.push([n + 1, best.i]);
  });
  fixed.push([words.length, heard.length]);
  return fixed.slice(1).flatMap(([until, end], k) => {
    const [first, start] = fixed[k]!, share = (n: number) => start + ((before[n]! - before[first]!) / (before[until]! - before[first]!)) * (end - start);
    return words.slice(first, until).map((text, i) => {
      const a = heard[Math.min(heard.length - 1, Math.floor(share(first + i)))]!, b = heard[Math.max(0, Math.min(heard.length, Math.ceil(share(first + i + 1))) - 1)]!;
      return { text, from: from + a * STEP, to: Math.min(to, from + (Math.max(a, b) + 1) * STEP) };
    });
  });
}

/** Letters as wide as two others. */
const wide = (t: string) => [...t].reduce((n, c) => n + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 2 : 1), 0);
export const LINE = 42;
/** Nobody wants to look at the same words for longer. */
const LONG = 5.5;
/** Lines that people can read in time. A sentence starts a new line, and a pause does too. Long sentences are cut into parts of about the same length. */
export function linesOf(words: Word[], most = LINE): Line[] {
  const out: Line[] = [];
  const width = (list: Word[]) => wide(list.map((w) => w.text).join("").trim());
  const put = (list: Word[]) => {
    const all = width(list), long = list.at(-1)!.to - list[0]!.from, many = Math.ceil(Math.max(all / most, long / LONG));
    if (many > 1 && list.length > 1) {
      // After a comma is a better place than after any other word.
      let best = 1, least = Infinity;
      for (let n = 1; n < list.length; n++) {
        const w = width(list.slice(0, n));
        if (n > 1 && w > most) break;
        const off = Math.abs(w - all / many) / most - (RESTS.test(list[n - 1]!.text) ? 0.3 : 0);
        if (off < least) { least = off; best = n; }
      }
      put(list.slice(0, best));
      return put(list.slice(best));
    }
    out.push({ from: list[0]!.from, to: list.at(-1)!.to, text: list.map((w) => w.text).join("").trim() });
  };
  let row: Word[] = [];
  for (const w of words) {
    if (row.length && w.from - row.at(-1)!.to > 0.7) put(row.splice(0));
    row.push(w);
    if (ends(w.text)) put(row.splice(0));
  }
  if (row.length) put(row);
  // A very short line stays a little longer, if nothing comes right after it.
  return out.map((l, i) => ({ ...l, to: Math.max(l.to, Math.min(l.from + 1, out[i + 1]?.from ?? Infinity)) }));
}

/** The lines of one part of a film, with times from the start of that part. */
export const linesIn = (lines: Line[], from: number, to: number): Line[] =>
  lines.filter((l) => Math.min(l.to, to) - Math.max(l.from, from) > Math.min(0.25, (l.to - l.from) / 2)).map((l) => ({ text: l.text, from: Math.max(0, l.from - from), to: Math.min(to, l.to) - from }));
/** What stands on the screen at this moment. Between two lines that follow each other nothing flickers. */
export function lineAt(lines: Line[], at: number): string {
  const i = lines.findLastIndex((l) => l.from <= at + 1e-6);
  if (i < 0) return "";
  const l = lines[i]!, next = lines[i + 1]?.from ?? Infinity;
  return at < (next - l.to < 0.5 ? next : l.to + 0.25) ? l.text : "";
}

const time = (s: number) => {
  const ms = Math.round(s * 1000), two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`;
};
/** A subtitle file that every network and player reads. */
export const srtOf = (lines: Line[]): string => lines.map((l, i) => `${i + 1}\n${time(l.from)} --> ${time(l.to)}\n${l.text.replace(/\s*\n\s*/g, "\n").trim()}\n`).join("\n");

/** How long a clip may be, in seconds. */
export const CLIP_LENGTHS = { short: { name: "Up to 30 seconds", least: 10, most: 30 }, medium: { name: "20 to 60 seconds", least: 20, most: 60 }, long: { name: "45 to 90 seconds", least: 45, most: 90 } } as const;
export type ClipLength = keyof typeof CLIP_LENGTHS;
export const SHORTEST_CLIP = 3;
/** A longer film would look bad in a file of 50 MB. */
export const LONGEST_CLIP = 300;
export const MOST_CLIPS = 8;

/** The part of the film from this line to that one, as whole sentences and not longer than allowed. null when nothing fits. */
export function partOf(lines: Line[], first: number, last: number, { least, most }: { least: number; most: number }, seconds: number): { from: number; to: number } | null {
  if (!lines[first] || last < first) return null;
  const done = (i: number) => ENDS.test(lines[i]!.text) || !lines[i + 1] || lines[i + 1]!.from - lines[i]!.to > 0.7;
  // It starts where a sentence starts, if that is not far away.
  let a = first;
  for (let i = first; i > Math.max(0, first - 3); i--) { if (done(i - 1)) { a = i; break; } }
  if (a > 0 && !done(a - 1)) a = first;
  let b = Math.min(last, lines.length - 1);
  const length = () => lines[b]!.to - lines[a]!.from;
  while (b < lines.length - 1 && (length() < least || !done(b)) && lines[b + 1]!.to - lines[a]!.from <= most) b++;
  if (length() > most) {
    while (b > a && length() > most) b--;
    let c = b;
    while (c > a && !done(c)) c--;
    if (done(c) && lines[c]!.to - lines[a]!.from >= Math.min(least, most / 2)) b = c;
  }
  // A little air before and after, but no sound of the neighbours.
  const from = Math.max(0, lines[a - 1] ? Math.max(lines[a]!.from - 0.2, Math.min(lines[a]!.from, lines[a - 1]!.to)) : lines[a]!.from - 0.2);
  const to = Math.min(seconds, lines[b + 1] ? Math.max(lines[b]!.to, Math.min(lines[b]!.to + 0.4, lines[b + 1]!.from)) : lines[b]!.to + 0.4, from + most + 0.5);
  return to - from >= SHORTEST_CLIP ? { from: Math.round(from * 100) / 100, to: Math.round(to * 100) / 100 } : null;
}

/** A film whose words are written down, or will be. The film itself may stay on the owner's computer. */
export interface SpokenFilm {
  id: number;
  name: string;
  /** null: the file was never sent here. The owner chooses it again on a new visit. */
  media: MediaItem | null;
  size: number;
  seconds: number;
  /** So far it is written down, in seconds. */
  heard: number;
  /** null: not all of it is written down yet. */
  lines: Line[] | null;
  /** The owner has corrected them. */
  edited: boolean;
  clips: FilmClip[];
  /** Dollars so far. */
  cost: number;
  updatedAt: number;
}
export interface FilmClip { id: number; from: number; to: number; title: string; why: string; /** The owner chose or changed it. */ own: boolean; file: MediaItem | null }
export interface FilmCard { id: number; name: string; /** The file is in the app. */ here: boolean; seconds: number; heard: number; ready: boolean; clips: number; made: number; updatedAt: number }
/** Who writes down what is said, and what it costs. null: nobody can. */
export interface Ears { name: string; perMinute: number }

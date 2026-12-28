/** Sound as plain numbers: how music lies under a video, and how a recorded voice is made ready. The preview and the finished video use the same rules. */
import type { Timed } from "./videos.ts";
import { BREATH } from "./videos.ts";

/** A line through a video: at this second, music is this loud. Between two points it changes evenly. */
export interface Point { at: number; level: number }
/** A time in which something else has to be heard. */
export interface Quiet { from: number; to: number; level: number }

/** So loud is the music while somebody speaks, and while a film with its own sound is shown. */
export const UNDER_WORDS = 0.22;
export const UNDER_FILM = 0.5;
const COMES = 0.4, GOES = 1.6, SOFT = 0.35;
/** Between two sentences the music does not jump up for a moment. */
const PAUSE = 1.3;

/** When the music has to make room. `spoken` gives the seconds of the voice in a scene, and 0 without one. */
export const quietTimes = (scenes: Timed[], spoken: (id: string) => number, hums: (id: string) => boolean): Quiet[] =>
  scenes.flatMap(({ scene, start, length }) => {
    const words = spoken(scene.id);
    return [
      ...(words > 0 ? [{ from: start + BREATH, to: start + BREATH + words, level: UNDER_WORDS }] : []),
      ...(scene.clip?.sound && hums(scene.id) ? [{ from: start, to: start + Math.min(scene.clip.length, length), level: UNDER_FILM }] : []),
    ];
  });

/** How loud the music is during the whole video. It comes softly, goes softly at the end, and makes room in between. */
export function musicLine(quiet: Quiet[], total: number): Point[] {
  if (total <= 0) return [];
  const joined: Quiet[] = [];
  for (const q of quiet.toSorted((a, b) => a.level - b.level || a.from - b.from)) {
    const last = joined.at(-1);
    if (last?.level === q.level && q.from - last.to < PAUSE) last.to = Math.max(last.to, q.to);
    else joined.push({ ...q });
  }
  const goes = Math.min(GOES, total / 3), comes = Math.min(COMES, total / 3);
  const room = (at: number) => Math.min(1, ...joined.map((q) => q.level + (1 - q.level) * Math.min(1, Math.max(0, q.from - at, at - q.to) / SOFT)));
  const edge = (at: number) => Math.max(0, Math.min(1, at / comes, (total - at) / goes));
  const times = [0, comes, total - goes, total, ...joined.flatMap((q) => [q.from - SOFT, q.from, q.to, q.to + SOFT])].filter((t) => t >= 0 && t <= total);
  return [...new Set(times)].sort((a, b) => a - b).map((at) => ({ at, level: room(at) * edge(at) }));
}

export function levelAt(line: Point[], at: number): number {
  const i = line.findIndex((p) => p.at >= at);
  if (i < 0) return line.at(-1)?.level ?? 0;
  const next = line[i]!, before = line[i - 1];
  return !before || next.at === before.at ? next.level : before.level + ((next.level - before.level) * (at - before.at)) / (next.at - before.at);
}

/** Songs are recorded at very different levels. This brings them to the same one. `loudness` is the usual size of the waves, from 0 to 1. */
export const evenOut = (loudness: number): number => (loudness > 0.0005 ? Math.min(6, 0.1 / loudness) : 1);
export function loudnessOf(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0, n = 0;
  for (let i = Math.max(0, Math.floor(from)); i < Math.min(samples.length, to); i += 7) { sum += samples[i]! ** 2; n++; }
  return n ? Math.sqrt(sum / n) : 0;
}

/** The longest that somebody can speak at once in the chat, in seconds. */
export const MOST_SAID = 300;

/** Without the silence around the words, and as loud as the other voices. null when nobody spoke. */
export function cleanVoice(samples: Float32Array, rate: number): Float32Array<ArrayBuffer> | null {
  const step = Math.round(rate * 0.02);
  const parts = Array.from({ length: Math.floor(samples.length / step) }, (_, i) => {
    let sum = 0;
    for (let j = i * step; j < (i + 1) * step; j++) sum += samples[j]! ** 2;
    return Math.sqrt(sum / step);
  });
  // The tenth-loudest part is a better measure than the loudest one, which may be a click.
  const loud = parts.toSorted((a, b) => b - a)[Math.min(9, parts.length - 1)] ?? 0;
  if (loud < 0.004) return null;
  const speaks = (p: number) => p > Math.max(0.003, loud * 0.08);
  // One loud part alone is the click of the mouse.
  const first = parts.findIndex((p, i) => speaks(p) && speaks(parts[i + 1] ?? 0) && speaks(parts[i + 2] ?? 0));
  const last = parts.findLastIndex((p, i) => speaks(p) && speaks(parts[i - 1] ?? 0) && speaks(parts[i - 2] ?? 0));
  if (first < 0 || last < first) return null;
  const out = samples.slice(Math.max(0, first * step - Math.round(rate * 0.1)), Math.min(samples.length, (last + 1) * step + Math.round(rate * 0.18)));
  const heard = parts.slice(first, last + 1).filter(speaks);
  const usual = Math.sqrt(heard.reduce((n, p) => n + p ** 2, 0) / heard.length);
  const peak = out.reduce((n, x) => Math.max(n, Math.abs(x)), 0);
  const gain = Math.min(0.95 / peak, 0.12 / usual);
  // The first and last moment come and go softly, so that nothing clicks.
  const edge = Math.min(Math.round(rate * 0.015), out.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = out[i]! * gain * Math.min(1, (i + 1) / edge, (out.length - i) / edge);
  return out;
}

/** A sound file with one channel and 16 bits. */
export function wavOf(samples: Float32Array, rate: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const text = (at: number, t: string) => { for (let i = 0; i < t.length; i++) out[at + i] = t.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32_767), true);
  return out;
}

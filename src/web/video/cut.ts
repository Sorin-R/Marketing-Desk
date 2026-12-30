/** Listens to a long film part by part, and cuts short ones out of it with subtitles in the picture. The film itself stays in the browser. */
import { aimFor, FilmProblem, MAX_CLIP } from "../../shared/film.ts";
import type { Shape } from "../../shared/pictures.ts";
import { HEARD_PART, type Line, lineAt, linesIn, quietest, SPEECH_RATE, type SpokenFilm } from "../../shared/said.ts";
import { wavOf } from "../../shared/sound.ts";
import type { MediaItem } from "../../shared/types.ts";
import type { Fit } from "../../shared/videos.ts";
import { type Clip, lookInto, openClip, Reel, soundFrom } from "./clips.ts";
import { drawInto, drawLine, type LineStyle, prepare } from "./draw.ts";
import { pack, RATE, whyNot } from "./make.ts";
import { SIZES } from "./ready.ts";

/** A film from this computer, without sending it anywhere. */
export async function openFile(file: File): Promise<Clip> {
  const film = await lookInto(file);
  const seen = new Blob([file], { type: "video/mp4" });
  return { name: file.name, film, file: seen, url: URL.createObjectURL(seen) };
}

/** Films that are open in this window, so that nobody has to choose one again after a look at another page. The last ones only, because they can be large. */
const open = new Map<number, Clip>();
export function keepOpen(id: number, clip: Clip): void {
  open.delete(id);
  open.set(id, clip);
  for (const [old, c] of open) if (open.size > 3) { open.delete(old); URL.revokeObjectURL(c.url); }
}
export const isOpen = (id: number): Clip | undefined => open.get(id);
export async function openFilm(id: number, media: MediaItem): Promise<Clip> {
  const known = open.get(id);
  if (known) return known;
  const clip = await openClip(media);
  keepOpen(id, clip);
  return clip;
}

/** One part of the sound, small enough to send, and exactly at its place. */
function speech(clip: Clip): (from: number, to: number) => Promise<Float32Array> {
  // Kinds of sound that are rare are read as a whole, and that takes long. Once is enough.
  let whole: AudioBuffer | null = null;
  return async (from, to) => {
    const { sound, seconds } = clip.film;
    const out = new Float32Array(Math.max(1, Math.round((to - from) * SPEECH_RATE)));
    if (!sound) throw new FilmProblem("This video has no sound, so there is nothing to write down.");
    // Some films go on without sound.
    if (!sound.pieces.some((p) => p.time > from - 0.15 && p.time < to + 0.1)) return out;
    if (!whole && !sound.config && clip.file.size > MAX_CLIP) throw new FilmProblem("The browser cannot read the sound of such a large video. Save it as a normal MP4 file with AAC sound, and try again.");
    const heard = whole ? { buffer: whole, skip: from } : await soundFrom(clip, from, to - from, SPEECH_RATE);
    if (!heard) throw new FilmProblem("The browser cannot read the sound of this video. Save it as a normal MP4 file with AAC sound, and try again.");
    if (from > 1 && heard.skip === from && seconds > to + 1) whole = heard.buffer;
    const sides = Array.from({ length: heard.buffer.numberOfChannels }, (_, i) => heard.buffer.getChannelData(i)), shift = Math.round(heard.skip * heard.buffer.sampleRate);
    for (let i = 0; i < out.length; i++) for (const s of sides) out[i]! += (s[i + shift] ?? 0) / sides.length;
    return out;
  };
}

/** Sends the sound in parts, from where it stopped the last time. Each part is cut where nobody speaks. */
export async function writeDown(film: SpokenFilm, clip: Clip, send: (from: number, wav: Blob) => Promise<SpokenFilm>, onPart: (film: SpokenFilm) => void, stop: AbortSignal): Promise<SpokenFilm> {
  const sound = speech(clip);
  let now = film;
  while (now.lines === null) {
    stop.throwIfAborted();
    const from = now.heard, to = Math.min(film.seconds, from + HEARD_PART), samples = await sound(from, to), long = samples.length / SPEECH_RATE;
    const end = to < film.seconds ? Math.floor(quietest(samples, SPEECH_RATE, long - 20, long) * SPEECH_RATE) : samples.length;
    stop.throwIfAborted();
    const next = await send(from, new Blob([wavOf(samples.subarray(0, end), SPEECH_RATE)], { type: "audio/wav" }));
    if (next.heard <= now.heard && next.lines === null) throw new Error("The app did not get further with this video. Load the page again.");
    onPart((now = next));
  }
  return now;
}

export interface CutStyle extends LineStyle { shape: Shape | "same"; fit: Fit; focus: number }

/** A part of a film as a file of its own. `lines` have their times from the start of the film. */
export async function cutClip(clip: Clip, from: number, to: number, how: CutStyle, lines: Line[], progress: (part: number) => void, stop: AbortSignal): Promise<Blob> {
  const { film } = clip, seconds = to - from;
  const same = aimFor({ width: film.width, height: film.height, seconds, pictures: { length: (film.pictures.length / film.seconds) * seconds } });
  const aim = how.shape === "same" ? same : { ...same, width: SIZES[how.shape][0], height: SIZES[how.shape][1] };
  const problem = await whyNot(aim);
  if (problem) throw new FilmProblem(problem);
  stop.throwIfAborted();
  const room = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const heard = await soundFrom(clip, from, seconds, RATE);
  if (heard) {
    const source = room.createBufferSource(), loud = room.createGain(), soft = Math.min(0.03, seconds / 4);
    source.buffer = heard.buffer;
    source.connect(loud).connect(room.destination);
    // Without this, a cut can be heard as a small crack.
    loud.gain.setValueAtTime(from > 0 ? 0 : 1, 0);
    loud.gain.linearRampToValueAtTime(1, soft);
    loud.gain.setValueAtTime(1, seconds - soft);
    loud.gain.linearRampToValueAtTime(to < film.seconds - 0.05 ? 0 : 1, seconds);
    source.start(Math.max(0, -heard.skip), Math.max(0, heard.skip), seconds);
  }
  // Not the end of the sentence before.
  const own = linesIn(lines, from, to);
  return pack(aim, await room.startRendering(), () => {
    const reel = new Reel(clip, from);
    let said: string | null = null;
    return {
      close: () => reel.close(),
      draw: async (c, at) => {
        const words = lineAt(own, at), fresh = await reel.show(Math.min(from + at, film.seconds - 0.01));
        if (!fresh && words === said) return;
        said = words;
        if (how.shape === "same") { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(reel.canvas, 0, 0, aim.width, aim.height); } else drawInto(c, prepare(reel.canvas), how.fit, how.focus);
        drawLine(c, words, how);
      },
    };
  }, progress, stop);
}

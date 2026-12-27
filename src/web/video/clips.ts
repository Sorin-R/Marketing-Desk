/** Takes pictures and sound out of the owner's own films. Everything happens in the browser. */
import { type Film, FilmProblem, isHevc, type Piece, readFilm } from "../../shared/film.ts";
import type { MediaItem } from "../../shared/types.ts";
import { MELT, type Timed } from "../../shared/videos.ts";
import { mediaUrl } from "../posts.tsx";
import { prepare, type Pictures } from "./draw.ts";

export interface Clip { name: string; film: Film; file: Blob; /** For a player on the page. */ url: string }
export type Clips = Map<number, Clip>;

const settings = (film: Film): VideoDecoderConfig => ({ codec: film.codec, ...(film.config && { description: film.config }) });

/** Looks into a file before it is sent anywhere, so that nobody waits for an upload that is of no use. */
export async function lookInto(file: Blob): Promise<Film> {
  const film = await readFilm(async (at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer()), file.size);
  if (typeof VideoDecoder === "undefined") throw new FilmProblem("This browser cannot open videos to cut them. Use a new version of Chrome or Edge, on a safe address (https).");
  const can = await VideoDecoder.isConfigSupported(settings(film)).catch(() => null);
  if (!can?.supported) {
    throw new FilmProblem(isHevc(film)
      ? "This computer cannot open this kind of video (HEVC). On an iPhone, choose Settings, Camera, Formats, Most Compatible, and film again. Or save the video as MP4 with H.264."
      : "This browser cannot open this kind of video. Save it as a normal MP4 file with H.264, and try again.");
  }
  return film;
}

export async function openClip(item: MediaItem): Promise<Clip> {
  const response = await fetch(mediaUrl(item));
  if (!response.ok) throw new Error(`The video ${item.name} could not be opened.`);
  // The kind is always given as MP4: browsers open the files of iPhones too, but not under their own name.
  const file = new Blob([await response.blob()], { type: "video/mp4" });
  return { name: item.name, film: await lookInto(file), file, url: URL.createObjectURL(file) };
}

/** Reads a file in larger parts, because pictures and sound lie side by side in it. */
function shelf(file: Blob): (p: Piece) => Promise<Uint8Array> {
  let from = 0, part = new Uint8Array(0);
  return async (p) => {
    if (p.at < from || p.at + p.size > from + part.length) {
      from = p.at;
      part = new Uint8Array(await file.slice(from, from + Math.max(p.size, 3_000_000)).arrayBuffer());
    }
    return part.subarray(p.at - from, p.at - from + p.size);
  };
}

/** More than this is not seen in a video, and costs time. */
const MOST = 1920;

/** Draws one picture of a film the right way up. */
function turned(from: CanvasImageSource, film: Film, canvas: OffscreenCanvas): void {
  const c = canvas.getContext("2d")!;
  const { width: w, height: h } = canvas;
  c.imageSmoothingQuality = "high";
  c.setTransform(1, 0, 0, 1, w / 2, h / 2);
  c.rotate((film.turn * Math.PI) / 180);
  const [a, b] = film.turn % 180 ? [h, w] : [w, h];
  c.drawImage(from, -a / 2, -b / 2, a, b);
}
export function canvasFor(film: Film, most = MOST): OffscreenCanvas {
  const small = Math.min(1, most / Math.max(film.width, film.height));
  return new OffscreenCanvas(Math.max(2, Math.round(film.width * small)), Math.max(2, Math.round(film.height * small)));
}

/** Goes through a film from one moment on, and gives the picture for each later moment. It never goes back. */
export class Reel {
  readonly canvas: OffscreenCanvas;
  #clip: Clip;
  #take: (p: Piece) => Promise<Uint8Array>;
  #decoder: VideoDecoder;
  #waiting: VideoFrame[] = [];
  #next: number;
  #shown: VideoFrame | null = null;
  #ended = false;
  #failed: Error | null = null;

  constructor(clip: Clip, from: number, canvas = canvasFor(clip.film)) {
    this.#clip = clip;
    this.#take = shelf(clip.file);
    this.canvas = canvas;
    const list = clip.film.pictures;
    // The picture that is on the screen at this moment, and before it the last one that needs no other.
    let start = 0;
    for (let i = 0; i < list.length; i++) if (list[i]!.time <= from + 1e-4 && list[i]!.time >= list[start]!.time) start = i;
    while (start > 0 && !list[start]!.key) start--;
    this.#next = start;
    this.#decoder = new VideoDecoder({ output: (f) => this.#waiting.push(f), error: (e) => (this.#failed ??= e) });
    this.#decoder.configure(settings(clip.film));
  }

  async #more(): Promise<void> {
    if (this.#failed) throw new Error(`The video ${this.#clip.name} could not be read to its end: ${this.#failed.message}`);
    const p = this.#clip.film.pictures[this.#next++];
    if (!p) {
      await this.#decoder.flush();
      this.#ended = true;
      return;
    }
    this.#decoder.decode(new EncodedVideoChunk({ type: p.key ? "key" : "delta", timestamp: Math.round(p.time * 1e6), data: await this.#take(p) }));
    // Not too far ahead: pictures that are ready need much memory.
    while (this.#decoder.decodeQueueSize > 4 && !this.#failed) await new Promise((done) => this.#decoder.addEventListener("dequeue", done, { once: true }));
  }

  /** The canvas shows the picture of this moment afterwards. Says whether it is a new one. */
  async show(time: number): Promise<boolean> {
    const until = Math.round(time * 1e6) + 100;
    for (;;) {
      while (this.#waiting.length > 1 && this.#waiting[1]!.timestamp <= until) this.#waiting.shift()!.close();
      if (this.#waiting.length > 1 || this.#ended) break;
      await this.#more();
    }
    const now = this.#waiting[0];
    if (!now) throw new Error(`The video ${this.#clip.name} has no picture at this place.`);
    if (now === this.#shown) return false;
    this.#shown = now;
    turned(now, this.#clip.film, this.canvas);
    return true;
  }

  close(): void {
    for (const f of this.#waiting.splice(0)) f.close();
    if (this.#decoder.state !== "closed") this.#decoder.close();
  }
}

/** Brings the pictures of all films to the right moment while a video is made. */
export class Reels {
  #scenes: Timed[];
  #clips: Clips;
  #open = new Map<string, Reel>();
  constructor(scenes: Timed[], clips: Clips) {
    this.#scenes = scenes.filter((t) => t.scene.clip);
    this.#clips = clips;
  }

  async bring(at: number, into: Pictures): Promise<void> {
    for (const { scene, start, length } of this.#scenes) {
      const inside = at - start;
      if (inside < 0) continue;
      let reel = this.#open.get(scene.id);
      if (inside >= length + MELT) {
        if (reel) { reel.close(); this.#open.delete(scene.id); into.delete(scene.id); }
        continue;
      }
      const clip = this.#clips.get(scene.picture ?? 0);
      if (!clip) throw new Error("A video of a scene is missing. Load the page again.");
      if (!reel) this.#open.set(scene.id, (reel = new Reel(clip, scene.clip!.from)));
      // At its end it stands still.
      if (await reel.show(scene.clip!.from + Math.min(inside, scene.clip!.length - 0.01))) into.set(scene.id, prepare(reel.canvas));
    }
  }
  close(): void {
    for (const r of this.#open.values()) r.close();
    this.#open.clear();
  }
}

/** AAC sound in a form that every browser unpacks: a short label before each piece. null when the sound is of another kind. */
function labelled(config: Uint8Array | null, parts: Uint8Array[]): ArrayBuffer | null {
  if (!config || config.length < 2) return null;
  const kind = config[0]! >> 3, rate = ((config[0]! & 7) << 1) | (config[1]! >> 7), channels = (config[1]! >> 3) & 15;
  if (kind < 1 || kind > 4 || rate > 12 || channels < 1 || channels > 7) return null;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 7, 0));
  let at = 0;
  for (const p of parts) {
    const n = p.length + 7;
    if (n > 8191) return null;
    out.set([0xff, 0xf1, ((kind - 1) << 6) | (rate << 2) | (channels >> 2), ((channels & 3) << 6) | (n >> 11), (n >> 3) & 255, ((n & 7) << 5) | 31, 0xfc], at);
    out.set(p, at + 7);
    at += n;
  }
  return out.buffer;
}

/** The sound of a part of a film. `skip` says how much of it comes before that part. null when it has none that can be read. */
export async function soundFrom(clip: Clip, from: number, length: number, rate: number): Promise<{ buffer: AudioBuffer; skip: number } | null> {
  const s = clip.film.sound;
  if (!s) return null;
  const audio = new OfflineAudioContext(2, 1, rate);
  // A piece needs the one before it.
  const list = s.pieces.filter((p) => p.time > from - 0.15 && p.time < from + length + 0.1);
  if (!list.length) return null;
  const take = shelf(clip.file);
  const parts: Uint8Array[] = [];
  for (const p of list) parts.push((await take(p)).slice());
  const small = labelled(s.config, parts);
  const part = small && (await audio.decodeAudioData(small).catch(() => null));
  if (part) return { buffer: part, skip: from - list[0]!.time };
  // Other kinds are rare. For them the browser reads the whole file.
  const whole = await clip.file.arrayBuffer().then((b) => audio.decodeAudioData(b)).catch(() => null);
  return whole && { buffer: whole, skip: from };
}

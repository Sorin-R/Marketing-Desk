/** Turns a plan into an MP4 file, here in the browser. Nothing is sent anywhere for it, and it costs nothing. */
import type { Aim } from "../../shared/film.ts";
import { musicLine, quietTimes } from "../../shared/sound.ts";
import { BREATH, FPS, MELT, type Timed, UNDER_VOICE, type VideoPlan } from "../../shared/videos.ts";
import { type Clips, Reels, soundFrom } from "./clips.ts";
import { drawMoment, type Pictures, sizeOf } from "./draw.ts";
import { playSong, type Song } from "./music.ts";
import { type AudioTrack, PER_SOUND, type Sample, type VideoTrack, writeMp4 } from "./mp4.ts";

export const RATE = 48_000;
/** H.264, "High", for up to 1920 x 1080 with 30 pictures a second. Every network reads it. */
const CODEC = "avc1.640028";
const SOUND: AudioEncoderConfig = { codec: "mp4a.40.2", sampleRate: RATE, numberOfChannels: 2, bitrate: 128_000 };
/** Networks take up to 50 MB from this app. */
const MOST = 44_000_000;

export const aimOf = (plan: VideoPlan, seconds: number): Aim => ({ ...sizeOf(plan), fps: FPS, seconds });
const pictureConfig = ({ width, height, fps, seconds }: Aim, hardwareAcceleration: HardwareAcceleration): VideoEncoderConfig =>
  ({ codec: CODEC, width, height, framerate: fps, hardwareAcceleration, latencyMode: "quality", bitrateMode: "variable", bitrate: Math.min(6_000_000, Math.floor((MOST * 8) / Math.max(1, seconds)) - 128_000), avc: { format: "avc" } });

/** Why this browser cannot make videos, or null when it can. */
export async function whyNot(aim: Aim): Promise<string | null> {
  if (!isSecureContext) return "Browsers make videos only on a safe address. Open the app through https, or on the computer where it runs.";
  if (typeof VideoEncoder === "undefined" || typeof OffscreenCanvas === "undefined") return "This browser cannot make videos. Use a new version of Chrome or Edge.";
  const pictures = await VideoEncoder.isConfigSupported(pictureConfig(aim, "no-preference")).catch(() => null);
  if (!pictures?.supported) return "This browser cannot make MP4 videos. Use a new version of Chrome or Edge.";
  const sound = typeof AudioEncoder === "undefined" ? null : await AudioEncoder.isConfigSupported(SOUND).catch(() => null);
  if (!sound?.supported) return "This browser cannot put sound into videos. Use a new version of Chrome or Edge on Windows or a Mac.";
  return null;
}

/** All voices, films and the music at their place. A video without any sound gets a silent track, because some networks refuse one without it. */
async function mix(scenes: Timed[], total: number, voices: Map<string, AudioBuffer>, clips: Clips, song: Song | null): Promise<AudioBuffer> {
  const room = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
  const hums = new Set<string>();
  for (const t of scenes) {
    const voice = voices.get(t.scene.id);
    const cut = t.scene.clip;
    const heard = cut?.sound ? await soundFrom(clips.get(t.scene.picture!)!, cut.from, cut.length, RATE) : null;
    if (cut && heard) {
      hums.add(t.scene.id);
      const film = room.createBufferSource(), loud = room.createGain();
      const level = voice ? UNDER_VOICE : 1, end = t.start + Math.min(cut.length, t.length);
      film.buffer = heard.buffer;
      film.connect(loud).connect(room.destination);
      // It comes and goes softly, like the picture.
      const soft = Math.min(MELT, (end - t.start) / 2);
      loud.gain.setValueAtTime(t.start > 0 ? 0 : level, t.start);
      loud.gain.linearRampToValueAtTime(level, t.start + soft);
      loud.gain.setValueAtTime(level, end - soft);
      loud.gain.linearRampToValueAtTime(0, end);
      // The sound of some films starts a little later than their pictures.
      film.start(t.start + Math.max(0, -heard.skip), Math.max(0, heard.skip), end - t.start);
    }
    if (!voice) continue;
    const from = room.createBufferSource();
    from.buffer = voice;
    from.connect(room.destination);
    from.start(t.start + BREATH);
  }
  if (song) playSong(room, song, musicLine(quietTimes(scenes, (id) => voices.get(id)?.duration ?? 0, (id) => hums.has(id)), total));
  const all = await room.startRendering();
  // Several sounds together can become too loud for a file. Then everything gets a little quieter, so that nothing crackles.
  const sides = [all.getChannelData(0), all.getChannelData(1)];
  const peak = Math.max(...sides.map((s) => s.reduce((n, x) => Math.max(n, Math.abs(x)), 0)));
  if (peak > 0.98) for (const s of sides) for (let i = 0; i < s.length; i++) s[i] = (s[i]! * 0.98) / peak;
  return all;
}

const bytes = (from: AllowSharedBufferSource) => new Uint8Array(ArrayBuffer.isView(from) ? from.buffer.slice(from.byteOffset, from.byteOffset + from.byteLength) : from.slice(0));

async function packSound(sound: AudioBuffer): Promise<AudioTrack> {
  const samples: Uint8Array[] = [];
  let config: Uint8Array | null = null;
  let failed: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, about) => {
      if (about?.decoderConfig?.description) config ??= bytes(about.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push(data);
    },
    error: (e) => (failed = e),
  });
  encoder.configure(SOUND);
  const [left, right] = [sound.getChannelData(0), sound.getChannelData(1)];
  for (let at = 0; at < sound.length; at += PER_SOUND * 16) {
    const frames = Math.min(PER_SOUND * 16, sound.length - at);
    const data = new Float32Array(frames * 2);
    data.set(left.subarray(at, at + frames), 0);
    data.set(right.subarray(at, at + frames), frames);
    const part = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: frames, numberOfChannels: 2, timestamp: Math.round((at / RATE) * 1e6), data });
    encoder.encode(part);
    part.close();
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  if (!config) throw new Error("The browser gave no details about the sound.");
  return { rate: RATE, channels: 2, bitrate: SOUND.bitrate!, config, samples };
}

const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };
const TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, linear: 8, "iec61966-2-1": 13 };
const MATRIX: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, "bt2020-ncl": 9 };

type Draw = (c: OffscreenCanvasRenderingContext2D, at: number) => Promise<void>;
async function packPictures(aim: Aim, draw: Draw, how: HardwareAcceleration, progress: (part: number) => void, stop: AbortSignal): Promise<VideoTrack> {
  const { width, height, fps } = aim;
  const canvas = new OffscreenCanvas(width, height);
  // The encoder reads the canvas again and again.
  const c = canvas.getContext("2d", { alpha: false, desynchronized: false })!;
  const samples: Sample[] = [];
  let config: Uint8Array | null = null;
  let colour: VideoColorSpaceInit | undefined;
  let failed: Error | null = null;
  let last = -1;
  const encoder = new VideoEncoder({
    output: (chunk, about) => {
      if (about?.decoderConfig?.description) config ??= bytes(about.decoderConfig.description);
      colour ??= about?.decoderConfig?.colorSpace;
      if (chunk.timestamp <= last) failed ??= new Error("The browser mixed up the order of the pictures.");
      last = chunk.timestamp;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === "key" });
    },
    error: (e) => (failed ??= e),
  });
  try {
    encoder.configure(pictureConfig(aim, how));
    const count = Math.max(1, Math.round(aim.seconds * fps));
    for (let i = 0; i < count; i++) {
      stop.throwIfAborted();
      if (failed) throw failed;
      await draw(c, i / fps);
      const picture = new VideoFrame(canvas, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps), alpha: "discard" });
      encoder.encode(picture, { keyFrame: i % (2 * fps) === 0 });
      picture.close();
      // Waiting for the encoder, not for a clock: browsers slow clocks down when the page is in the background.
      while (encoder.encodeQueueSize > 6 && !failed) await new Promise((done) => encoder.addEventListener("dequeue", done, { once: true }));
      if (i % 10 === 0) {
        progress(i / count);
        await new Promise<void>((done) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); done(); }; port2.postMessage(0); });
      }
    }
    await encoder.flush();
    if (failed) throw failed;
    if (samples.length !== count || !config) throw new Error("The browser lost pictures of the video.");
    const named = colour && PRIMARIES[colour.primaries ?? ""] && TRANSFER[colour.transfer ?? ""] && MATRIX[colour.matrix ?? ""] !== undefined;
    return { width, height, fps, config, samples, ...(named && { colour: { primaries: PRIMARIES[colour!.primaries!]!, transfer: TRANSFER[colour!.transfer!]!, matrix: MATRIX[colour!.matrix!]!, full: !!colour!.fullRange } }) };
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}

/** Packs pictures and sound into one file. `open` starts at the first picture, and may be called a second time. */
export async function pack(aim: Aim, sound: AudioBuffer, open: () => { draw: Draw; close: () => void }, progress: (part: number) => void, stop: AbortSignal): Promise<Blob> {
  const heard = await packSound(sound);
  const once = async (how: HardwareAcceleration) => {
    const { draw, close } = open();
    try { return await packPictures(aim, draw, how, progress, stop); } finally { close(); }
  };
  let seen;
  try {
    seen = await once("no-preference");
  } catch (e) {
    if (stop.aborted) throw e;
    // Some graphics cards promise more than they can do. The slower way always works.
    seen = await once("prefer-software");
  }
  progress(1);
  return new Blob([writeMp4(seen, heard)], { type: "video/mp4" });
}

export async function makeVideo(plan: VideoPlan, line: { scenes: Timed[]; total: number }, pictures: Pictures, clips: Clips, voices: Map<string, AudioBuffer>, song: Song | null, progress: (part: number) => void, stop: AbortSignal): Promise<Blob> {
  return pack(aimOf(plan, line.total), await mix(line.scenes, line.total, voices, clips, song), () => {
    const now: Pictures = new Map(pictures);
    const reels = new Reels(line.scenes, clips);
    return { close: () => reels.close(), draw: async (c, at) => { await reels.bring(at, now); drawMoment(c, plan, line.scenes, at, now); } };
  }, progress, stop);
}

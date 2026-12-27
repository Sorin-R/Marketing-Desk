/** The owner's music under a video. The preview and the finished video play it in the same way. */
import { evenOut, levelAt, loudnessOf, type Point } from "../../shared/sound.ts";
import { LONGEST_TRACK, LOUD, MOST_TRACK, type Music, type Track } from "../../shared/videos.ts";
import { api } from "../api.ts";
import { apiAddress } from "../here.ts";

const RATE = 48_000;
export const trackUrl = (id: number) => apiAddress(`/videos/music/${id}`);

const open = async (data: ArrayBuffer): Promise<AudioBuffer> => new OfflineAudioContext(2, 1, RATE).decodeAudioData(data);

/** A whole song needs much memory, so only the last one is kept. */
let last: { address: string; work: Promise<AudioBuffer> } | null = null;
export function openTrack(id: number): Promise<AudioBuffer> {
  const address = trackUrl(id);
  if (last?.address === address) return last.work;
  const work = (async () => {
    const r = await fetch(address);
    if (!r.ok) throw new Error("The music could not be opened. Choose other music, or none.");
    return open(await r.arrayBuffer());
  })();
  last = { address, work };
  work.catch(() => { if (last?.work === work) last = null; });
  return work;
}

/** Looks into the file first, so that nobody uploads one that this browser cannot play. */
export async function sendTrack(file: File): Promise<Track> {
  if (file.size > MOST_TRACK) throw new Error("This file is larger than 30 MB. Save the music as an MP3.");
  const sound = await open(await file.arrayBuffer()).catch(() => null);
  if (!sound) throw new Error("This browser cannot play this file. Use MP3, M4A or WAV.");
  if (sound.duration > LONGEST_TRACK) throw new Error("Music for a video can be at most 15 minutes long.");
  return api.send<Track>(`/videos/music?name=${encodeURIComponent(file.name)}&seconds=${sound.duration.toFixed(2)}`, file, () => undefined);
}

export interface Song { buffer: AudioBuffer; music: Music }

/** Plays the music from the moment `at` of the video on. If it is shorter than the video, it starts again. */
export function playSong(room: BaseAudioContext, { buffer, music }: Song, line: Point[], at = 0): void {
  const total = line.at(-1)?.at ?? 0;
  const from = Math.min(music.from, Math.max(0, buffer.duration - 1));
  if (at >= total) return;
  const gain = evenOut(loudnessOf(buffer.getChannelData(0), from * RATE, (from + total) * RATE)) * LOUD[music.loud];
  const now = room.currentTime;
  const node = room.createBufferSource(), loud = room.createGain();
  node.buffer = buffer;
  node.loop = true;
  node.connect(loud).connect(room.destination);
  loud.gain.setValueAtTime(levelAt(line, at) * gain, now);
  for (const p of line) if (p.at > at) loud.gain.linearRampToValueAtTime(p.level * gain, now + p.at - at);
  node.start(now, (from + at) % buffer.duration);
  node.stop(now + total - at);
}

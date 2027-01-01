import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Track } from "../shared/videos.ts";
import { LONGEST_TRACK, MOST_TRACK } from "../shared/videos.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { all, one, run } from "./db.ts";
import { folder } from "./media.ts";

/** Music that the owner added, to lie under videos. Each business has its own. */
interface Row extends Track { mime: string; file: string; sha256: string; created_at: number }

const KINDS = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac" } as const;
/** The kind is read from the file itself, because its name can be wrong. */
export function soundKind(b: Uint8Array): keyof typeof KINDS | null {
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (text(0, 3) === "ID3" || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2)) return "mp3";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "wav";
  if (text(0, 4) === "OggS") return "ogg";
  if (text(0, 4) === "fLaC") return "flac";
  if (text(4, 8) === "ftyp" && /^(M4A|M4B|mp4|iso|dash)/i.test(text(8, 12))) return "m4a";
  return null;
}

/** How long an MP3 is, from its first frame. null when it is something else. Enough for files from a service, which all have one steady rate. */
export function mp3Seconds(b: Uint8Array): number | null {
  let at = 0;
  if (String.fromCharCode(...b.subarray(0, 3)) === "ID3") at = 10 + ((b[6]! & 127) << 21) + ((b[7]! & 127) << 14) + ((b[8]! & 127) << 7) + (b[9]! & 127);
  for (const end = Math.min(b.length - 4, at + 8192); at < end; at++) {
    // Only MPEG 1, layer 3: that is what music with 44.1 or 48 kHz is.
    if (b[at] !== 0xff || (b[at + 1]! & 0xfe) !== 0xfa) continue;
    const kbit = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][b[at + 2]! >> 4];
    if (kbit) return ((b.length - at) * 8) / (kbit * 1000);
  }
  return null;
}

const cleanName = (name: string) => path.parse(name.replaceAll("\\", "/")).name.replace(/[^\p{L}\p{N} ._()&'-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "Music";
const view = ({ id, name, seconds, size }: Row): Track => ({ id, name, seconds, size });

export const listMusic = (ctx: Ctx): Track[] => all<Row>(ctx.db, "SELECT * FROM music ORDER BY name COLLATE NOCASE, id").map(view);
export const hasTrack = (ctx: Ctx, id: number): boolean => !!one(ctx.db, "SELECT id FROM music WHERE id = ?", id);

/** `seconds` comes from the browser, which has just opened the file. */
export async function addMusic(ctx: Ctx, name: string, seconds: number, bytes: Uint8Array): Promise<Track> {
  if (bytes.length > MOST_TRACK) throw new UserError("This file is larger than 30 MB. Save the music as an MP3.", 413);
  const kind = soundKind(bytes);
  if (!kind) throw new UserError("This is not a music file that the app knows. Use MP3, M4A, WAV, OGG or FLAC.");
  if (!(seconds >= 1 && seconds <= LONGEST_TRACK)) throw new UserError("Music for a video is between a second and 15 minutes long.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const known = one<Row>(ctx.db, "SELECT * FROM music WHERE sha256 = ?", sha256);
  if (known) return view(known);
  const file = `${randomUUID()}.${kind}`;
  await fs.mkdir(folder(ctx), { recursive: true });
  await fs.writeFile(path.join(folder(ctx), file), bytes, { flag: "wx" });
  const { id } = run(ctx.db, "INSERT INTO music (name, mime, file, size, sha256, seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", cleanName(name), KINDS[kind], file, bytes.length, sha256, seconds, ctx.now());
  return view(one<Row>(ctx.db, "SELECT * FROM music WHERE id = ?", id)!);
}

export function musicFile(ctx: Ctx, id: number): { path: string; mime: string } {
  const row = one<Row>(ctx.db, "SELECT * FROM music WHERE id = ?", id);
  if (!row) throw new UserError("This music no longer exists.", 404);
  return { path: path.join(folder(ctx), row.file), mime: row.mime };
}

/** Finished videos stay as they are. A video that is still being changed needs other music then, and says so. */
export async function removeMusic(ctx: Ctx, id: number): Promise<void> {
  const file = musicFile(ctx, id);
  run(ctx.db, "DELETE FROM music WHERE id = ?", id);
  audit(ctx, "user", "music.deleted", { id });
  await fs.rm(file.path, { force: true });
}

import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { type Film, FilmProblem, MAX_CLIP, MAX_UPLOAD, readFilm, TOO_LARGE } from "../shared/film.ts";
import type { Options } from "../shared/options.ts";
import { hasShape, pictureFor, type Shape, shape } from "../shared/pictures.ts";
import type { MediaItem, Upload } from "../shared/types.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "application/pdf": "pdf" };

/** The type is read from the file itself. The name and the browser's claim can be wrong. */
export function sniff(b: Uint8Array): string | null {
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && text(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (/^GIF8[79]a$/.test(text(0, 6))) return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (text(4, 8) === "ftyp" && !/^(qt|hei|mif1|avif)/.test(text(8, 12))) return "video/mp4";
  if (text(0, 5) === "%PDF-") return "application/pdf";
  return null;
}

/** Width and height, read from the first bytes of the file. null when they are not where they should be. */
export function dimensions(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const found = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  try {
    switch (sniff(b)) {
      case "image/png": return found(v.getUint32(16), v.getUint32(20));
      case "image/gif": return found(v.getUint16(6, true), v.getUint16(8, true));
      case "image/webp": {
        const kind = String.fromCharCode(...b.subarray(12, 16));
        if (kind === "VP8X") return found(1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8));
        if (kind === "VP8L") return found(1 + (v.getUint32(21, true) & 0x3fff), 1 + ((v.getUint32(21, true) >>> 14) & 0x3fff));
        return found(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
      }
      case "image/jpeg": {
        let turned = false;
        for (let i = 2; i < b.length; ) {
          const mark = v.getUint16(i);
          const length = v.getUint16(i + 2);
          // Phones store a portrait photo lying on its side, with a note to turn it.
          if (mark === 0xffe1) turned ||= exifTurned(b.subarray(i + 4, i + 2 + length));
          if (mark >= 0xffc0 && mark <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(mark)) {
            const height = v.getUint16(i + 5), width = v.getUint16(i + 7);
            return turned ? found(height, width) : found(width, height);
          }
          i += 2 + length;
        }
      }
    }
  } catch { /* shorter than its header says */ }
  return null;
}

function exifTurned(b: Uint8Array): boolean {
  if (String.fromCharCode(...b.subarray(0, 4)) !== "Exif") return false;
  const v = new DataView(b.buffer, b.byteOffset + 6, b.byteLength - 6);
  const little = v.getUint16(0) === 0x4949;
  const start = v.getUint32(4, little);
  for (let i = 0; i < v.getUint16(start, little); i++) {
    const at = start + 2 + i * 12;
    if (v.getUint16(at, little) === 0x0112) return v.getUint16(at + 8, little) >= 5;
  }
  return false;
}

export interface MediaRow extends Omit<MediaItem, "versions"> {
  sha256: string;
  file: string;
  /** How the studio made it, as JSON. "ai" is false for a video that was put together from real photos only. */
  made: string | null;
  created_at: number;
  version_of: number | null;
  versions: MediaRow[];
}

const COLUMNS = "id, name, mime, size, alt, sha256, file, width, height, seconds, made, created_at, version_of";
type Stored = Omit<MediaRow, "ai" | "versions">;
const withVersions = (ctx: Ctx, rows: Stored[]): MediaRow[] => {
  if (!rows.length) return [];
  const versions = all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE version_of IN (${rows.map(() => "?").join(",")}) ORDER BY id`, ...rows.map((r) => r.id));
  const row = (r: Stored, list: MediaRow[]): MediaRow => ({ ...r, ai: r.made !== null && (JSON.parse(r.made) as { ai?: boolean }).ai !== false, versions: list });
  return rows.map((r) => row(r, versions.filter((v) => v.version_of === r.id).map((v) => row(v, []))));
};

/** What the screens may know about a file. */
export const mediaView = (m: MediaRow): MediaItem => ({ id: m.id, name: m.name, mime: m.mime, size: m.size, alt: m.alt, width: m.width, height: m.height, seconds: m.seconds, ai: m.ai, versions: m.versions.map(mediaView), ...(m.made?.includes('"shot"') && { shot: true as const }), ...(m.made?.includes('"series"') && "series" in (JSON.parse(m.made) as object) && { series: true as const }) });
export const folder = (ctx: Ctx) => path.join(ctx.env.dataDir, "media");
export const mediaPath = (ctx: Ctx, row: MediaRow) => path.join(folder(ctx), row.file);

const cleanName = (name: string, mime: string) => `${path.parse(name.replaceAll("\\", "/")).name.replace(/[^\p{L}\p{N} ._-]+/gu, "-").slice(0, 80) || "file"}.${EXT[mime]}`;

const PART = ".part";
/** Parts of uploads that broke off when the app was closed. */
async function sweep(dir: string): Promise<void> {
  for (const name of (await fs.readdir(dir)).filter((n) => n.endsWith(PART))) {
    const file = path.join(dir, name);
    if (((await fs.stat(file).catch(() => null))?.mtimeMs ?? Infinity) < Date.now() - 86_400_000) await fs.rm(file, { force: true });
  }
}

/** Takes a film from a phone or a camera, to cut it into videos. It goes straight to the disk, because it can be larger than the memory of a small server. */
export async function addClip(ctx: Ctx, name: string, body: ReadableStream<Uint8Array> | null, more: { alt?: string; made?: object } = {}): Promise<MediaItem> {
  if (!body) throw new UserError("Choose a file.");
  const dir = folder(ctx);
  await fs.mkdir(dir, { recursive: true });
  await sweep(dir);
  const id = randomUUID();
  let part = path.join(dir, `${id}${PART}`);
  const hash = createHash("sha256");
  let size = 0;
  try {
    await pipeline(Readable.fromWeb(body), new Transform({
      transform(chunk: Uint8Array, _, done) {
        size += chunk.length;
        if (size > MAX_CLIP) return done(new UserError(TOO_LARGE, 413));
        hash.update(chunk);
        done(null, chunk);
      },
    }), createWriteStream(part, { flags: "wx" }));
    const { film, apple } = await look(part, size);
    const mime = apple ? "video/quicktime" : "video/mp4";
    const file = `${id}.${EXT[mime]}`;
    await fs.rename(part, path.join(dir, file));
    part = path.join(dir, file);
    const added = run(
      ctx.db, "INSERT INTO media (name, mime, size, sha256, file, alt, width, height, seconds, made, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      cleanName(name, mime), mime, size, hash.digest("hex"), file, more.alt ?? "", film.width, film.height, film.seconds, more.made ? JSON.stringify(more.made) : null, ctx.now(),
    );
    return mediaView(getMedia(ctx, added.id));
  } catch (e) {
    await fs.rm(part, { force: true });
    if (e instanceof FilmProblem) throw new UserError(e.message);
    if ((e as NodeJS.ErrnoException).code === "ENOSPC") throw new UserError("The disk is full. Make some room, and try again.", 409);
    if (["ABORT_ERR", "ECONNRESET", "ERR_STREAM_PREMATURE_CLOSE"].includes((e as NodeJS.ErrnoException).code ?? "")) throw new UserError("The upload broke off. Try again.");
    throw e;
  }
}

async function look(file: string, size: number): Promise<{ film: Film; /** The kind of file that iPhones write. */ apple: boolean }> {
  const handle = await fs.open(file);
  try {
    const read = async (at: number, n: number) => { const b = Buffer.alloc(n); return b.subarray(0, (await handle.read(b, 0, n, at)).bytesRead); };
    const head = (await read(0, 12)).toString("latin1");
    return { film: await readFilm(read, size), apple: head.slice(4, 8) !== "ftyp" || head.slice(8, 10) === "qt" };
  } finally {
    await handle.close();
  }
}

export async function addMedia(ctx: Ctx, name: string, bytes: Uint8Array, more: { alt?: string; versionOf?: number; made?: object; paper?: true } = {}): Promise<MediaItem> {
  if (bytes.length > MAX_UPLOAD) throw new UserError("The file is larger than 50 MB.", 413);
  const mime = sniff(bytes);
  if (more.paper && mime !== "application/pdf") throw new UserError("Choose a PDF file.");
  if (!more.paper && mime === "application/pdf") throw new UserError("A PDF can only go to LinkedIn. Choose LinkedIn in the post, and add it there.");
  if (!mime) throw new UserError("This file type is not supported. Use JPG, PNG, GIF, WebP or MP4.");
  const clean = cleanName(name, mime);
  const file = `${randomUUID()}.${EXT[mime]}`;
  await fs.mkdir(folder(ctx), { recursive: true });
  await fs.writeFile(path.join(folder(ctx), file), bytes, { flag: "wx" });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const film = mime === "video/mp4" ? await readFilm(async (at, n) => bytes.subarray(at, at + n), bytes.length).catch(() => null) : null;
  const size = film ?? dimensions(bytes);
  const id = transaction(ctx.db, () => {
    // While the AI worked on another shape, the owner may have approved a post with this picture, or deleted the picture. Then the new one stays on its own.
    const parent = more.versionOf !== undefined && one(ctx.db, "SELECT id FROM media WHERE id = ?", more.versionOf) && !isSettled(ctx, more.versionOf) ? more.versionOf : null;
    const added = run(
      ctx.db, "INSERT INTO media (name, mime, size, sha256, file, alt, width, height, seconds, version_of, made, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      clean, mime, bytes.length, sha256, file, more.alt ?? "", size?.width || null, size?.height || null, film?.seconds ?? null, parent, more.made ? JSON.stringify(more.made) : null, ctx.now(),
    ).id;
    // Someone who is looking at such a post right now has not seen this version yet, and must look again before approving.
    if (parent !== null) run(ctx.db, `UPDATE posts SET updated_at = MAX(updated_at + 1, ?2) WHERE ${USES}`, parent, ctx.now());
    return added;
  });
  return mediaView(getMedia(ctx, id));
}

/** ?1 is in the post, or is a file, the cover or the PDF of one of its channels. */
const BESIDE = "?1 IN (json_extract(t.options, '$.cover'), json_extract(t.settled, '$.cover'), json_extract(t.options, '$.paper'), json_extract(t.settled, '$.paper'))";
/** Files of one channel alone. While the rest of a post is open, those of a part that is online already belong to the past. */
const OWN = "((posts.status IN ('approved', 'finished') OR t.status NOT IN ('sent', 'done', 'unknown', 'sending', 'removed')) AND EXISTS (SELECT 1 FROM json_each(t.media) WHERE value = ?1))";
const USES = `(EXISTS (SELECT 1 FROM json_each(posts.media) WHERE value = ?1) OR EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id = posts.id AND (${BESIDE} OR ${OWN})))`;
export const inApprovedPost = (ctx: Ctx, id: number) => !!one(ctx.db, `SELECT id FROM posts WHERE status = 'approved' AND ${USES}`, id);
/** Approved or already public: what people see of this picture must not change any more. */
export const isSettled = (ctx: Ctx, id: number) => !!one(ctx.db, `SELECT id FROM posts WHERE status IN ('approved', 'finished') AND ${USES}`, id);
/** Whether a post has it, or had it when it went out. */
export const isUsed = (ctx: Ctx, id: number) => !!one(ctx.db, `SELECT id FROM posts WHERE ${USES} UNION ALL SELECT id FROM post_targets WHERE media IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(post_targets.media) WHERE value = ?1)`, id);
export const postsWith = (ctx: Ctx, id: number) => one<{ n: number }>(ctx.db, `SELECT COUNT(*) n FROM posts WHERE ${USES}`, id)!.n;

/** A second copy with its own shapes, for when the first one must stay as it is. */
export async function copyMedia(ctx: Ctx, id: number): Promise<number> {
  const copy = async (m: MediaRow, versionOf?: number) => {
    // The money was spent once, so the copy costs nothing.
    const made = m.made ? { ...(JSON.parse(m.made) as object), cost: 0 } : undefined;
    return (await addMedia(ctx, m.name, await fs.readFile(mediaPath(ctx, m)).catch(() => { throw new UserError(`The file ${m.name} is missing.`, 404); }), { alt: m.alt, versionOf, made })).id;
  };
  const row = getMedia(ctx, id);
  const main = await copy(row);
  for (const v of row.versions) await copy(v, main);
  return main;
}

/** A cut of the picture that a strict network accepts. The browser makes it, free of charge. */
export async function addFitted(ctx: Ctx, id: number, bytes: Uint8Array): Promise<MediaItem> {
  const m = getMedia(ctx, id);
  if (m.version_of !== null || !m.mime.startsWith("image/")) throw new UserError("Choose a picture.");
  if (sniff(bytes) !== "image/jpeg") throw new UserError("The new cut must be a JPG picture.");
  const target = isSettled(ctx, id) ? await copyMedia(ctx, id) : id;
  // A cut of a picture made by an AI is still made by an AI.
  await addMedia(ctx, m.name, bytes, { alt: m.alt, versionOf: target, made: m.made ? { ...(JSON.parse(m.made) as object), cost: 0 } : undefined });
  return mediaView(getMedia(ctx, target));
}

/** The same video upright, square or wide. The browser makes it. One that has this shape already makes room for the new one. */
export async function addFilmShape(ctx: Ctx, id: number, to: Shape, bytes: Uint8Array): Promise<MediaItem> {
  const m = getMedia(ctx, id);
  if (m.version_of !== null || m.mime !== "video/mp4") throw new UserError("Choose a video of a post.");
  if (sniff(bytes) !== "video/mp4") throw new UserError("The video must be an MP4 file.");
  const film = await readFilm(async (at, n) => bytes.subarray(at, at + n), bytes.length).catch((e) => { throw e instanceof FilmProblem ? new UserError(e.message) : e; });
  if (!hasShape(film, to)) throw new UserError(`The new video is not ${shape(to).ratio}. Try again.`);
  if (m.seconds !== null && Math.abs(film.seconds - m.seconds) > 1) throw new UserError("The new file is not as long as your video. Try again.");
  const target = isSettled(ctx, id) ? await copyMedia(ctx, id) : id;
  for (const old of getMedia(ctx, target).versions.filter((v) => hasShape(v, to))) {
    run(ctx.db, "DELETE FROM media WHERE id = ?", old.id);
    await fs.rm(mediaPath(ctx, old), { force: true });
  }
  await addMedia(ctx, m.name, bytes, { alt: m.alt, versionOf: target, made: { ai: m.ai, shape: to } });
  return mediaView(getMedia(ctx, target));
}

/** The files that belong to one post only: covers and picture series that were drawn for it, and PDFs. They do not stand among the pictures. */
const LOOSE = "(mime = 'application/pdf' OR json_extract(made, '$.cover') IS NOT NULL OR json_extract(made, '$.series') IS NOT NULL)";
const NO_COVER = "(made IS NULL OR (json_extract(made, '$.cover') IS NULL AND json_extract(made, '$.series') IS NULL))";
/** Those that no post took after a day are of no use to anybody. */
async function sweepLoose(ctx: Ctx): Promise<void> {
  for (const { id } of all<{ id: number }>(ctx.db, `SELECT id FROM media WHERE ${LOOSE} AND version_of IS NULL AND created_at < ?`, ctx.now() - 86_400_000)) if (!isUsed(ctx, id)) await removeMedia(ctx, id);
}
/** A cover that the browser drew. The first file is the main one, the others are the same cover in other shapes. */
export async function addCover(ctx: Ctx, files: Uint8Array[], ai: boolean): Promise<MediaItem> {
  if (!files.length || files.length > 5 || files.some((f) => sniff(f) !== "image/jpeg")) throw new UserError("A cover must be a JPG picture.");
  await sweepLoose(ctx);
  const { id } = await addMedia(ctx, "cover.jpg", files[0]!, { made: { cover: true, ai } });
  for (const f of files.slice(1)) await addMedia(ctx, "cover.jpg", f, { versionOf: id, made: { cover: true, ai } });
  return mediaView(getMedia(ctx, id));
}
/** A picture series that the browser drew. Every slide remembers the whole series, so that it can be changed later, whatever is taken out of the post. */
export async function addSlides(ctx: Ctx, slides: { alt: string; files: Uint8Array[] }[], series: object, ai: boolean): Promise<MediaItem[]> {
  if (slides.some((s) => s.files.some((f) => sniff(f) !== "image/jpeg"))) throw new UserError("A slide must be a JPG picture.");
  await sweepLoose(ctx);
  const out: MediaItem[] = [];
  for (const [i, { alt, files }] of slides.entries()) {
    const name = `slide-${i + 1}.jpg`, made = { series, ai };
    const { id } = await addMedia(ctx, name, files[0]!, { alt, made });
    for (const f of files.slice(1)) await addMedia(ctx, name, f, { alt, versionOf: id, made });
    out.push(mediaView(getMedia(ctx, id)));
  }
  return out;
}
export async function addPaper(ctx: Ctx, name: string, bytes: Uint8Array): Promise<MediaItem> {
  await sweepLoose(ctx);
  return addMedia(ctx, name, bytes, { paper: true });
}

/** Films that the browser made from an uploaded one, because networks do not take the original. Each belongs to the original, which is the one that the owner sees. */
const readyCopies = (ctx: Ctx, of: number): MediaRow[] => withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE mime = 'video/mp4' AND made IS NOT NULL AND json_extract(made, '$.from') = ? ORDER BY id`, of));

/** The film for posts that belongs to an uploaded one, if it was made already. */
export function readyFor(ctx: Ctx, id: number): MediaItem | null {
  if (!isOwnFilm(getMedia(ctx, id))) throw new UserError("This is not a video that you uploaded.", 404);
  const copy = readyCopies(ctx, id)[0];
  return copy ? mediaView(copy) : null;
}
export async function addReady(ctx: Ctx, id: number, bytes: Uint8Array): Promise<MediaItem> {
  const m = getMedia(ctx, id);
  const known = readyFor(ctx, id);
  // Two windows may have worked on it at the same time.
  if (known) return known;
  if (sniff(bytes) !== "video/mp4") throw new UserError("The video must be an MP4 file.");
  const film = await readFilm(async (at, n) => bytes.subarray(at, at + n), bytes.length).catch((e) => { throw e instanceof FilmProblem ? new UserError(e.message) : e; });
  if (m.seconds !== null && Math.abs(film.seconds - m.seconds) > 1) throw new UserError("The new file is not as long as your video. Try again.");
  return addMedia(ctx, m.name, bytes, { alt: m.alt, made: { ai: m.ai, ...(wordsIn(m) && { said: wordsIn(m) }), from: id } });
}

/** For a new video, the uploaded film is taken instead of the smaller one that was made from it for a post. */
export const originals = (ctx: Ctx, ids: number[]): number[] =>
  mediaByIds(ctx, ids).map((m) => { const from = m.made && (JSON.parse(m.made) as { from?: number }).from; return from && one(ctx.db, "SELECT id FROM media WHERE id = ?", from) ? from : m.id; });

/** What can be seen in a file. Films for posts that were made from it get the same words, unless the owner approved a post with them. */
export function describeMedia(ctx: Ctx, id: number, alt: string): void {
  const m = getMedia(ctx, id);
  if (inApprovedPost(ctx, m.version_of ?? m.id)) throw new UserError("This file belongs to an approved post. Edit the post first.", 409);
  run(ctx.db, "UPDATE media SET alt = ?1 WHERE id = ?2 OR version_of = ?2", alt, m.id);
  for (const c of readyCopies(ctx, m.id)) if (!inApprovedPost(ctx, c.id)) run(ctx.db, "UPDATE media SET alt = ? WHERE id = ?", alt, c.id);
}

/** A film from the editor. When the first one was put together here, the new one says the same words and has the same mark for AI. */
export function keepEditedFilm(ctx: Ctx, id: number, from: MediaRow, made: { ai: boolean; said: string; edited: number }): MediaItem {
  run(ctx.db, "UPDATE media SET alt = ?, made = ? WHERE id = ?", from.alt, made.ai || made.said ? JSON.stringify(made) : null, id);
  return mediaView(getMedia(ctx, id));
}

/** Deletes a photo or a video that the owner added. */
export async function removeUpload(ctx: Ctx, id: number): Promise<void> {
  const m = getMedia(ctx, id);
  if ((m.made !== null && !isOwnFilm(m)) || m.version_of !== null) throw new UserError("This is not a file that you uploaded.", 404);
  await removeMedia(ctx, id);
  audit(ctx, "user", "upload.deleted", { id });
}

/** Deletes a picture with all its shapes, or a video. One that belongs to a post stays. */
export async function removeMedia(ctx: Ctx, id: number): Promise<void> {
  const row = getMedia(ctx, id);
  if (row.version_of !== null) throw new UserError("This is one shape of another picture. Delete that picture.", 409);
  const copies = readyCopies(ctx, id);
  const posts = [row, ...copies].reduce((n, m) => n + postsWith(ctx, m.id), 0);
  if (posts) throw new UserError(`This ${row.mime.startsWith("video/") ? "video" : "picture"} is used in ${posts === 1 ? "a post" : `${posts} posts`}. Remove it there first.`, 409);
  for (const m of [row, ...copies]) run(ctx.db, "DELETE FROM media WHERE id = ?", m.id);
  for (const m of [row, ...copies].flatMap((x) => [x, ...x.versions])) await fs.rm(mediaPath(ctx, m), { force: true });
}

/** Pictures from the studio, newest first. */
export const madePictures = (ctx: Ctx, limit: number): MediaRow[] => withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE made IS NOT NULL AND ${NO_COVER} AND mime LIKE 'image/%' AND version_of IS NULL ORDER BY id DESC LIMIT ?`, limit));
/** All pictures of the business, its own photos too, newest first. */
export const allPictures = (ctx: Ctx, limit: number): MediaRow[] => withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE mime LIKE 'image/%' AND ${NO_COVER} AND version_of IS NULL ORDER BY id DESC LIMIT ?`, limit));
/** Films that the owner added, those that came out of the editor, and those from an AI ("shot"). Finished videos of the page Videos are not among them. */
const isOwnFilm = (m: Pick<MediaRow, "mime" | "made">): boolean => m.mime.startsWith("video/") && (m.made === null || ((x: object) => "edited" in x || "shot" in x)(JSON.parse(m.made) as object));
/** The same as a question to the database. */
const OWN_FILM = "(mime LIKE 'video/%' AND (made IS NULL OR json_extract(made, '$.edited') IS NOT NULL OR json_extract(made, '$.shot') IS NOT NULL))";
/** One that can be cut. A few kinds of files can only be posted as they are. */
export const isClip = (m: Pick<MediaRow, "mime" | "made" | "seconds">): boolean => isOwnFilm(m) && m.seconds !== null;
export const allClips = (ctx: Ctx, limit: number): MediaRow[] => withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE ${OWN_FILM} AND seconds IS NOT NULL ORDER BY id DESC LIMIT ?`, limit));
/** Photos and videos that the owner added, here, in a post or by phone, newest first. */
export function uploads(ctx: Ctx, kind: "image" | "video", limit: number): Upload[] {
  const rows = withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE ${kind === "video" ? OWN_FILM : "mime LIKE 'image/%' AND made IS NULL"} AND version_of IS NULL ORDER BY id DESC LIMIT ?`, limit));
  const copies = Map.groupBy(kind === "video" ? all<{ id: number; original: number }>(ctx.db, "SELECT id, json_extract(made, '$.from') original FROM media WHERE mime = 'video/mp4' AND json_extract(made, '$.from') IS NOT NULL") : [], (c) => c.original);
  return rows.map((m) => ({ ...mediaView(m), createdAt: m.created_at, posts: [m, ...(copies.get(m.id) ?? [])].reduce((n, x) => n + postsWith(ctx, x.id), 0) }));
}
/** Everything that a post can have: pictures, uploaded videos, and the finished videos from the page Videos. */
export const forPosts = (ctx: Ctx, limit: number): MediaItem[] =>
  withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE version_of IS NULL AND ((mime LIKE 'image/%' AND ${NO_COVER}) OR ${OWN_FILM} OR id IN (SELECT media_id FROM videos)) ORDER BY id DESC LIMIT ?`, limit)).map(mediaView);

const measured = new WeakMap<Ctx, Promise<void>>();
/** Looks up how long and how large videos are that were added before the app wanted to know. Once is enough. */
export function measureOld(ctx: Ctx): Promise<void> {
  const work = measured.get(ctx) ?? (async () => {
    for (const m of all<{ id: number; file: string; size: number }>(ctx.db, "SELECT id, file, size FROM media WHERE mime LIKE 'video/%' AND (width IS NULL OR seconds IS NULL)")) {
      const found = await look(path.join(folder(ctx), m.file), m.size).catch(() => null);
      if (found) run(ctx.db, "UPDATE media SET seconds = ?, width = ?, height = ? WHERE id = ?", found.film.seconds, found.film.width || null, found.film.height || null, m.id);
    }
  })();
  measured.set(ctx, work);
  return work;
}
/** What people read and hear in a video that was made here. */
export const wordsIn = (m: Pick<MediaRow, "made">): string => (m.made ? ((JSON.parse(m.made) as { said?: string }).said ?? "") : "");

/** Of every file the shape that suits this network and these settings. This is what goes out, and what the owner approves. A PDF takes the place of all of them. */
export const mediaForNetwork = (rows: MediaRow[], network: string, o: Options = {}): MediaRow[] => (o.paper ? [] : rows.map((m) => pictureFor(network, m, o)));

export function getMedia(ctx: Ctx, id: number): MediaRow {
  const row = one<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE id = ?`, id);
  if (!row) throw new UserError("This file no longer exists.", 404);
  return withVersions(ctx, [row])[0]!;
}

export function mediaByIds(ctx: Ctx, ids: number[]): MediaRow[] {
  if (!ids.length) return [];
  const rows = new Map(withVersions(ctx, all<Stored>(ctx.db, `SELECT ${COLUMNS} FROM media WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids)).map((r) => [r.id, r]));
  return ids.flatMap((id) => rows.get(id) ?? []);
}

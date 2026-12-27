/**
 * Reads the table of contents of an MP4 or MOV file, as phones, cameras and other programs write it.
 * The server wants to know how long a film is. The browser also needs to know where every picture and every piece of sound lies.
 */
export interface Piece { at: number; size: number; /** When it is shown or heard, in seconds from the start of the film. */ time: number; /** A picture that needs no other one. */ key: boolean }
export interface FilmSound { codec: string; /** The "AudioSpecificConfig" of AAC sound. */ config: Uint8Array | null; pieces: Piece[] }
export interface Film {
  seconds: number;
  /** As people see it, after turning. */
  width: number;
  height: number;
  /** Phones store an upright film lying on its side, with a note by how many degrees to turn it clockwise. */
  turn: 0 | 90 | 180 | 270;
  /** For example "avc1.640028". */
  codec: string;
  config: Uint8Array | null;
  /** In the order in which they have to be unpacked. */
  pictures: Piece[];
  sound: FilmSound | null;
}
/** What is wrong with a file, in words for its owner. */
export class FilmProblem extends Error {}
/** Gives a part of the file. */
export type Read = (at: number, length: number) => Promise<Uint8Array>;

/** Networks get files of up to this size from the app. */
export const MAX_UPLOAD = 50_000_000;
/** A film that the owner keeps here may be larger. For a post, the browser makes a smaller one from it. */
export const MAX_CLIP = 300_000_000;
export const TOO_LARGE = `The video is larger than ${MAX_CLIP / 1e6} MB. Cut it on your phone first, or save it smaller.`;

/** Networks take MP4 files of a certain size. Pictures were checked when they came. */
export const fitsPosts = (m: { mime: string; size: number }): boolean => !m.mime.startsWith("video/") || (m.mime === "video/mp4" && m.size <= MAX_UPLOAD);

/** What a new film shall be like. */
export interface Aim { width: number; height: number; fps: number; seconds: number }
/** A longer film would look bad in a file of 50 MB. */
const LONGEST = 5 * 60;
const POINTS = 1920 * 1080;

/** The size and speed of a film for posts that is made from another one. The shape stays, and nothing is cut off. */
export function aimFor(film: Pick<Film, "width" | "height" | "seconds"> & { pictures: { length: number } }): Aim {
  if (film.seconds > LONGEST + 1) throw new FilmProblem(`This video has to become smaller for a post, and that works for up to ${LONGEST / 60} minutes. Cut it on your phone first, or show a part of it with “Start a video with it” on the page Videos.`);
  const small = Math.min(1, 1920 / Math.max(film.width, film.height), Math.sqrt(POINTS / (film.width * film.height)));
  // H.264 wants even numbers.
  const even = (n: number) => Math.max(2, 2 * Math.floor((n * small) / 2 + 1e-6));
  let fps = film.pictures.length / film.seconds;
  while (fps > 31) fps /= 2;
  // Some programs only write a picture when something moves.
  return { width: even(film.width), height: even(film.height), fps: fps < 23 ? 30 : Math.round(fps), seconds: film.seconds };
}

const BROKEN = "This video cannot be read. The file may be incomplete. Copy it from the phone or the camera once more.";
const NO_FILM = "Only MP4 and MOV videos can be used. Save the video as MP4, and try again.";
const MOST_PIECES = 2_000_000;

interface Box { type: string; from: number; to: number }
const name = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
function boxes(v: DataView, from: number, to: number): Box[] {
  const out: Box[] = [];
  while (from + 8 <= to) {
    let size = v.getUint32(from), head = 8;
    if (size === 1 && from + 16 <= to) { size = Number(v.getBigUint64(from + 8)); head = 16; }
    else if (size === 0) size = to - from;
    if (size < head || from + size > to) break;
    out.push({ type: name(v, from + 4), from: from + head, to: from + size });
    from += size;
  }
  return out;
}
const inside = (v: DataView, box: Box | undefined, ...way: string[]): Box | undefined => way.reduce<Box | undefined>((b, type) => b && boxes(v, b.from, b.to).find((x) => x.type === type), box);

/** Everything but the table of contents is jumped over, so a large file costs no memory. */
async function contents(read: Read, size: number): Promise<DataView> {
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 0;
  if (size < 8) throw new FilmProblem(NO_FILM);
  for (let i = 0; i < 500 && at + 8 <= size; i++) {
    const head = view(await read(at, Math.min(16, size - at)));
    if (head.byteLength < 8) break;
    const picture = head.byteLength >= 12 && name(head, 4) === "ftyp" && /^(hei|mif1|msf1|avi)/.test(name(head, 8));
    if (i === 0 && (picture || !/^(ftyp|moov|mdat|wide|free|skip|uuid|pnot)$/.test(name(head, 4)))) throw new FilmProblem(NO_FILM);
    let length = head.getUint32(0);
    if (length === 1 && head.byteLength >= 16) length = Number(head.getBigUint64(8));
    else if (length === 0) length = size - at;
    if (length < 8 || !/^[\w ©-]{4}$/.test(name(head, 4))) break;
    if (name(head, 4) === "moov") {
      if (at + length > size || length > 60_000_000) break;
      return view(await read(at, length));
    }
    at += length;
  }
  throw new FilmProblem(BROKEN);
}

const hex = (n: number) => n.toString(16).padStart(2, "0");
/** The exact name of the way in which the pictures are packed. Browsers ask for it. */
function pictureCodec(v: DataView, entry: Box): { codec: string; config: Uint8Array | null } | null {
  const parts = boxes(v, entry.from + 78, entry.to);
  const part = (type: string) => { const b = parts.find((x) => x.type === type); return b && new Uint8Array(v.buffer, v.byteOffset + b.from, b.to - b.from).slice(); };
  const avc = part("avcC"), hevc = part("hvcC"), av1 = part("av1C"), vp9 = part("vpcC");
  if (avc && avc.length > 6) return { codec: `${entry.type === "avc3" ? "avc3" : "avc1"}.${hex(avc[1]!)}${hex(avc[2]!)}${hex(avc[3]!)}`, config: avc };
  if (hevc && hevc.length > 22) {
    let flags = 0;
    for (let i = 0; i < 32; i++) if (hevc[2 + (i >> 3)]! & (0x80 >> (i & 7))) flags += 2 ** i;
    const limits = [...hevc.subarray(6, 12)];
    while (limits.at(-1) === 0) limits.pop();
    return { codec: [`${/^(hev1|dvhe)$/.test(entry.type) ? "hev1" : "hvc1"}`, `${["", "A", "B", "C"][hevc[1]! >> 6]}${hevc[1]! & 31}`, flags.toString(16), `${hevc[1]! & 32 ? "H" : "L"}${hevc[12]}`, ...limits.map((x) => x.toString(16))].join("."), config: hevc };
  }
  if (av1 && av1.length > 2) return { codec: `av01.${av1[1]! >> 5}.${String(av1[1]! & 31).padStart(2, "0")}${av1[2]! & 128 ? "H" : "M"}.${av1[2]! & 64 ? (av1[2]! & 32 ? "12" : "10") : "08"}`, config: null };
  if (vp9 && vp9.length > 6) return { codec: `vp09.${[vp9[4]!, vp9[5]!, vp9[6]! >> 4].map((x) => String(x).padStart(2, "0")).join(".")}`, config: null };
  return null;
}

/** The settings of AAC sound lie in a box inside a box, and the lengths have no fixed size. */
function soundCodec(v: DataView, entry: Box): { codec: string; config: Uint8Array | null } {
  if (entry.type !== "mp4a") return { codec: entry.type, config: null };
  const version = v.getUint16(entry.from + 8);
  const parts = boxes(v, entry.from + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0), entry.to);
  const esds = parts.find((b) => b.type === "esds") ?? inside(v, parts.find((b) => b.type === "wave"), "esds");
  if (!esds) return { codec: "mp4a", config: null };
  let kind = 0;
  for (let at = esds.from + 4; at + 2 < esds.to; ) {
    const tag = v.getUint8(at++);
    let length = 0;
    for (let i = 0; i < 4; i++) { const b = v.getUint8(at++); length = length * 128 + (b & 127); if (!(b & 128)) break; }
    if (tag === 3) { const flags = v.getUint8(at + 2); at += 3 + (flags & 128 ? 2 : 0) + (flags & 64 ? 1 + v.getUint8(at + 3) : 0) + (flags & 32 ? 2 : 0); }
    else if (tag === 4) { kind = v.getUint8(at); at += 13; }
    else if (tag === 5) return { codec: `mp4a.${hex(kind)}`, config: new Uint8Array(v.buffer, v.byteOffset + at, Math.min(length, esds.to - at)).slice() };
    else at += length;
  }
  return { codec: `mp4a.${hex(kind)}`, config: null };
}

/** Where each picture or piece of sound lies, and when it comes. */
function pieces(v: DataView, table: Box, scale: number, shift: number): { list: Piece[]; seconds: number } {
  const part = new Map(boxes(v, table.from, table.to).map((b) => [b.type, b]));
  const rows = (type: string, width: number): { from: number; count: number; version: number } => {
    const b = part.get(type);
    if (!b) return { from: 0, count: 0, version: 0 };
    const count = v.getUint32(b.from + 4);
    if (b.from + 8 + count * width > b.to) throw new FilmProblem(BROKEN);
    return { from: b.from + 8, count, version: v.getUint8(b.from) };
  };
  const sizes = part.get("stsz");
  if (!sizes) throw new FilmProblem(BROKEN);
  const same = v.getUint32(sizes.from + 4), count = v.getUint32(sizes.from + 8);
  if (count > MOST_PIECES || (!same && sizes.from + 12 + count * 4 > sizes.to)) throw new FilmProblem(BROKEN);

  const list: Piece[] = Array.from({ length: count }, (_, i) => ({ at: 0, size: same || v.getUint32(sizes.from + 12 + i * 4), time: 0, key: !part.has("stss") }));
  const steps = rows("stts", 8), delays = rows("ctts", 8), keys = rows("stss", 4), runs = rows("stsc", 12);
  const wide = part.has("co64"), places = wide ? rows("co64", 8) : rows("stco", 4);

  let clock = 0, seconds = 0;
  for (let r = 0, i = 0; r < steps.count && i < count; r++) {
    const much = v.getUint32(steps.from + r * 8), step = v.getUint32(steps.from + r * 8 + 4);
    for (let n = 0; n < much && i < count; n++, i++) { list[i]!.time = clock; clock += step; }
  }
  const last = clock;
  for (let r = 0, i = 0; r < delays.count && i < count; r++) {
    const much = v.getUint32(delays.from + r * 8), delay = v.getInt32(delays.from + r * 8 + 4);
    for (let n = 0; n < much && i < count; n++, i++) list[i]!.time += delay;
  }
  const length = count ? last / count : 0;
  for (const p of list) { p.time = p.time / scale + shift; seconds = Math.max(seconds, p.time + length / scale); }
  for (let r = 0; r < keys.count; r++) { const p = list[v.getUint32(keys.from + r * 4) - 1]; if (p) p.key = true; }

  for (let r = 0, i = 0; r < runs.count && i < count; r++) {
    const first = v.getUint32(runs.from + r * 12) - 1, much = v.getUint32(runs.from + r * 12 + 4);
    const until = r + 1 < runs.count ? v.getUint32(runs.from + (r + 1) * 12) - 1 : places.count;
    for (let chunk = first; chunk < Math.min(until, places.count) && i < count; chunk++) {
      let at = wide ? Number(v.getBigUint64(places.from + chunk * 8)) : v.getUint32(places.from + chunk * 4);
      for (let n = 0; n < much && i < count; n++, i++) { list[i]!.at = at; at += list[i]!.size; }
    }
  }
  return { list, seconds };
}

/** Some films start a little later than their first picture, or show less than they hold. */
function shiftOf(v: DataView, track: Box, scale: number, movie: number): number {
  const list = inside(v, track, "edts", "elst");
  if (!list || !movie) return 0;
  const long = v.getUint8(list.from) === 1, width = long ? 20 : 12;
  let wait = 0;
  for (let i = 0, at = list.from + 8; i < v.getUint32(list.from + 4) && at + width <= list.to; i++, at += width) {
    const start = long ? Number(v.getBigInt64(at + 8)) : v.getInt32(at + 4);
    if (start >= 0) return wait - start / scale;
    wait += (long ? Number(v.getBigUint64(at)) : v.getUint32(at)) / movie;
  }
  return wait;
}

function readContents(v: DataView): Film {
  const all: Box = { type: "moov", from: 8 + (v.getUint32(0) === 1 ? 8 : 0), to: v.byteLength };
  const header = inside(v, all, "mvhd");
  const movie = header ? v.getUint32(header.from + (v.getUint8(header.from) === 1 ? 20 : 12)) : 0;
  let film: Omit<Film, "sound"> | null = null, sound: FilmSound | null = null, strange = false;
  for (const track of boxes(v, all.from, all.to).filter((b) => b.type === "trak")) {
    const media = inside(v, track, "mdia"), hdlr = inside(v, media, "hdlr"), mdhd = inside(v, media, "mdhd"), table = inside(v, media, "minf", "stbl"), tkhd = inside(v, track, "tkhd");
    const entry = ((b) => b && boxes(v, b.from + 8, b.to)[0])(inside(v, table, "stsd"));
    if (!hdlr || !mdhd || !table || !tkhd || !entry) continue;
    const kind = name(v, hdlr.from + 8);
    const scale = v.getUint32(mdhd.from + (v.getUint8(mdhd.from) === 1 ? 20 : 12)) || 1;
    const take = () => pieces(v, table, scale, shiftOf(v, track, scale, movie));
    if (kind === "vide" && !film) {
      const packed = pictureCodec(v, entry);
      if (!packed) { strange = true; continue; }
      const { list, seconds } = take();
      if (!list.length) continue;
      const m = tkhd.from + (v.getUint8(tkhd.from) === 1 ? 52 : 40);
      const [a, b, c, d] = [0, 4, 12, 16].map((x) => Math.sign(Math.round(v.getInt32(m + x) / 65536))) as [number, number, number, number];
      const turn = a === 0 && b === 1 && c === -1 ? 90 : a === -1 && d === -1 ? 180 : a === 0 && b === -1 && c === 1 ? 270 : 0;
      const [w, h] = [Math.round(v.getUint32(m + 36) / 65536) || v.getUint16(entry.from + 24), Math.round(v.getUint32(m + 40) / 65536) || v.getUint16(entry.from + 26)];
      if (!w || !h || w > 16_384 || h > 16_384) throw new FilmProblem(BROKEN);
      film = { ...packed, seconds, turn, pictures: list, ...(turn % 180 ? { width: h, height: w } : { width: w, height: h }) };
    } else if (kind === "soun" && !sound) {
      const { list } = take();
      if (list.length) sound = { ...soundCodec(v, entry), pieces: list };
    }
  }
  if (film && film.seconds > 0) return { ...film, sound };
  if (strange) throw new FilmProblem("This kind of video is not supported. Save it as a normal MP4 file with H.264, and try again.");
  if (inside(v, all, "mvex")) throw new FilmProblem("This video is stored in many small pieces, as some recording programs do. Open it in a video program, save it as a normal MP4 file, and try again.");
  throw new FilmProblem("There are no moving pictures in this file.");
}

export async function readFilm(read: Read, size: number): Promise<Film> {
  const table = await contents(read, size);
  try {
    const film = readContents(table);
    if ([...film.pictures, ...(film.sound?.pieces ?? [])].some((p) => p.at + p.size > size)) throw new FilmProblem(BROKEN);
    return film;
  } catch (e) {
    // Reading behind the end: the file does not hold what it promises.
    throw e instanceof FilmProblem ? e : new FilmProblem(BROKEN);
  }
}

/** iPhones pack films in a way that not every computer can open. */
export const isHevc = (film: Pick<Film, "codec">): boolean => /^(hvc1|hev1)/.test(film.codec);

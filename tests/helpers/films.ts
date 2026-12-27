/** Small films with invented contents, written in the ways of different phones and programs. The bytes of a picture say which one it is. */
const text = (s: string) => new TextEncoder().encode(s);
const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const u8 = (...n: number[]) => Uint8Array.from(n);
const u16 = (...n: number[]) => u8(...n.flatMap((x) => [(x >> 8) & 255, x & 255]));
const u32 = (...n: number[]) => u8(...n.flatMap((x) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]));
const u64 = (...n: number[]) => u32(...n.flatMap((x) => [Math.floor(x / 2 ** 32), x >>> 0]));
const box = (type: string, ...parts: Uint8Array[]) => { const body = join(parts); return join([u32(body.length + 8), text(type), body]); };
const full = (type: string, version: number, ...parts: Uint8Array[]) => box(type, u8(version, 0, 0, 0), ...parts);

export const AVC = u8(1, 100, 0, 40, 255, 225, 0, 0, 1, 0, 0);
export const HEVC = u8(1, 1, 0x60, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 93, 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0x0f, 0);

export interface Wish {
  brand?: string;
  width?: number; height?: number; turn?: 0 | 90 | 180 | 270;
  entry?: { type: string; config: string; bytes: Uint8Array };
  /** Pictures in the order of the file, with the number of steps by which each one is shown later. */
  delays?: number[];
  count?: number;
  /** In steps of the film: the first so many are not shown. */
  skip?: number;
  /** In thousandths of a second: nothing is shown before. */
  wait?: number;
  /** Large files use wider numbers. */
  wide?: boolean;
  sound?: "aac" | "quicktime" | "pcm" | null;
  pieces?: boolean;
}

/** 30 pictures a second. The contents come first and the table last, as phones do it. */
export function phoneFilm(w: Wish = {}): Uint8Array<ArrayBuffer> {
  const { width = 1920, height = 1080, turn = 0, count = 60, wide = false, sound = "aac" } = w;
  const entry = w.entry ?? { type: "avc1", config: "avcC", bytes: AVC };
  const version = wide ? 1 : 0, clock = wide ? u64 : u32;
  const head = box("ftyp", text(w.brand ?? "mp42"), u32(0), text("isommp42"));
  const pictures = Array.from({ length: count }, (_, i) => new Uint8Array(20 + (i % 9)).fill(i)), sounds = Array.from({ length: 94 }, (_, i) => new Uint8Array(6 + (i % 4)).fill(100 + i));
  // Ten pictures, then sound, and so on. The last part is shorter.
  const parts: Uint8Array[] = [], places: { pictures: [number, number][]; sounds: [number, number][] } = { pictures: [], sounds: [] };
  let at = head.length + (wide ? 16 : 8);
  for (let p = 0, s = 0; p < pictures.length || s < sounds.length; p += 10, s += 16) for (const [list, from, much, to] of [[pictures, p, 10, places.pictures], [sounds, s, 16, places.sounds]] as const) {
    const these = list.slice(from, from + much);
    if (!these.length) continue;
    to.push([at, these.length]);
    parts.push(...these);
    at += these.reduce((n, x) => n + x.length, 0);
  }
  const data = join(parts);
  const turned = { 0: [1, 0, 0, 1], 90: [0, 1, -1, 0], 180: [-1, 0, 0, -1], 270: [0, -1, 1, 0] }[turn].map((x) => x * 65536);
  const table = (list: Uint8Array[], spots: [number, number][], what: Uint8Array, step: number, more: Uint8Array[]) => box("stbl",
    full("stsd", 0, u32(1), what), full("stts", 0, u32(1, w.pieces ? 0 : list.length, step)), ...more,
    full("stsc", 0, u32(2, 1, spots[0]![1], 1, spots.length, spots.at(-1)![1], 1)), full("stsz", 0, u32(0, w.pieces ? 0 : list.length), u32(...(w.pieces ? [] : list.map((x) => x.length)))),
    wide ? full("co64", 0, u32(spots.length), u64(...spots.map((x) => x[0]))) : full("stco", 0, u32(spots.length, ...spots.map((x) => x[0]))));
  const track = (kind: "vide" | "soun", scale: number, length: number, inner: Uint8Array) => box("trak",
    full("tkhd", version, clock(0, 0), u32(1, 0), clock(2000), u32(0, 0), u16(0, 0, 0, 0), u32(turned[0]!, turned[1]!, 0, turned[2]!, turned[3]!, 0, 0, 0, 0x40000000), u32(...(kind === "vide" ? [width * 65536, height * 65536] : [0, 0]))),
    ...(kind === "vide" && (w.skip || w.wait) ? [box("edts", full("elst", version, u32(w.wait ? 2 : 1), ...(w.wait ? [clock(w.wait), wide ? u32(-1, -1) : u32(-1), u32(65536)] : []), clock(2000, (w.skip ?? 0) * 512), u32(65536)))] : []),
    box("mdia", full("mdhd", version, clock(0, 0), u32(scale), clock(length), u32(0)), full("hdlr", 0, u32(0), text(kind), u32(0, 0, 0), u8(0)), box("minf", inner)));
  const esds = full("esds", 0, u8(3, 25), u16(2), u8(0), u8(4, 17, 0x40, 0x15, 0, 0, 0), u32(128_000, 128_000), u8(5, 2, 0x11, 0x90), u8(6, 1, 2));
  const soundEntry = box(sound === "pcm" ? "sowt" : "mp4a", new Uint8Array(6), u16(1), u16(sound === "quicktime" ? 1 : 0, 0), u32(0), u16(2, 16, 0, 0), u32(48_000 * 65536), ...(sound === "quicktime" ? [new Uint8Array(16), box("wave", box("frma", text("mp4a")), esds)] : sound === "aac" ? [esds] : []));
  const moov = box("moov",
    full("mvhd", version, clock(0, 0), u32(1000), clock(2000), u32(0x10000), new Uint8Array(76)),
    // A track with neither pictures nor sound, as phones write it for the place or the movement.
    box("trak", full("tkhd", 0, new Uint8Array(80)), box("mdia", full("mdhd", 0, u32(0, 0, 1000, 0, 0)), full("hdlr", 0, u32(0), text("meta"), u32(0, 0, 0), u8(0)), box("minf"))),
    track("vide", 15_360, count * 512, table(pictures, places.pictures, box(entry.type, new Uint8Array(24), u16(width, height), new Uint8Array(50), box(entry.config, entry.bytes)), 512, [
      ...(w.delays ? [full("ctts", 1, u32(count, ...Array.from({ length: count }, (_, i) => [1, w.delays![i % w.delays!.length]! * 512]).flat()))] : []), full("stss", 0, u32(2, 1, 31)),
    ])),
    ...(sound ? [track("soun", 48_000, 94 * 1024, table(sounds, places.sounds, soundEntry, 1024, []))] : []),
    ...(w.pieces ? [box("mvex", full("trex", 0, u32(1, 1, 0, 0, 0)))] : []));
  return join([head, ...(wide ? [u32(1), text("mdat"), u64(data.length + 16)] : [u32(data.length + 8), text("mdat")]), data, moov]) as Uint8Array<ArrayBuffer>;
}

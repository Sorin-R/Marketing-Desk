/**
 * Writes an MP4 file from parts that the browser has already packed: H.264 pictures and AAC sound.
 * The table of contents comes first, so that a player can start before it has the whole file.
 */
export interface Sample { data: Uint8Array; /** Where a player can start. */ key: boolean }
export interface VideoTrack { width: number; height: number; fps: number; /** The "avcC" record of the encoder. */ config: Uint8Array; samples: Sample[]; colour?: { primaries: number; transfer: number; matrix: number; full: boolean } }
export interface AudioTrack { rate: number; channels: number; bitrate: number; /** The "AudioSpecificConfig" record of the encoder. */ config: Uint8Array; /** Each holds 1024 values. */ samples: Uint8Array[] }

const TIME = 1000;
export const PER_SOUND = 1024;
const text = new TextEncoder();

const join = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const u8 = (...n: number[]) => Uint8Array.from(n);
const u16 = (...n: number[]) => u8(...n.flatMap((x) => [(x >>> 8) & 255, x & 255]));
const u32 = (...n: number[]) => {
  const out = new Uint8Array(n.length * 4);
  const v = new DataView(out.buffer);
  n.forEach((x, i) => v.setUint32(i * 4, x));
  return out;
};
const box = (type: string, ...parts: Uint8Array[]) => { const body = join(parts); return join([u32(body.length + 8), text.encode(type), body]); };
const full = (type: string, flags: number, ...parts: Uint8Array[]) => box(type, u32(flags), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/** A length and its contents, as the sound part of the standard wants it. */
const descriptor = (tag: number, ...parts: Uint8Array[]) => { const body = join(parts); return join([u8(tag, 0x80, 0x80, 0x80, body.length), body]); };

function sampleTable(entry: Uint8Array, sizes: number[], step: number, chunks: { offset: number; count: number }[], keys?: number[]): Uint8Array {
  const runs = chunks.flatMap((c, i) => (c.count === chunks[i - 1]?.count ? [] : [[i + 1, c.count, 1]]));
  return box("stbl",
    full("stsd", 0, u32(1), entry),
    full("stts", 0, u32(1, sizes.length, step)),
    ...(keys ? [full("stss", 0, u32(keys.length, ...keys))] : []),
    full("stsc", 0, u32(runs.length, ...runs.flat())),
    full("stsz", 0, u32(0, sizes.length), u32(...sizes)),
    full("stco", 0, u32(chunks.length, ...chunks.map((c) => c.offset))),
  );
}

interface Track { id: number; kind: "vide" | "soun"; scale: number; length: number; width: number; height: number; table: Uint8Array }
function trackBox(t: Track): Uint8Array {
  const inMovie = Math.round((t.length / t.scale) * TIME);
  const video = t.kind === "vide";
  return box("trak",
    full("tkhd", 3, u32(0, 0, t.id, 0, inMovie, 0, 0), u16(0, video ? 0 : 1, video ? 0 : 0x100, 0), MATRIX, u32(t.width * 65536, t.height * 65536)),
    box("mdia",
      full("mdhd", 0, u32(0, 0, t.scale, t.length), u16(0x55c4, 0)),
      full("hdlr", 0, u32(0), text.encode(t.kind), u32(0, 0, 0), text.encode(video ? "Video\0" : "Sound\0")),
      box("minf",
        video ? full("vmhd", 1, u16(0, 0, 0, 0)) : full("smhd", 0, u16(0, 0)),
        box("dinf", full("dref", 0, u32(1), full("url ", 1))),
        t.table,
      ),
    ),
  );
}

export function writeMp4(video: VideoTrack, audio: AudioTrack | null): Uint8Array<ArrayBuffer> {
  const colour = video.colour && box("colr", text.encode("nclx"), u16(video.colour.primaries, video.colour.transfer, video.colour.matrix), u8(video.colour.full ? 0x80 : 0));
  const pictureEntry = box("avc1",
    u8(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(16), u16(video.width, video.height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff),
    box("avcC", video.config), ...(colour ? [colour] : []), box("pasp", u32(1, 1)),
  );
  const soundEntry = audio && box("mp4a",
    u8(0, 0, 0, 0, 0, 0), u16(1), u32(0, 0), u16(audio.channels, 16, 0, 0), u32(audio.rate * 65536),
    full("esds", 0, descriptor(3, u16(2), u8(0), descriptor(4, u8(0x40, 0x15, 0, 0, 0), u32(audio.bitrate, audio.bitrate), descriptor(5, audio.config)), descriptor(6, u8(2)))),
  );

  // Picture and sound take turns, a second each, so that a player never has to jump around in the file.
  const parts: { track: 0 | 1; data: Uint8Array[] }[] = [];
  const seconds = Math.ceil(video.samples.length / video.fps);
  for (let s = 0, sound = 0; s < seconds; s++) {
    parts.push({ track: 0, data: video.samples.slice(s * video.fps, (s + 1) * video.fps).map((x) => x.data) });
    if (!audio) continue;
    const until = s === seconds - 1 ? audio.samples.length : Math.min(audio.samples.length, Math.ceil(((s + 1) * audio.rate) / PER_SOUND));
    if (until > sound) parts.push({ track: 1, data: audio.samples.slice(sound, until) });
    sound = until;
  }

  const head = box("ftyp", text.encode("isom"), u32(512), text.encode("isomiso2avc1mp41"));
  const index = (start: number) => {
    const chunks: { offset: number; count: number }[][] = [[], []];
    let offset = start;
    for (const p of parts) {
      chunks[p.track]!.push({ offset, count: p.data.length });
      offset += p.data.reduce((n, d) => n + d.length, 0);
    }
    const length = video.samples.length;
    const keys = video.samples.flatMap((x, i) => (x.key ? [i + 1] : []));
    const movie = Math.round((length / video.fps) * TIME);
    return box("moov",
      full("mvhd", 0, u32(0, 0, TIME, movie, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0), u32(audio ? 3 : 2)),
      trackBox({ id: 1, kind: "vide", scale: video.fps * 512, length: length * 512, width: video.width, height: video.height, table: sampleTable(pictureEntry, video.samples.map((x) => x.data.length), 512, chunks[0]!, keys) }),
      ...(audio ? [trackBox({ id: 2, kind: "soun", scale: audio.rate, length: audio.samples.length * PER_SOUND, width: 0, height: 0, table: sampleTable(soundEntry!, audio.samples.map((x) => x.length), PER_SOUND, chunks[1]!) })] : []),
    );
  };
  // The table has the same size wherever the data starts.
  const start = head.length + index(0).length + 8;
  const data = parts.flatMap((p) => p.data);
  const size = data.reduce((n, d) => n + d.length, 0);
  return join([head, index(start), u32(size + 8), text.encode("mdat"), ...data]);
}

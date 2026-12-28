/** Small copies for the AI: of a picture, or of a few moments of a video in one picture. The original stays as it is. */
import { MOST_VIEW, VIEW_SIDE } from "../../shared/attach.ts";
import { LONGEST_FIND } from "../../shared/finds.ts";
import type { MediaItem } from "../../shared/types.ts";
import { mediaUrl } from "../posts.tsx";
import { type Moments, momentsOf, openMoments } from "./moments.ts";

const MOMENTS = 6;
const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function sheet(width: number, height: number): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const c = canvas.getContext("2d")!;
  c.imageSmoothingQuality = "high";
  // A JPG has no transparent parts. Without this, they would be black.
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, c];
}

async function ofPicture(item: MediaItem): Promise<OffscreenCanvas> {
  const response = await fetch(mediaUrl(item));
  if (!response.ok) throw new Error(`The picture ${item.name} could not be opened.`);
  const image = await createImageBitmap(await response.blob());
  const small = Math.min(1, VIEW_SIDE / Math.max(image.width, image.height));
  const [canvas, c] = sheet(image.width * small, image.height * small);
  c.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas;
}

/** Some moments side by side, with the time in each. */
async function moments(film: Moments, times: number[], show: (s: number) => string = time): Promise<OffscreenCanvas> {
  const columns = Math.min(times.length, film.height > film.width ? 3 : 2), rows = Math.ceil(times.length / columns), gap = 8;
  const small = Math.min(1, (VIEW_SIDE - gap * (columns - 1)) / columns / film.width, (VIEW_SIDE - gap * (rows - 1)) / rows / film.height);
  const w = Math.round(film.width * small), h = Math.round(film.height * small), size = Math.max(16, Math.round(Math.min(w, h) / 12));
  const [canvas, c] = sheet(columns * w + gap * (columns - 1), rows * h + gap * (rows - 1));
  c.font = `600 ${size}px system-ui, sans-serif`;
  c.textBaseline = "middle";
  for (const [i, at] of times.entries()) {
    const x = (i % columns) * (w + gap), y = Math.floor(i / columns) * (h + gap);
    c.drawImage(await film.at(at, Math.max(w, h)), x, y, w, h);
    const wide = c.measureText(show(at)).width + size;
    c.fillStyle = "#000c";
    c.fillRect(x, y, wide, size * 1.6);
    c.fillStyle = "#fff";
    c.fillText(show(at), x + size / 2, y + size * 0.85);
  }
  return canvas;
}
/** The middles of equal parts. */
const spread = (from: number, to: number, count: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 0.5)) / count);

async function ofVideo(item: MediaItem): Promise<OffscreenCanvas> {
  const film = await openMoments(item);
  try {
    return await moments(film, spread(0, film.seconds, Math.max(1, Math.min(MOMENTS, Math.ceil(film.seconds * 2)))));
  } finally {
    film.close();
  }
}

export const viewOf = async (item: MediaItem): Promise<Blob> => toJpg(await (item.mime.startsWith("video/") ? ofVideo(item) : ofPicture(item)));

/** What is longer than twice its width is cut into pieces. In one small copy, nobody could read a long screenshot. */
export async function copiesOfPicture(file: Blob, most: number): Promise<Blob[]> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("This browser cannot open this picture. Save it as JPG or PNG first."); });
  try {
    const { width, height } = image;
    if (height <= width * 2) {
      const small = Math.min(1, VIEW_SIDE / Math.max(width, height));
      const [canvas, c] = sheet(width * small, height * small);
      c.drawImage(image, 0, 0, canvas.width, canvas.height);
      return [await toJpg(canvas)];
    }
    const OVERLAP = 80, wide = Math.min(width, 1080), long = VIEW_SIDE - OVERLAP;
    const count = Math.min(most, Math.ceil(((height * wide) / width - OVERLAP) / long));
    // Smaller if it would be too many pieces.
    const small = Math.min(wide / width, (count * long + OVERLAP) / height), piece = VIEW_SIDE / small, step = long / small;
    const out: Blob[] = [];
    for (let i = 0; i < count; i++) {
      const top = Math.max(0, Math.min(i * step, height - piece)), part = Math.min(piece, height - top);
      const [canvas, c] = sheet(width * small, part * small);
      c.drawImage(image, 0, top, width, part, 0, 0, canvas.width, canvas.height);
      out.push(await toJpg(canvas));
    }
    return out;
  } finally {
    image.close();
  }
}

const BEGINNING = 3, SHEETS = 4;
/** First the beginning on its own, because it decides whether people stay. Then the rest, about every two or three seconds. */
export async function copiesOfVideo(file: Blob): Promise<{ views: Blob[]; seconds: number }> {
  const film = await momentsOf(file);
  try {
    const { seconds } = film;
    if (!Number.isFinite(seconds) || !film.width) throw new Error("This browser cannot open the video.");
    if (seconds > LONGEST_FIND) throw new Error("This video is longer than ten minutes. Cut out the part that matters.");
    const exact = (s: number) => `${s.toFixed(1)} s`;
    const views = [await toJpg(await moments(film, spread(0, Math.min(BEGINNING, seconds), Math.max(1, Math.min(MOMENTS, Math.ceil(seconds * 2)))), exact))];
    const rest = seconds - BEGINNING, times = rest > 0.3 ? spread(BEGINNING, seconds, Math.max(1, Math.min(SHEETS * MOMENTS, Math.ceil(rest / 2.5)))) : [];
    for (let i = 0; i < times.length; i += MOMENTS) views.push(await toJpg(await moments(film, times.slice(i, i + MOMENTS))));
    return { views, seconds };
  } finally {
    film.close();
  }
}

async function toJpg(canvas: OffscreenCanvas): Promise<Blob> {
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (blob.size <= MOST_VIEW) return blob;
  }
  throw new Error("The small copy is too large.");
}

/** Makes a new file from a whole film: one that networks take, or the same film in another shape. No words are added. Everything happens in the browser. */
import { type Aim, aimFor, FilmProblem } from "../../shared/film.ts";
import type { Shape } from "../../shared/pictures.ts";
import type { MediaItem } from "../../shared/types.ts";
import type { Fit } from "../../shared/videos.ts";
import { type Clip, openClip, Reel, soundFrom } from "./clips.ts";
import { drawInto, prepare } from "./draw.ts";
import { pack, RATE, whyNot } from "./make.ts";

type Draw = Parameters<typeof pack>[2];
export const makeReady = (item: MediaItem, progress: (part: number) => void, stop: AbortSignal): Promise<Blob> =>
  remake(item, (clip) => aimFor(clip.film), (clip, aim) => () => {
    const reel = new Reel(clip, 0, new OffscreenCanvas(aim.width, aim.height));
    return { close: () => reel.close(), draw: async (c, at) => { if (await reel.show(Math.min(at, clip.film.seconds - 0.01))) c.drawImage(reel.canvas, 0, 0); } };
  }, progress, stop);

export const SIZES: Record<Shape, [number, number]> = { story: [1080, 1920], wide: [1920, 1080], square: [1080, 1080], portrait: [1080, 1350], tall: [1080, 1620] };
/** The whole film in another shape, for example upright. */
export const makeShape = (item: MediaItem, to: Shape, how: { fit: Fit; focus: number }, progress: (part: number) => void, stop: AbortSignal): Promise<Blob> =>
  remake(item, (clip) => ({ ...aimFor(clip.film), width: SIZES[to][0], height: SIZES[to][1] }), (clip) => () => {
    const reel = new Reel(clip, 0);
    return { close: () => reel.close(), draw: async (c, at) => { if (await reel.show(Math.min(at, clip.film.seconds - 0.01))) drawInto(c, prepare(reel.canvas), how.fit, how.focus); } };
  }, progress, stop);

async function remake(item: MediaItem, aimOf: (clip: Clip) => Aim, open: (clip: Clip, aim: Aim) => Draw, progress: (part: number) => void, stop: AbortSignal): Promise<Blob> {
  const clip = await openClip(item);
  try {
    const { film } = clip;
    const aim = aimOf(clip);
    const problem = await whyNot(aim);
    if (problem) throw new FilmProblem(problem);
    stop.throwIfAborted();
    const room = new OfflineAudioContext(2, Math.ceil(film.seconds * RATE), RATE);
    const heard = await soundFrom(clip, 0, film.seconds, RATE);
    if (heard) {
      const from = room.createBufferSource();
      from.buffer = heard.buffer;
      from.connect(room.destination);
      // The sound of some films starts a little later than their pictures.
      from.start(Math.max(0, -heard.skip), Math.max(0, heard.skip));
    }
    return await pack(aim, await room.startRendering(), open(clip, aim), progress, stop);
  } finally {
    URL.revokeObjectURL(clip.url);
  }
}

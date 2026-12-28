/** Single moments of a video, as pictures. The browser's own player opens it, so this works in every browser. */
import type { MediaItem } from "../../shared/types.ts";
import { mediaUrl } from "../posts.tsx";

export interface Moments { seconds: number; width: number; height: number; at: (time: number, longest?: number) => Promise<OffscreenCanvas>; close: () => void }

export async function openMoments(item: MediaItem): Promise<Moments> {
  const response = await fetch(mediaUrl(item));
  if (!response.ok) throw new Error(`The video ${item.name} could not be opened.`);
  return momentsOf(await response.blob());
}
/** Of a video on this computer. It is not sent anywhere. */
export async function momentsOf(file: Blob): Promise<Moments> {
  // A browser that can play an MOV file still refuses its name.
  const url = URL.createObjectURL(new Blob([file], { type: /webm|ogg/.test(file.type) ? file.type : "video/mp4" }));
  const film = document.createElement("video");
  Object.assign(film, { muted: true, playsInline: true, preload: "auto" });
  const next = (event: string) => new Promise<void>((done, failed) => {
    film.addEventListener(event, () => done(), { once: true });
    film.addEventListener("error", () => failed(new Error("This browser cannot open the video.")), { once: true });
  });
  const ready = next("loadeddata");
  film.src = url;
  await ready.catch((e: unknown) => { URL.revokeObjectURL(url); throw e; });
  const { duration: seconds, videoWidth: width, videoHeight: height } = film;
  let turn: Promise<unknown> = Promise.resolve();
  const at = (time: number, longest = 1920) => {
    const work = turn.then(async () => {
      const there = Math.min(Math.max(0.001, time), Math.max(0.001, seconds - 0.05));
      if (Math.abs(film.currentTime - there) > 0.001) {
        const arrived = next("seeked");
        film.currentTime = there;
        await arrived;
      }
      const small = Math.min(1, longest / Math.max(width, height));
      const canvas = new OffscreenCanvas(Math.max(2, Math.round(width * small)), Math.max(2, Math.round(height * small)));
      const c = canvas.getContext("2d")!;
      c.imageSmoothingQuality = "high";
      c.drawImage(film, 0, 0, canvas.width, canvas.height);
      return canvas;
    });
    turn = work.catch(() => undefined);
    return work;
  };
  return { seconds, width, height, at, close: () => { film.removeAttribute("src"); film.load(); URL.revokeObjectURL(url); } };
}

/** Makes an upright, square or wide version of a video. The original stays as it is. */
import { useEffect, useRef, useState } from "react";
import { hasShape, type Shape, shape, shapeOf } from "../shared/pictures.ts";
import type { MediaItem } from "../shared/types.ts";
import { api, errorText } from "./api.ts";
import { MomentRow, useMoments } from "./moments.tsx";
import { MediaThumb } from "./posts.tsx";
import { Button, Dialog, Notice, Segments, useToast } from "./ui.tsx";
import { useStop } from "./uploads.tsx";
import { drawInto, prepare } from "./video/draw.ts";
import { makeShape } from "./video/ready.ts";

export const FILM_SHAPES: { id: Shape; name: string }[] = [{ id: "story", name: "Upright, 9:16" }, { id: "wide", name: "Wide, 16:9" }, { id: "square", name: "Square, 1:1" }, { id: "portrait", name: "Portrait, 4:5" }];
export const shapeName = (id: Shape) => FILM_SHAPES.find((s) => s.id === id)?.name ?? `${shape(id).name}, ${shape(id).ratio}`;

export function FilmShapeDialog({ item, to: first, onDone, onClose }: { item: MediaItem; to: Shape; onDone: (next: MediaItem, made: Shape) => void; onClose: () => void }) {
  const { film, error: closed } = useMoments(item);
  const [to, setTo] = useState(first);
  const { width, height } = shape(to);
  const kept = item.width && item.height ? Math.min(item.width / item.height / (width / height), width / height / (item.width / item.height)) : 1;
  const [way, setWay] = useState<"whole" | "fill" | null>(null);
  const fit = way ?? (kept > 0.7 ? "fill" : "whole");
  const [focus, setFocus] = useState(0.5);
  const [at, setAt] = useState<number | null>(null);
  const [part, setPart] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLCanvasElement>(null);
  const stopping = useStop();
  const stop = useRef<AbortController | null>(null);
  const toast = useToast();
  const now = at ?? (film ? film.seconds / 2 : 0);
  useEffect(() => {
    if (!film) return;
    let gone = false;
    film.at(now, 960).then((c) => { if (!gone && box.current) drawInto(box.current.getContext("2d")!, prepare(c), fit, focus); }, () => undefined);
    return () => void (gone = true);
  }, [film, now, fit, focus, to]);
  const working = part !== null;
  const make = async () => {
    setPart(0);
    setError(null);
    const mine = (stop.current = new AbortController());
    const signal = AbortSignal.any([mine.signal, stopping()]);
    try {
      const file = await makeShape(item, to, { fit, focus }, setPart, signal);
      signal.throwIfAborted();
      const next = await api.send<MediaItem>(`/media/${item.id}/shape/${to}`, file, () => undefined);
      toast(`The ${shapeName(to).split(",")[0]!.toLowerCase()} version is ready.`);
      onDone(next, to);
    } catch (e) {
      if (!signal.aborted) setError(errorText(e));
      setPart(null);
    }
  };
  const side = item.width && item.height && item.width / item.height > width / height;
  return (
    <Dialog title="Another shape of your video" onClose={() => { stop.current?.abort(); onClose(); }} wide>
      <div className="cover-maker">
        <div className="covers"><figure><canvas ref={box} width={Math.round(width * 0.6)} height={Math.round(height * 0.6)} className={film ? "" : "empty"} role="img" aria-label="How the video will look" /></figure></div>
        <div className="stack">
          <Segments label="Shape" value={to} onChange={setTo} options={FILM_SHAPES.map((s) => [s.id, s.name.split(",")[0]!] as const)} />
          {hasShape(item, to) ? <Notice>Your video has this shape already.</Notice> : (
            <>
              <Segments label="How it fits" value={fit} onChange={setWay} options={[["whole", "Show everything"], ["fill", "Fill the screen"]]} />
              <p className="help">{fit === "whole" ? "Nothing is cut off. A soft copy of the video fills the space beside it." : "The video fills the whole screen, and a part of it is cut off."}</p>
              {fit === "fill" && kept < 0.99 && <label className="field"><span>Which part stays</span><input type="range" min={0} max={1} step={0.01} value={focus} onChange={(e) => setFocus(Number(e.target.value))} aria-label={side ? "From left to right" : "From top to bottom"} /></label>}
            </>
          )}
          {film && <><p className="help">Look at other moments, to see that nothing important is missing:</p><MomentRow film={film} at={now} onChange={setAt} /></>}
          {closed && <Notice kind="bad">{closed}</Notice>}
          {error && <Notice kind="bad" title="It did not work">{error}</Notice>}
          {working && <p role="status"><progress value={part ?? 0} max={1} aria-label="Progress" /> {Math.round((part ?? 0) * 100)} %. Your computer makes it. Keep this page open.</p>}
        </div>
      </div>
      <div className="actions sticky">
        <Button onClick={() => (working ? stop.current?.abort() : onClose())}>Cancel</Button>
        <Button kind="primary" busy={working} disabled={!film || hasShape(item, to)} onClick={() => void make()}>{working ? "Making" : "Make this version"}</Button>
      </div>
    </Dialog>
  );
}

/** Beside a video in a post: the shapes that exist, and who gets which. */
export function FilmShapes({ item, uses, onOpen }: { item: MediaItem; uses: { name: string; item: number }[]; onOpen: (to: Shape) => void }) {
  if (item.mime !== "video/mp4" || !item.width) return null;
  const all = [item, ...item.versions];
  const next = FILM_SHAPES.find((s) => !all.some((m) => hasShape(m, s.id)));
  return (
    <div className="shapes-in-post">
      {all.length > 1 && <ul>{all.map((m) => { const names = uses.filter((u) => u.item === m.id).map((u) => u.name); return <li key={m.id}><MediaThumb item={m} /><span>{shapeName(shapeOf(m))}{names.length ? ` for ${names.join(", ")}` : ", not used now"}</span></li>; })}</ul>}
      {next && <p className="help">{all.length === 1 && `This video is ${shapeName(shapeOf(item)).toLowerCase()}. `}<button type="button" className="link" onClick={() => onOpen(next.id)}>Make another shape</button></p>}
    </div>
  );
}

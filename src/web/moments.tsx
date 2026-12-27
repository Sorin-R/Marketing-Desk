/** Choosing a moment of a video: a row of small pictures, and a slider for the exact place. */
import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "../shared/types.ts";
import { errorText } from "./api.ts";
import { type Moments, openMoments } from "./video/moments.ts";

/** The video, opened once for as long as the window is there. */
export function useMoments(item: MediaItem | null): { film: Moments | null; error: string | null } {
  const [film, setFilm] = useState<Moments | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = item?.id;
  useEffect(() => {
    if (!item) return;
    let gone = false;
    let mine: Moments | null = null;
    openMoments(item).then((m) => { if (gone) return m.close(); mine = m; setFilm(m); }, (e: unknown) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; mine?.close(); setFilm(null); setError(null); };
  }, [id]);
  return { film, error };
}

const COUNT = 8;
export const showTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function MomentRow({ film, at, onChange }: { film: Moments; at: number; onChange: (at: number) => void }) {
  const places = Array.from({ length: COUNT }, (_, i) => ((i + 0.5) * film.seconds) / COUNT);
  const boxes = useRef<(HTMLCanvasElement | null)[]>([]);
  useEffect(() => {
    let gone = false;
    void (async () => {
      for (const [i, t] of places.entries()) {
        const small = await film.at(t, 240).catch(() => null);
        const box = boxes.current[i];
        if (gone || !small || !box) return;
        box.width = small.width;
        box.height = small.height;
        box.getContext("2d")!.drawImage(small, 0, 0);
      }
    })();
    return () => void (gone = true);
  }, [film]);
  const near = places.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a));
  return (
    <div className="moments">
      <div className="moment-row">
        {places.map((t, i) => <button key={t} type="button" className="plain" aria-label={`The moment at ${showTime(t)}`} aria-pressed={t === near} onClick={() => onChange(t)}><canvas ref={(c) => void (boxes.current[i] = c)} width={90} height={Math.round((90 * film.height) / film.width)} /></button>)}
      </div>
      <label className="moment-at"><span className="sr">Exact moment</span>
        <input type="range" min={0} max={film.seconds} step={0.1} value={at} onChange={(e) => onChange(Number(e.target.value))} /><span className="muted">{showTime(at)}</span>
      </label>
    </div>
  );
}

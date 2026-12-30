/** Makes a cover for a video, or for an article: a moment of the video, a picture of the owner or one by the AI, with a few large words on it. */
import { useEffect, useMemo, useRef, useState } from "react";
import { coverFor, type Shape, SHAPE_IDS, shape as shapeInfo, shapeOf } from "../shared/pictures.ts";
import type { Brain, MediaItem } from "../shared/types.ts";
import { EMPTY_PLAN, FITS, type Fit, type Place as Spot, PLACES, WORD_LOOKS, type WordLook } from "../shared/videos.ts";
import { api, errorText } from "./api.ts";
import { MomentRow, useMoments } from "./moments.tsx";
import { PictureDialog } from "./pictures.tsx";
import { PicturePicker } from "./uploads.tsx";
import { Button, Dialog, Field, Notice, Segments, useAction, useLoad } from "./ui.tsx";
import { drawCover, loadPicture, prepare, type Ready } from "./video/draw.ts";

/** A channel that can have this cover, and the shape in which people see it there. */
export interface CoverPlace { key: string; name: string; shape: Shape; /** TikTok takes only a moment of the video, without words. */ moment: boolean }

const SIZES: Record<Shape, [number, number]> = { wide: [1280, 720], story: [1080, 1920], square: [1080, 1080], portrait: [1080, 1350], tall: [1000, 1500] };
/** A colour, with those of the business beside it. */
export function ColourField({ value, colours, onChange }: { value: string; colours: string[]; onChange: (colour: string) => void }) {
  return <Field label="Colour">{(p) => <div className="row colours"><input {...p} type="color" value={value} onChange={(e) => onChange(e.target.value)} />{colours.map((c) => <button key={c} type="button" className="plain" style={{ background: c }} aria-label={`Brand colour ${c}`} aria-pressed={c === value} onClick={() => onChange(c)} />)}</div>}</Field>;
}

type From = "moment" | "own" | "ai";

function Preview({ of, ready, how, names }: { of: Shape; ready: Ready | null; how: Parameters<typeof drawCover>[2]; names: string }) {
  const box = useRef<HTMLCanvasElement>(null);
  const [width, height] = SIZES[of];
  useEffect(() => { if (ready) drawCover(box.current!.getContext("2d")!, ready, how); });
  return <figure><canvas ref={box} width={width} height={height} className={ready ? "" : "empty"} role="img" aria-label={`The cover for ${names}`} /><figcaption>{names} <span className="muted">{shapeInfo(of).ratio}</span></figcaption></figure>;
}

export function CoverDialog({ film, title, post, places, first, onDone, onClose }: {
  /** null: the post has no video, so the cover is a picture. */
  film: MediaItem | null; title: string; post: { title: string; text: string }; places: CoverPlace[]; /** The channel from which the owner came. */ first: string;
  onDone: (chosen: { keys: string[]; cover: MediaItem | null; at: number | null }) => void; onClose: () => void;
}) {
  const opened = useMoments(film);
  const { data: brain } = useLoad(() => api.get<Brain>("/brain"), []);
  const [from, setFrom] = useState<From>(film ? "moment" : "own");
  const [at, setAt] = useState<number | null>(null);
  const [picture, setPicture] = useState<MediaItem | null>(null);
  const [text, setText] = useState("");
  const [look, setLook] = useState<WordLook>("panel");
  const [spot, setSpot] = useState<Spot>("bottom");
  const [colour, setColour] = useState<string | null>(null);
  const [fit, setFit] = useState<Fit>("auto");
  const [keys, setKeys] = useState(() => places.map((p) => p.key));
  const [asking, setAsking] = useState<"own" | "ai" | null>(null);
  const [ready, setReady] = useState<Map<Shape, Ready>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useAction();

  const colours = (brain?.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase());
  const painted = colour ?? colours[0] ?? EMPTY_PLAN.colour;
  const on = places.filter((p) => keys.includes(p.key));
  const drawn = on.filter((p) => !p.moment);
  const only = places.every((p) => p.moment);
  const shapes = useMemo(() => SHAPE_IDS.filter((s) => drawn.some((p) => p.shape === s)), [drawn.map((p) => p.shape).join()]);
  const seen: Shape[] = shapes.length ? shapes : on.length && film ? [shapeOf(film)] : [];
  const moment = from === "moment";
  const place = moment ? (at ?? (opened.film ? Math.min(1, opened.film.seconds / 2) : null)) : null;

  useEffect(() => {
    let gone = false;
    const show = (next: Map<Shape, Ready>) => { if (!gone) { setReady(next); setError(null); } };
    const fail = (e: unknown) => { if (!gone) setError(errorText(e)); };
    if (moment) {
      if (!opened.film || place === null) return;
      opened.film.at(place).then((c) => { const r = prepare(c); show(new Map(SHAPE_IDS.map((s) => [s, r]))); }, fail);
    } else if (picture) {
      const by = new Map<number, Promise<Ready>>();
      const load = (m: MediaItem) => { if (!by.has(m.id)) by.set(m.id, loadPicture(m)); return by.get(m.id)!; };
      Promise.all(SHAPE_IDS.map(async (s) => [s, await load(coverFor(picture, shapeInfo(s)) as MediaItem)] as const)).then((list) => show(new Map(list)), fail);
    } else setReady(new Map());
    return () => void (gone = true);
  }, [moment, opened.film, place, picture]);

  const how = { text: only ? "" : text, look, place: spot, colour: painted, fit, focus: 0.5 };
  const can = on.length > 0 && ready.size > 0 && (moment || drawn.length > 0);
  const save = () => void run(async () => {
    let cover: MediaItem | null = null;
    if (drawn.length) {
      const form = new FormData();
      for (const s of shapes) {
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = SIZES[s];
        drawCover(canvas.getContext("2d")!, ready.get(s)!, how);
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
        if (!blob) throw new Error("The cover could not be saved.");
        form.append("file", blob, "cover.jpg");
      }
      if (moment ? film?.ai : picture?.ai) form.append("ai", "true");
      cover = await api.post<MediaItem>("/covers", form);
    }
    onDone({ keys: moment ? keys : drawn.map((p) => p.key), cover, at: moment ? place : null });
  });
  const taken = (list: MediaItem[]) => { setPicture(list[0] ?? null); setAsking(null); };
  const lost = !moment ? on.filter((p) => p.moment) : [];

  return (
    <Dialog title={title} onClose={onClose} wide>
      <div className="cover-maker">
        <div className="covers" data-count={seen.length}>
          {seen.map((s) => <Preview key={s} of={s} ready={ready.get(s) ?? null} how={how} names={(shapes.length ? drawn.filter((p) => p.shape === s) : on).map((p) => p.name).join(", ")} />)}
          {!ready.size && !error && !opened.error && <p className="muted">{moment ? <><span className="spinner" aria-hidden /> Opening the video…</> : "Choose a picture first."}</p>}
        </div>
        <div className="stack">
          {!only && film && <Segments label="Where the cover comes from" value={from} onChange={(f) => { setFrom(f); if (f !== "moment" && !picture) setAsking(f); }} options={[["moment", "From the video"], ["own", "My picture"], ["ai", "Made by AI"]]} />}
          {moment && opened.error && <Notice kind="warn">{opened.error} Choose a picture instead.</Notice>}
          {moment && opened.film && place !== null && <MomentRow film={opened.film} at={place} onChange={setAt} />}
          {!moment && <div className="actions start"><Button onClick={() => setAsking("own")}>{picture ? "Choose another picture" : "Choose a picture"}</Button><Button onClick={() => setAsking("ai")}>Make one with AI</Button></div>}
          {error && <Notice kind="bad">{error}</Notice>}
          {drawn.length > 0 && (
            <>
              <Field label="Words on the cover (optional)" help="Three to six words are best, because people see the cover very small.">{(p) => <input {...p} value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder={post.title.slice(0, 60) || "Soup in 20 minutes"} />}</Field>
              {!text && post.title.trim() !== "" && <Button kind="quiet" className="after-field" onClick={() => setText(post.title.trim().slice(0, 120))}>Use the title</Button>}
              {text.trim() !== "" && (
                <div className="form-grid">
                  <Field label="Words stand">{(p) => <select {...p} value={look} onChange={(e) => setLook(e.target.value as WordLook)}>{Object.entries(WORD_LOOKS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
                  <Field label="Place">{(p) => <select {...p} value={spot} onChange={(e) => setSpot(e.target.value as Spot)}>{Object.entries(PLACES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
                  {look !== "clear" && <ColourField value={painted} colours={colours} onChange={setColour} />}
                </div>
              )}
              <Field label="Picture">{(p) => <select {...p} value={fit} onChange={(e) => setFit(e.target.value as Fit)}>{Object.entries(FITS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
            </>
          )}
          {places.length > 1 && (
            <fieldset className="choices"><legend>Use it for</legend>
              {places.map((p) => <label key={p.key} className="choice"><input type="checkbox" checked={keys.includes(p.key)} onChange={() => setKeys(keys.includes(p.key) ? keys.filter((k) => k !== p.key) : [...keys, p.key])} /> <span>{p.name}{p.key === first && places.length > 2 && <span className="muted"> (you came from here)</span>}{p.moment && <span className="muted"> the same moment, without words</span>}</span></label>)}
            </fieldset>
          )}
          {lost.length > 0 && <p className="help">{lost.map((p) => p.name).join(", ")} takes no picture of your own from an app, only a moment of the video.</p>}
        </div>
      </div>
      <div className="actions sticky"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!can} onClick={save}>{only ? "Use this moment" : "Use this cover"}</Button></div>
      {asking === "own" && <PicturePicker use="logo" onClose={() => setAsking(null)} onUse={(list) => { setFrom("own"); taken(list); }} />}
      {asking === "ai" && <PictureDialog networks={[]} wanted={shapes.length ? shapes : ["wide"]} post={post} change={null} onClose={() => setAsking(null)} onUse={(p) => { setFrom("ai"); taken([p]); }} />}
    </Dialog>
  );
}

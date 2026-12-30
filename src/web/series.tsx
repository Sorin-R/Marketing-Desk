/** Makes a picture series: one text on several slides that the app draws, free of charge. */
import { type Dispatch, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import { type Shape, shape as shapeInfo, SHAPE_IDS, suggestShapes } from "../shared/pictures.ts";
import { FEWEST_SLIDES, MOST_SLIDES, type Series, type Slide, SLIDE_LOOKS, type SlideLook, slidesFrom, TEXT_MOST, TITLE_MOST, USUAL_SLIDES } from "../shared/slides.ts";
import type { Brain, MediaItem } from "../shared/types.ts";
import { EMPTY_PLAN } from "../shared/videos.ts";
import { api, errorText } from "./api.ts";
import { ColourField } from "./cover.tsx";
import { cents } from "./pictures.tsx";
import { Button, Dialog, Field, Loading, Notice, useAction, useLoad } from "./ui.tsx";
import { PicturePicker } from "./uploads.tsx";
import { loadPicture, type Ready } from "./video/draw.ts";
import { drawSlide, SLIDE_SIZES } from "./video/slides.ts";

/** What the window holds when it is closed, so that nothing typed is lost. */
export interface SeriesWork { series: Series; pictures: MediaItem[] }
/** A channel that takes fewer pictures than most. */
export interface Fewer { name: string; most: number }

let counter = 0;
const named = (s: Omit<Slide, "id">): Slide => ({ ...s, id: `s${Date.now().toString(36)}${counter++}` });

function SlideView({ series, index, shape, ready, wide, label }: { series: Series; index: number; shape: Shape; ready: Map<number, Ready>; wide: number; label?: string }) {
  const box = useRef<HTMLCanvasElement>(null);
  const [w, h] = SLIDE_SIZES[shape];
  useEffect(() => { drawSlide(box.current!.getContext("2d")!, series, index, shape, ready); });
  return <canvas ref={box} width={wide} height={Math.round((wide * h) / w)} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export function SeriesDialog({ post, networks, fewer, canWrite, open, kept, onDone, onClose }: {
  post: { title: string; text: string }; networks: string[]; fewer: Fewer[]; /** There is an AI. */ canWrite: boolean;
  /** A slide of the series that is changed. */ open: number | null; /** What was left here before. */ kept: SeriesWork | null;
  onDone: (slides: MediaItem[]) => void; onClose: (work: SeriesWork | null) => void;
}) {
  const { data: brain, error: brainError } = useLoad(() => api.get<Brain>("/brain"), []);
  const { data: old, error: oldError } = useLoad(() => (open !== null && !kept ? api.get<SeriesWork>(`/series/${open}`) : Promise.resolve(kept)), []);
  const [work, setWork] = useState<SeriesWork | null>(null);
  useEffect(() => {
    if (!brain || work || (open !== null && !kept && !old)) return;
    const colour = brain.colors.find((c) => /^#[0-9a-f]{6}$/i.test(c))?.toLowerCase() ?? EMPTY_PLAN.colour;
    const slides = slidesFrom(post.title, post.text).map(named);
    while (slides.length < FEWEST_SLIDES) slides.push(named({ title: "", text: "", picture: null }));
    setWork(old ?? { series: { slides, look: "colour", colour, name: brain.name.slice(0, 80), logo: null, shape: null }, pictures: [] });
  }, [brain, old]);
  if (!work || !brain) return <Dialog title="Picture series" onClose={() => onClose(kept)} wide><Loading error={brainError ?? oldError} /></Dialog>;
  return <Maker {...{ post, networks, fewer, canWrite, work, setWork, brain, onDone }} change={open !== null} onClose={() => onClose(work)} />;
}

function Maker({ post, networks, fewer, canWrite, work, setWork, brain, change, onDone, onClose }: {
  post: { title: string; text: string }; networks: string[]; fewer: Fewer[]; canWrite: boolean; work: SeriesWork; setWork: Dispatch<SetStateAction<SeriesWork | null>>; brain: Brain; change: boolean;
  onDone: (slides: MediaItem[]) => void; onClose: () => void;
}) {
  const { series, pictures } = work, { slides } = series;
  const [at, setAt] = useState(0);
  const [wish, setWish] = useState("");
  const [count, setCount] = useState(() => { const least = Math.min(...fewer.map((f) => f.most), MOST_SLIDES); return least >= 4 ? Math.min(USUAL_SLIDES, least) : USUAL_SLIDES; });
  const [ready, setReady] = useState<Map<number, Ready>>(new Map());
  const [asking, setAsking] = useState<"slide" | "logo" | null>(null);
  const [cost, setCost] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [writing, runWrite] = useAction();
  const [saving, run] = useAction();
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const put = (part: Partial<Series> | ((s: Series) => Partial<Series>)) => setWork((w) => w && { ...w, series: { ...w.series, ...(typeof part === "function" ? part(w.series) : part) } });
  const slide = slides[Math.min(at, slides.length - 1)]!, index = slides.indexOf(slide);
  const edit = (part: Partial<Slide>) => put((s) => ({ slides: s.slides.map((x) => (x.id === slide.id ? { ...x, ...part } : x)) }));
  const move = (by: number) => { put((s) => { const list = s.slides.filter((x) => x.id !== slide.id); list.splice(index + by, 0, slide); return { slides: list }; }); setAt(index + by); };

  // The pictures on the slides are loaded once each.
  const wanted = [...new Set([...slides.map((s) => s.picture), series.logo].filter((id) => id !== null))];
  useEffect(() => {
    let gone = false;
    for (const id of wanted) {
      const item = pictures.find((m) => m.id === id);
      if (item && !ready.has(id)) loadPicture(item).then((r) => { if (!gone) setReady((all) => new Map(all).set(id, r)); }, (e) => { if (!gone) setError(errorText(e)); });
    }
    return () => void (gone = true);
  }, [wanted.join()]);

  const suits = useMemo(() => suggestShapes(networks), [networks.join()]);
  const shapes = series.shape ? [series.shape] : suits;
  const main = shapes[0]!;
  const nameOf = (s: Shape) => `${shapeInfo(s).name} (${shapeInfo(s).ratio})`;

  const write = () => void runWrite(async () => {
    stop.current = new AbortController();
    try {
      const r = await api.post<{ slides: { title: string; text: string }[]; cost: number | null }>("/series/write", { title: post.title, text: post.text, wish, count }, stop.current.signal);
      // The pictures stay where they are.
      put((s) => ({ slides: r.slides.map((x, i) => named({ ...x, picture: s.slides[i]?.picture ?? null })) }));
      setCost(r.cost);
      setAt(0);
    } catch (e) {
      if (!stop.current.signal.aborted) throw e;
    }
  });
  const empty = slides.findIndex((s) => !s.title.trim() && !s.text.trim());
  const waiting = wanted.some((id) => !ready.has(id));
  const save = () => void run(async () => {
    const form = new FormData();
    form.append("series", JSON.stringify(series));
    for (let i = 0; i < slides.length; i++) for (const s of shapes) {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = SLIDE_SIZES[s];
      drawSlide(canvas.getContext("2d")!, series, i, s, ready);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
      if (!blob) throw new Error("The slides could not be saved.");
      form.append("file", blob, `slide-${i + 1}.jpg`);
    }
    onDone(await api.post<MediaItem[]>("/series", form));
  });
  const tight = fewer.filter((f) => f.most < slides.length);
  const nothing = !post.title.trim() && !post.text.trim();
  const colours = brain.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase());

  return (
    <Dialog title={change ? "Change the picture series" : "Picture series"} onClose={onClose} wide>
      <div className="cover-maker series-maker">
        <div className="stack">
          <div className="covers"><figure><SlideView series={series} index={index} shape={main} ready={ready} wide={SLIDE_SIZES[main][0]} label={`Slide ${index + 1}: ${slide.title || slide.text || "empty"}`} /></figure></div>
          <div className="slide-row" role="group" aria-label="Slides">
            {slides.map((s, i) => <button key={s.id} type="button" className="plain" aria-pressed={i === index} aria-label={`Slide ${i + 1}: ${s.title || s.text || "empty"}`} onClick={() => setAt(i)}><SlideView series={series} index={i} shape={main} ready={ready} wide={320} /></button>)}
            {slides.length < MOST_SLIDES && <button type="button" className="plain add" aria-label="Add a slide" onClick={() => { put((s) => ({ slides: [...s.slides.slice(0, index + 1), named({ title: "", text: "", picture: null }), ...s.slides.slice(index + 1)] })); setAt(index + 1); }}>+</button>}
          </div>
        </div>
        <div className="stack">
          {canWrite && (
            <form onSubmit={(e) => { e.preventDefault(); write(); }}>
              <Field label={nothing ? "What are the slides about?" : "Let your AI write the slides"} help={nothing ? undefined : "It uses the text of the post. Say here what matters to you, or leave it empty."}>{(p) => <textarea {...p} rows={2} value={wish} maxLength={3000} onChange={(e) => setWish(e.target.value)} placeholder="Five steps, simple words, end with our opening hours" />}</Field>
              <div className="row">
                <select aria-label="How many slides" value={count} onChange={(e) => setCount(Number(e.target.value))}>{Array.from({ length: MOST_SLIDES - 3 }, (_, i) => i + 4).map((n) => <option key={n} value={n}>{n} slides</option>)}</select>
                <Button type="submit" busy={writing} disabled={nothing && wish.trim().length < 3}>{writing ? "Writing" : "Write the slides"}</Button>
                {writing && <Button kind="quiet" onClick={() => stop.current?.abort()}>Cancel</Button>}
              </div>
              <p className="help">{cost === null ? "This replaces the words on the slides, and costs a little at your AI provider. Drawing them is free." : `That cost about ${cents(cost)}. Please read every slide.`}</p>
            </form>
          )}
          {!nothing && <Button kind="quiet" className="start" onClick={() => { put({ slides: slidesFrom(post.title, post.text, count).map(named) }); setAt(0); }}>Fill them with the text of the post, free</Button>}
          <fieldset className="choices slide-form">
            <legend>Slide {index + 1} of {slides.length}</legend>
            <Field label="Large words">{(p) => <input {...p} value={slide.title} maxLength={TITLE_MOST} onChange={(e) => edit({ title: e.target.value })} />}</Field>
            <Field label="Text below">{(p) => <textarea {...p} rows={3} value={slide.text} maxLength={TEXT_MOST} onChange={(e) => edit({ text: e.target.value })} />}</Field>
            <div className="actions start">
              <Button onClick={() => setAsking("slide")}>{slide.picture === null ? "Add a picture" : "Other picture"}</Button>
              {slide.picture !== null && <Button kind="quiet" onClick={() => edit({ picture: null })}>No picture</Button>}
              <Button kind="quiet" disabled={index === 0} onClick={() => move(-1)}>Move left</Button>
              <Button kind="quiet" disabled={index === slides.length - 1} onClick={() => move(1)}>Move right</Button>
              <Button kind="quiet" disabled={slides.length <= FEWEST_SLIDES} onClick={() => { put((s) => ({ slides: s.slides.filter((x) => x.id !== slide.id) })); setAt(Math.max(0, index - 1)); }}>Remove</Button>
            </div>
          </fieldset>
          <div className="form-grid">
            <Field label="Look">{(p) => <select {...p} value={series.look} onChange={(e) => put({ look: e.target.value as SlideLook })}>{Object.entries(SLIDE_LOOKS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
            <ColourField value={series.colour} colours={colours} onChange={(colour) => put({ colour })} />
            <Field label="Shape">{(p) => <select {...p} value={series.shape ?? ""} onChange={(e) => put({ shape: (e.target.value || null) as Shape | null })}><option value="">Best for each channel</option>{SHAPE_IDS.map((s) => <option key={s} value={s}>{nameOf(s)}</option>)}</select>}</Field>
            <Field label="Name on every slide">{(p) => <input {...p} value={series.name} maxLength={80} onChange={(e) => put({ name: e.target.value })} />}</Field>
          </div>
          <div className="actions start"><Button onClick={() => setAsking("logo")}>{series.logo === null ? "Add your logo to the last slide" : "Change the logo"}</Button>{series.logo !== null && <Button kind="quiet" onClick={() => put({ logo: null })}>No logo</Button>}</div>
          {tight.length > 0 && <Notice kind="warn">{tight.map((f) => `${f.name} takes ${f.most === 1 ? "only one picture" : `at most ${f.most} pictures`}`).join(". ")}. Use fewer slides, or make a post of its own for {tight.length === 1 ? "it" : "them"}.</Notice>}
          {error && <Notice kind="bad">{error}</Notice>}
        </div>
      </div>
      <div className="actions sticky">
        <span className="muted" role="status">{empty >= 0 ? `Slide ${empty + 1} is still empty.` : shapes.length > 1 ? `In ${shapes.length} shapes: ${shapes.map((s) => shapeInfo(s).name.toLowerCase()).join(", ")}` : ""}</span>
        <Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={saving} disabled={writing || waiting || empty >= 0} onClick={save}>{change ? "Replace the slides" : "Put into the post"}</Button>
      </div>
      {asking && <PicturePicker use="logo" onClose={() => setAsking(null)} onUse={([m]) => {
        if (m) { setWork((w) => w && { ...w, pictures: [...w.pictures.filter((x) => x.id !== m.id), m] }); if (asking === "logo") put({ logo: m.id }); else edit({ picture: m.id }); }
        setAsking(null);
      }} />}
    </Dialog>
  );
}

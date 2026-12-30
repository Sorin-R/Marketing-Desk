import { memo, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { shape } from "../../shared/pictures.ts";
import { CLIP_LENGTHS, type ClipLength, type Ears, type FilmClip, type Line, lineAt, linesIn, LONGEST_CLIP, MOST_CLIPS, SHORTEST_CLIP, type SpokenFilm, srtOf } from "../../shared/said.ts";
import type { Brain } from "../../shared/types.ts";
import { EMPTY_PLAN, type Place, PLACES } from "../../shared/videos.ts";
import { api, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { ColourField } from "../cover.tsx";
import { FILM_SHAPES } from "../film-shape.tsx";
import { showMoney } from "../format.ts";
import { mediaUrl } from "../posts.tsx";
import { go, Link, useUnsaved } from "../router.tsx";
import { minutes, WriteDown } from "../said.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { FILMS, showLength, UploadButton, useInNewPost, useStop } from "../uploads.tsx";
import { canvasFor, type Clip } from "../video/clips.ts";
import { cutClip, type CutStyle, isOpen, keepOpen, openFile, openFilm } from "../video/cut.ts";
import { drawInto, drawLine, LINE_LOOKS, type LineLook, prepare } from "../video/draw.ts";

/** One video in which somebody speaks: its words, its subtitles, and the short clips from it. */
export function FilmPage({ id }: { id: number }) {
  const { data, error } = useLoad(() => api.get<{ film: SpokenFilm; ears: Ears | null }>(`/films/${id}`), [id]);
  const { data: brain } = useLoad(() => api.get<Brain>("/brain"), []);
  return data && brain ? <Film first={data.film} ears={data.ears} colours={brain.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase())} /> : <Loading error={error} />;
}

interface Hands { /** Shows this moment, and plays from there if wished. */ show: (at: number, play?: boolean) => void; at: () => number }
/** Plays the film, or one part of it, as the clip will look. */
function Screen({ clip, from, to, how, lines, onLine, ref }: { clip: Clip; from: number; to: number; how: CutStyle; /** Their times count from the start of the part. */ lines: Line[]; onLine: (at: number) => void; ref: Ref<Hands> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState(from);
  const [playing, setPlaying] = useState(false);
  const inner = useMemo(() => canvasFor(clip.film, 960), [clip]);
  const film = useMemo(() => { const v = document.createElement("video"); v.preload = "auto"; v.playsInline = true; return v; }, [clip]);
  const size = how.shape === "same" ? { width: inner.width, height: inner.height } : { width: shape(how.shape).width / 2, height: shape(how.shape).height / 2 };
  const now = useRef({ from, to, how, lines, onLine });
  now.current = { from, to, how, lines, onLine };
  const draw = useCallback(() => {
    const c = canvas.current?.getContext("2d"), { how: h, lines: l } = now.current;
    if (!c || film.readyState < 2) return;
    inner.getContext("2d")!.drawImage(film, 0, 0, inner.width, inner.height);
    if (h.shape === "same") { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(inner, 0, 0, c.canvas.width, c.canvas.height); } else drawInto(c, prepare(inner), h.fit, h.focus);
    drawLine(c, lineAt(l, film.currentTime - now.current.from), h);
    setAt(film.currentTime);
    now.current.onLine(film.currentTime);
  }, [film, inner]);
  useEffect(() => {
    let frame = 0;
    const step = () => {
      if (film.currentTime >= now.current.to - 0.02) film.pause();
      draw();
      if (!film.paused && !film.ended) frame = requestAnimationFrame(step);
    };
    const on = () => { setPlaying(true); cancelAnimationFrame(frame); frame = requestAnimationFrame(step); };
    const off = () => { setPlaying(false); draw(); };
    // The picture can come a moment after the film says that it is there.
    const there = () => { draw(); film.requestVideoFrameCallback(draw); };
    film.addEventListener("play", on);
    film.addEventListener("pause", off);
    film.addEventListener("seeked", there);
    film.addEventListener("loadeddata", there);
    film.src = clip.url;
    return () => {
      cancelAnimationFrame(frame);
      film.removeEventListener("play", on);
      film.removeEventListener("pause", off);
      film.removeEventListener("seeked", there);
      film.removeEventListener("loadeddata", there);
      film.pause();
      film.removeAttribute("src");
      film.load();
    };
  }, [film, draw, clip]);
  useEffect(() => { if (film.currentTime < from - 0.05 || film.currentTime > to) { film.pause(); film.currentTime = from; } }, [film, from, to]);
  useEffect(draw, [draw, how, lines, size.width, size.height]);
  const show = (t: number, play = false) => { film.currentTime = Math.min(t, clip.film.seconds - 0.05); if (play) void film.play().catch(() => undefined); };
  useImperativeHandle(ref, () => ({ show, at: () => film.currentTime }), [film]);
  const place = Math.min(to, Math.max(from, at));
  return (
    <div className="film">
      <canvas ref={canvas} {...size} style={{ aspectRatio: `${size.width} / ${size.height}` }} className={size.height > size.width ? "story" : ""} role="img" aria-label="The video" />
      <div className="row film-bar">
        <Button onClick={() => (playing ? film.pause() : show(place >= to - 0.1 ? from : place, true))}>{playing ? "Stop" : "Play"}</Button>
        <input type="range" min={from} max={to} step={0.05} value={place} aria-label="Moment in the video" aria-valuetext={showLength(place)} onChange={(e) => { film.pause(); show(+e.target.value); }} />
        <span className="muted">{showLength(place - from)} / {showLength(to - from)}</span>
      </div>
    </div>
  );
}

const Row = memo(function Row({ line, i, active, onText, onDrop, onJump }: { line: Line; i: number; active: boolean; onText: (i: number, text: string) => void; onDrop: (i: number) => void; onJump: (i: number) => void }) {
  return (
    <li className={active ? "now" : ""}>
      <button type="button" className="plain when" aria-label={`Play from ${showLength(line.from)}`} onClick={() => onJump(i)}>{showLength(line.from)}</button>
      <input value={line.text} maxLength={300} aria-label={`Line at ${showLength(line.from)}`} aria-current={active || undefined} onChange={(e) => onText(i, e.target.value)} />
      <button type="button" className="plain drop" aria-label={`Delete the line at ${showLength(line.from)}`} onClick={() => onDrop(i)}>×</button>
    </li>
  );
});

const AT_FIRST = 150;
/** A clip is waiting (null), so far made (0 to 1), or did not work. */
type Job = number | null | string;
const without = <K, V>(map: Map<K, V>, key: K) => new Map([...map].filter(([k]) => k !== key));

function Film({ first, ears, colours }: { first: SpokenFilm; ears: Ears | null; colours: string[] }) {
  const { connections } = useApp();
  const [film, setFilm] = useState(first);
  const newest = useRef(film);
  const take = (f: SpokenFilm) => { newest.current = f; setFilm(f); };
  const [clip, setClip] = useState<Clip | null>(() => isOpen(first.id) ?? null);
  const [closed, setClosed] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>(first.lines ?? []);
  const [dirty, setDirty] = useState(false);
  const [shown, setShown] = useState(AT_FIRST);
  const [active, setActive] = useState(-1);
  /** The clip that stands on the screen. null: the whole film. */
  const [on, setOn] = useState<number | null>(null);
  const [style, setStyle] = useState<CutStyle>({ shape: "story", fit: "fill", focus: 0.5, look: "edge", place: "bottom", colour: colours[0] ?? EMPTY_PLAN.colour });
  const [written, setWritten] = useState(true);
  const [length, setLength] = useState<ClipLength>("medium");
  const [count, setCount] = useState(4);
  const [about, setAbout] = useState("");
  const [jobs, setJobs] = useState(new Map<number, Job>());
  const [saving, runSave] = useAction();
  const [thinking, runThink] = useAction();
  const [changing, runChange] = useAction();
  const [opening, runOpen] = useAction();
  const screen = useRef<Hands>(null);
  const side = useRef<HTMLElement>(null);
  const stopping = useStop();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const toast = useToast();
  const making = [...jobs.values()].some((j) => typeof j !== "string");
  useUnsaved(dirty || making);

  useEffect(() => {
    if (clip || !film.media) return;
    let gone = false;
    openFilm(film.id, film.media).then((c) => { if (!gone) setClip(c); }, (e: unknown) => { if (!gone) setClosed(errorText(e)); });
    return () => void (gone = true);
  }, []);

  const change = (next: (old: Line[]) => Line[]) => { setLines(next); setDirty(true); };
  const onText = useCallback((i: number, text: string) => change((old) => old.map((l, n) => (n === i ? { ...l, text } : l))), []);
  const onDrop = useCallback((i: number) => change((old) => old.filter((_, n) => n !== i)), []);
  const held = useRef({ lines, dirty });
  held.current = { lines, dirty };
  /** On a phone the screen stands above everything else. */
  const lookUp = () => { if (side.current && side.current.getBoundingClientRect().top < 0) side.current.scrollIntoView({ block: "start", behavior: "smooth" }); };
  const onJump = useCallback((i: number) => { setOn(null); const at = held.current.lines[i]!.from; setTimeout(() => screen.current?.show(at, true), 0); lookUp(); }, []);
  const onLine = useCallback((at: number) => setActive(held.current.lines.findLastIndex((l) => l.from <= at + 0.01 && at < l.to + 0.25)), []);
  const save = async () => {
    if (!held.current.dirty) return;
    const sent = held.current.lines, f = await api.put<SpokenFilm>(`/films/${film.id}/lines`, { lines: sent, updatedAt: newest.current.updatedAt });
    take(f);
    // Somebody may have gone on typing in the meantime.
    if (held.current.lines === sent) { setLines(f.lines!); setDirty(false); held.current = { lines: f.lines!, dirty: false }; }
  };
  const heard = (f: SpokenFilm) => { take(f); if (f.lines) { setLines(f.lines); setDirty(false); } };

  const part = film.clips.find((c) => c.id === on);
  const look: CutStyle = part ? style : { ...style, shape: "same" };
  const texts = useMemo(() => (!written ? NONE : part ? linesIn(lines, part.from, part.to) : lines), [written, lines, part?.from, part?.to]);
  const put = (c: FilmClip, next: Partial<Pick<FilmClip, "from" | "to" | "title">>) => void runChange(async () => take(await api.put<SpokenFilm>(`/films/${film.id}/clips/${c.id}`, { from: c.from, to: c.to, title: c.title, ...next })));
  const watch = (c: FilmClip) => {
    setOn(c.id);
    setTimeout(() => screen.current?.show(c.from, true), 0);
    lookUp();
  };
  const suggest = () => void runThink(async () => {
    await save();
    const f = await api.post<SpokenFilm>(`/films/${film.id}/suggest`, { length, count, about });
    take(f);
    if (!f.clips.some((c) => c.id === on)) setOn(null);
    toast("The parts are below. Watch them, and make the ones you like.");
  });
  const addPart = () => void runChange(async () => {
    const at = Math.max(0, Math.min(screen.current?.at() ?? 0, film.seconds - SHORTEST_CLIP)), known = new Set(film.clips.map((c) => c.id));
    const f = await api.post<SpokenFilm>(`/films/${film.id}/clips`, { from: at, to: Math.min(film.seconds, at + 30), title: "" });
    take(f);
    setOn(f.clips.find((c) => !known.has(c.id))?.id ?? null);
  });

  const make = (id: number, how: CutStyle) => {
    if (!clip) return;
    const stop = stopping(), said = written;
    const say = (job: Job) => setJobs((old) => new Map(old).set(id, job));
    say(null);
    queue.current = queue.current.then(async () => {
      if (stop.aborted) return;
      try {
        await save();
        const c = newest.current.clips.find((x) => x.id === id);
        if (!c) return setJobs((old) => without(old, id));
        const file = await cutClip(clip, c.from, c.to, how, said ? held.current.lines : [], say, stop);
        take(await api.send<SpokenFilm>(`/films/${film.id}/clips/${id}/file?from=${c.from}&to=${c.to}`, file, () => undefined));
        setJobs((old) => without(old, id));
        toast(`${c.title ? `“${c.title}”` : "Your clip"} is ready. It is not published.`);
      } catch (e) {
        if (!stop.aborted) say(errorText(e));
      }
    });
  };
  const wholeWithWords = () => void runChange(async () => {
    const name = `${film.name.replace(/\.[a-z0-9]{2,4}$/i, "")} with subtitles`.slice(0, 100);
    const known = film.clips.find((c) => c.from < 0.05 && c.to > film.seconds - 0.05);
    const f = known ? film : await api.post<SpokenFilm>(`/films/${film.id}/clips`, { from: 0, to: film.seconds, title: name });
    take(f);
    const c = known ?? f.clips.find((x) => x.title === name)!;
    setWritten(true);
    make(c.id, { ...style, shape: "same" });
    setTimeout(() => document.getElementById("clips")?.scrollIntoView({ block: "start", behavior: "smooth" }), 80);
  });
  const download = () => void runSave(async () => {
    await save();
    const url = URL.createObjectURL(new Blob([srtOf(held.current.lines)], { type: "text/plain" })), a = document.createElement("a");
    a.href = url;
    a.download = `${film.name.replace(/\.[a-z0-9]{2,4}$/i, "")}.srt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  const again = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void runOpen(async () => {
      const c = await openFile(file);
      if (file.size !== film.size || Math.abs(c.film.seconds - film.seconds) > 0.5) { URL.revokeObjectURL(c.url); throw new Error(`This is another video. Choose “${film.name}”, ${showLength(film.seconds)} long.`); }
      keepOpen(film.id, c);
      setClip(c);
    });
  };

  return (
    <>
      <div className="page-head"><h1>{film.name}</h1><Link to="/videos">All videos</Link></div>
      <div className="editor video-editor film-editor">
        <div className="editor-main">
          <section className="card" aria-labelledby="said">
            <div className="row between"><h2 id="said">What is said</h2>{film.lines && <span className="muted">{lines.length} {lines.length === 1 ? "line" : "lines"}{film.cost > 0 && `, ${showMoney(film.cost)} so far`}</span>}</div>
            {!film.lines ? (
              <>
                <p>An AI listens to the video and writes down what is said. From that you get subtitles, and suggestions for short clips.</p>
                <WriteDown film={film} clip={clip} ears={ears} onFilm={heard} />
              </>
            ) : !film.lines.length && !lines.length ? <Notice>Nobody speaks in this video, so there are no subtitles. You can still cut parts out of it, further down.</Notice> : (
              <>
                <p>Read the lines once, and correct what is wrong. Names are often written wrong. Press a time to hear the line.</p>
                <ol className="said-lines">{lines.slice(0, shown).map((l, i) => <Row key={`${l.from}-${i}`} line={l} i={i} active={i === active} onText={onText} onDrop={onDrop} onJump={onJump} />)}</ol>
                {lines.length > shown && <div className="actions start"><Button kind="quiet" onClick={() => setShown((n) => n + 300)}>Show more lines ({lines.length - shown})</Button></div>}
                <details>
                  <summary>The words come too early or too late?</summary>
                  <div className="actions start">
                    <Button onClick={() => change((old) => old.map((l) => ({ ...l, from: Math.max(0, l.from - 0.2), to: Math.max(0.1, l.to - 0.2) })))}>All lines 0.2 seconds earlier</Button>
                    <Button onClick={() => change((old) => old.map((l) => ({ ...l, from: l.from + 0.2, to: l.to + 0.2 })))}>All lines 0.2 seconds later</Button>
                  </div>
                </details>
                <div className="actions start">
                  <Button kind={dirty ? "primary" : "normal"} busy={saving} disabled={!dirty} onClick={() => void runSave(async () => { await save(); toast("Saved."); })}>{dirty ? "Save the lines" : "Saved"}</Button>
                  <Button disabled={saving || !lines.length} onClick={download}>Save as a subtitle file</Button>
                  {film.seconds <= LONGEST_CLIP && <Button disabled={!clip || making || changing || !lines.length} onClick={wholeWithWords}>Make the video with subtitles</Button>}
                </div>
                <p className="help">In a post for YouTube or LinkedIn, press “Take them from the sound” at the setting Subtitles. For the other networks, put the words into the picture{film.seconds > LONGEST_CLIP ? `. That works for clips of up to ${LONGEST_CLIP / 60} minutes` : " with the last button"}.</p>
              </>
            )}
          </section>

          <section className="card ai" aria-labelledby="cut">
            <h2 id="cut">Short clips from it</h2>
            {connections.length > 0 ? (
              <>
                <p>The AI reads what is said and suggests parts that make sense alone. You watch them and choose.</p>
                <form onSubmit={(e) => { e.preventDefault(); suggest(); }}>
                  <Field label="What do you look for? (optional)">{(p) => <input {...p} value={about} maxLength={1000} disabled={thinking} onChange={(e) => setAbout(e.target.value)} placeholder="Tips that people can use at home" />}</Field>
                  <div className="row bottom">
                    <Field label="Length">{(p) => <select {...p} value={length} disabled={thinking} onChange={(e) => setLength(e.target.value as ClipLength)}>{Object.entries(CLIP_LENGTHS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select>}</Field>
                    <Field label="At most">{(p) => <select {...p} value={count} disabled={thinking} onChange={(e) => setCount(+e.target.value)}>{Array.from({ length: MOST_CLIPS }, (_, i) => <option key={i} value={i + 1}>{i + 1} {i ? "clips" : "clip"}</option>)}</select>}</Field>
                    <Button kind="primary" type="submit" busy={thinking} disabled={!film.lines?.length}>{thinking ? "Reading" : "Suggest parts"}</Button>
                  </div>
                </form>
                {!film.lines && <p className="help">First have written down what is said, above.</p>}
                {film.clips.some((c) => !c.own && !c.file) && <p className="help">New suggestions replace those that you have neither changed nor made.</p>}
              </>
            ) : <p>With an AI model in <Link to="/settings">Settings</Link>, the app can suggest parts. Without one, you choose them yourself.</p>}
            <div className="actions start"><Button busy={changing} disabled={!clip} onClick={addPart}>Choose a part myself</Button></div>
          </section>

          {film.clips.length > 0 && (
            <>
              <section className="card" aria-labelledby="style">
                <h2 id="style">How the clips look</h2>
                <div className="form-grid">
                  <Field label="Shape">{(p) => <select {...p} value={style.shape} onChange={(e) => setStyle({ ...style, shape: e.target.value as CutStyle["shape"] })}>{FILM_SHAPES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="same">As it was filmed</option></select>}</Field>
                  {style.shape !== "same" && <Field label="Picture">{(p) => <select {...p} value={style.fit} onChange={(e) => setStyle({ ...style, fit: e.target.value as "fill" | "whole" })}><option value="fill">Fill the screen, and cut off the sides</option><option value="whole">Show the whole picture</option></select>}</Field>}
                  {style.shape !== "same" && style.fit === "fill" && <Field label="Which part of the picture stays">{(p) => <input {...p} type="range" min={0} max={1} step={0.01} value={style.focus} onChange={(e) => setStyle({ ...style, focus: +e.target.value })} />}</Field>}
                </div>
                {lines.length > 0 && <label className="choice"><input type="checkbox" checked={written} onChange={(e) => setWritten(e.target.checked)} /> Subtitles in the picture</label>}
                {written && lines.length > 0 && (
                  <div className="form-grid">
                    <Field label="Subtitles">{(p) => <select {...p} value={style.look} onChange={(e) => setStyle({ ...style, look: e.target.value as LineLook })}>{Object.entries(LINE_LOOKS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>}</Field>
                    <Field label="Place">{(p) => <select {...p} value={style.place} onChange={(e) => setStyle({ ...style, place: e.target.value as Place })}>{Object.entries(PLACES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>}</Field>
                    {style.look === "panel" && <ColourField value={style.colour} colours={colours} onChange={(colour) => setStyle({ ...style, colour })} />}
                  </div>
                )}
                {!part && <p className="help">Press Watch at a clip to see it like this.</p>}
              </section>
              <section aria-labelledby="clips">
                <h2 id="clips" className="jump">The clips</h2>
                <ul className="film-clips">
                  {film.clips.map((c) => (
                    <ClipCard key={c.id} clip={c} said={linesIn(lines, c.from, c.to)} seconds={film.seconds} on={c.id === on} job={jobs.get(c.id)} ready={!!clip} busy={changing}
                      here={() => screen.current?.at() ?? null} onWatch={() => watch(c)} onPut={(next) => put(c, next)} onMake={() => make(c.id, c.from < 0.05 && c.to > film.seconds - 0.05 && c.to - c.from > 90 ? { ...style, shape: "same" } : style)}
                      onDrop={() => void runChange(async () => { take(await api.delete<SpokenFilm>(`/films/${film.id}/clips/${c.id}`)); if (on === c.id) setOn(null); })} />
                  ))}
                </ul>
              </section>
            </>
          )}

          <div className="actions start">
            <ConfirmButton disabled={making} question="Delete the words and the suggestions? The video itself and finished clips stay. To have the words again, you would pay again. This cannot be undone." confirm="Delete"
              onConfirm={() => void runChange(async () => { await api.delete(`/films/${film.id}`); go("/videos", { force: true }); toast("Deleted."); })}>Delete the words</ConfirmButton>
          </div>
        </div>

        <aside className="editor-side" ref={side}>
          <section className="card" aria-labelledby="see">
            <div className="row between"><h2 id="see">{part ? "This clip" : "The video"}</h2>{part && <Button kind="quiet" onClick={() => setOn(null)}>Whole video</Button>}</div>
            {clip ? <Screen ref={screen} clip={clip} from={part?.from ?? 0} to={part?.to ?? film.seconds} how={look} lines={texts} onLine={onLine} />
              : closed ? <Notice kind="bad">{closed}</Notice>
              : film.media ? <p className="muted" role="status"><span className="spinner" aria-hidden /> Opening the video…</p>
              : (
                <>
                  <p>This video stayed on your computer. Choose it once more to play and cut it.</p>
                  <div className="actions start"><UploadButton kind="primary" many={false} busy={opening} step="Opening" accept={FILMS} onFiles={again}>Choose the video</UploadButton></div>
                </>
              )}
            <p className="help">{film.media ? `${minutes(film.seconds)} long.` : `${minutes(film.seconds)} long. The video is not in the app, only its words are.`}</p>
          </section>
        </aside>
      </div>
    </>
  );
}
const NONE: Line[] = [];
const tenth = (n: number) => Math.round(n * 10) / 10;

function ClipCard({ clip: c, said, seconds, on, job, ready, busy, here, onWatch, onPut, onMake, onDrop }: {
  clip: FilmClip; said: Line[]; /** Of the whole film. */ seconds: number; on: boolean; job: Job | undefined; /** The film is open. */ ready: boolean; busy: boolean;
  here: () => number | null; onWatch: () => void; onPut: (next: Partial<Pick<FilmClip, "from" | "to" | "title">>) => void; onMake: () => void; onDrop: () => void;
}) {
  const [title, setTitle] = useState(c.title);
  useEffect(() => setTitle(c.title), [c.title]);
  const working = job === null || typeof job === "number", long = c.to - c.from;
  const move = (which: "from" | "to", at: number) => {
    const from = which === "from" ? tenth(Math.max(0, Math.min(at, c.to - SHORTEST_CLIP))) : c.from, to = which === "to" ? tenth(Math.min(seconds, Math.max(at, c.from + SHORTEST_CLIP))) : c.to;
    if (to - from <= LONGEST_CLIP) onPut({ from, to });
  };
  const edge = (which: "from" | "to", name: string) => (
    <div className="edge" role="group" aria-label={name}>
      <span className="label">{name}</span>
      <Button disabled={busy || working} aria-label={`${name} one second earlier`} onClick={() => move(which, c[which] - 1)}>−1 s</Button>
      <strong>{showLength(c[which])}</strong>
      <Button disabled={busy || working} aria-label={`${name} one second later`} onClick={() => move(which, c[which] + 1)}>+1 s</Button>
      {on && <Button kind="quiet" disabled={busy || working} onClick={() => { const at = here(); if (at !== null) move(which, at); }}>{which === "from" ? "Start here" : "End here"}</Button>}
    </div>
  );
  return (
    <li className={`card ${on ? "on" : ""}`}>
      <div className="row between">
        <span className="muted">{showLength(c.from)} to {showLength(c.to)}, {Math.round(long)} seconds</span>
        {c.file ? <Badge tone="good">Ready</Badge> : c.own ? <Badge tone="plain">Your choice</Badge> : <Badge tone="info">Suggested</Badge>}
      </div>
      <Field label="Title">{(p) => <input {...p} value={title} maxLength={100} disabled={working} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() !== c.title) onPut({ title }); }} placeholder="Why onions need time" />}</Field>
      {c.why && <p>{c.why}</p>}
      {said.length > 0 && <blockquote className="said-part">{said.map((l) => l.text).join(" ")}</blockquote>}
      <div className="edges">{edge("from", "Start")}{edge("to", "End")}</div>
      {c.file && <video src={mediaUrl(c.file)} controls preload="metadata" aria-label={c.title || "The finished clip"} />}
      {typeof job === "number" && <><progress value={job} max={1} aria-label="Progress" /><p className="muted" role="status">Making it, {Math.round(job * 100)} %. Keep this page open.</p></>}
      {job === null && <p className="muted" role="status">Waiting for its turn.</p>}
      {typeof job === "string" && <Notice kind="bad" title="The clip could not be made">{job}</Notice>}
      <div className="actions start">
        <Button disabled={!ready} onClick={onWatch}>Watch</Button>
        {c.file && <Button kind="primary" disabled={working} onClick={() => useInNewPost(c.file!, c.title)}>Use in a new post</Button>}
        <Button kind={c.file ? "normal" : "primary"} busy={working} disabled={!ready} onClick={onMake}>{c.file ? "Make it again" : "Make this clip"}</Button>
        {c.file && <a className="button normal" href={`${mediaUrl(c.file)}?download`} download={c.file.name}>Save the file</a>}
        <Button kind="quiet" disabled={busy || working} onClick={onDrop}>{c.file ? "Take it off the list" : "Not this one"}</Button>
      </div>
    </li>
  );
}

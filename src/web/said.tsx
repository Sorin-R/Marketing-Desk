/** What is said in a video, written down by an AI: the button that starts it, and the subtitles for a post. */
import { useEffect, useRef, useState } from "react";
import { type Ears, type SpokenFilm, srtOf } from "../shared/said.ts";
import type { MediaItem } from "../shared/types.ts";
import { api, errorText } from "./api.ts";
import { showMoney } from "./format.ts";
import { Link } from "./router.tsx";
import { Button, Dialog, Loading, Notice } from "./ui.tsx";
import { showLength, useStop } from "./uploads.tsx";
import type { Clip } from "./video/clips.ts";
import { openFilm, writeDown } from "./video/cut.ts";

export const minutes = (seconds: number) => (seconds < 90 ? `${Math.round(seconds)} seconds` : `${Math.round(seconds / 60)} minutes`);

/** Starts the writing, shows how far it is, and what it costs before. What is written down stays, also after a break. */
export function WriteDown({ film, clip, ears, onFilm }: { film: SpokenFilm; /** null: the video is not open yet. */ clip: Clip | null; ears: Ears | null; onFilm: (film: SpokenFilm) => void }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const stopping = useStop();
  if (!ears) return <Notice>To write down what is said, the app needs an API key of OpenAI or Google Gemini. A ChatGPT plan cannot do it. <Link to="/settings">Add one in Settings</Link>.</Notice>;
  const start = async () => {
    if (!clip) return;
    const mine = (stop.current = new AbortController()), signal = AbortSignal.any([mine.signal, stopping()]);
    setWorking(true);
    setError(null);
    try {
      await writeDown(film, clip, (from, wav) => api.send<SpokenFilm>(`/films/${film.id}/heard?from=${from}`, wav, () => undefined), onFilm, signal);
    } catch (e) {
      if (!signal.aborted) setError(errorText(e));
    }
    setWorking(false);
  };
  const left = film.seconds - film.heard, part = film.heard / film.seconds;
  return (
    <div className="stack">
      {working ? (
        <>
          <progress value={part || undefined} max={1} aria-label="Progress" />
          <p className="muted" role="status">Writing down what is said{part > 0 && `, ${Math.round(part * 100)} %`}. Keep this page open.</p>
          <div className="actions start"><Button onClick={() => stop.current?.abort()}>Stop</Button></div>
        </>
      ) : (
        <>
          <div className="actions start"><Button kind="primary" disabled={!clip} onClick={() => void start()}>{film.heard > 0 ? "Go on writing it down" : "Write down what is said"}</Button></div>
          <p className="help">{film.heard > 0 && `The first ${showLength(film.heard)} are written down already. `}{ears.name} listens to it. This costs at most about {showMoney(Math.max(0.0001, (left / 60) * ears.perMinute))} for {minutes(left)}. Only the sound is sent, not the picture, and you pay once.</p>
        </>
      )}
      {error && <Notice kind="bad" title="It stopped">{error} What is written down already stays, and is not paid again.</Notice>}
    </div>
  );
}

/** The subtitles for one post, taken from the sound of its video. */
export function SubtitlesDialog({ item, onUse, onClose }: { item: MediaItem; onUse: (srt: string) => void; onClose: () => void }) {
  const [film, setFilm] = useState<SpokenFilm | null>(null);
  const [ears, setEars] = useState<Ears | null>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    (async () => {
      const f = await api.post<SpokenFilm>("/films", { media: item.id }), r = await api.get<{ ears: Ears | null }>(`/films/${f.id}`);
      if (gone) return;
      setEars(r.ears);
      setFilm(f);
      if (f.lines || !r.ears) return;
      const c = await openFilm(f.id, f.media!);
      if (!gone) setClip(c);
    })().catch((e: unknown) => { if (!gone) setError(errorText(e)); });
    return () => void (gone = true);
  }, [item.id]);
  const lines = film?.lines;
  return (
    <Dialog title="Subtitles from the sound" onClose={onClose}>
      {error ? <Notice kind="bad">{error}</Notice> : !film ? <Loading /> : !lines ? (
        <>
          <p>An AI listens to the video and writes down what is said, with the time of every line.</p>
          <WriteDown film={film} clip={clip} ears={ears} onFilm={setFilm} />
        </>
      ) : !lines.length ? <Notice>Nobody speaks in this video, so there are no subtitles.</Notice> : (
        <>
          <p>Read them once. Names are often written wrong.</p>
          <ol className="said-read">{lines.map((l, i) => <li key={i}><span className="muted">{showLength(l.from)}</span> {l.text}</li>)}</ol>
          <p className="help">To correct a line, open <Link to={`/videos/films/${film.id}`}>the page of this video</Link>, and take the subtitles again afterwards.</p>
          <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => onUse(srtOf(lines))}>Use these subtitles</Button></div>
        </>
      )}
    </Dialog>
  );
}

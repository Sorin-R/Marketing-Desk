import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { musicLine, quietTimes } from "../../shared/sound.ts";
import type { MediaItem } from "../../shared/types.ts";
import { BREATH, MELT, type Scene, type Sound, timeline, UNDER_VOICE, type VideoPlan, voiceIn } from "../../shared/videos.ts";
import { errorText } from "../api.ts";
import { apiAddress } from "../here.ts";
import { Button } from "../ui.tsx";
import { canvasFor, type Clip, type Clips, openClip } from "./clips.ts";
import { drawMoment, loadPicture, type Pictures, prepare, type Ready, sizeOf, versionFor } from "./draw.ts";
import { openTrack, playSong } from "./music.ts";

/** The pictures and films of a plan, opened and ready to be drawn. */
export function usePictures(plan: VideoPlan, items: Map<number, MediaItem>): { pictures: Pictures; clips: Clips; loading: boolean; error: string | null } {
  const [ready, setReady] = useState(new Map<number, Ready>());
  const [clips, setClips] = useState<Clips>(new Map());
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(new Set<number>());
  const wanted = useMemo(() => new Map(plan.scenes.flatMap((s) => { const m = s.picture === null ? undefined : items.get(s.picture); return m ? [[m.id, s.clip ? m : versionFor(m, plan)] as const] : []; })), [plan.scenes, plan.frame, items]);
  useEffect(() => {
    for (const m of wanted.values()) {
      if (asked.current.has(m.id)) continue;
      asked.current.add(m.id);
      if (m.mime.startsWith("video/")) openClip(m).then((c) => setClips((old) => new Map(old).set(m.id, c)), (e: unknown) => setError(errorText(e)));
      else loadPicture(m).then((r) => setReady((old) => new Map(old).set(m.id, r)), (e: unknown) => setError(errorText(e)));
    }
  }, [wanted]);
  // Films can be large. When the page is left, nothing holds them any longer.
  const held = useRef(clips);
  held.current = clips;
  useEffect(() => () => { for (const c of held.current.values()) URL.revokeObjectURL(c.url); }, []);
  const pictures = useMemo(() => new Map([...wanted].flatMap(([id, m]) => { const r = ready.get(m.id); return r ? [[id, r] as const] : []; })), [wanted, ready]);
  return { pictures, clips, loading: [...wanted].some(([id, m]) => !pictures.has(id) && !clips.has(m.id)) && !error, error };
}

interface Player { film: HTMLVideoElement; canvas: OffscreenCanvas; clip: Clip }
/** One player for each scene with a film. The browser plays its sound, and the preview draws its pictures. */
function usePlayers(plan: VideoPlan, line: ReturnType<typeof timeline>, clips: Clips, playing: boolean, now: number, speaks: (s: Scene) => boolean): (into: Pictures) => void {
  const players = useRef(new Map<string, Player>());
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const drop = (id: string) => {
    const p = players.current.get(id);
    p?.film.pause();
    p?.film.removeAttribute("src");
    p?.film.load();
    players.current.delete(id);
  };
  useEffect(() => () => { for (const id of [...players.current.keys()]) drop(id); }, []);
  /** "seeked" can come before the new picture is there, so the preview draws once more when it is. */
  const jump = (film: HTMLVideoElement, at: number) => {
    film.currentTime = at;
    film.requestVideoFrameCallback(redraw);
  };
  return (into) => {
    for (const [id, p] of players.current) if (!plan.scenes.some((s) => s.id === id && s.clip && clips.get(s.picture ?? 0) === p.clip)) drop(id);
    for (const { scene, start, length } of line.scenes) {
      const cut = scene.clip, clip = clips.get(scene.picture ?? 0);
      if (!cut || !clip) continue;
      let p = players.current.get(scene.id);
      if (!p) {
        const film = document.createElement("video");
        film.preload = "auto";
        film.playsInline = true;
        film.src = clip.url;
        film.onseeked = film.onloadeddata = redraw;
        players.current.set(scene.id, (p = { film, clip, canvas: canvasFor(clip.film, 960) }));
      }
      const { film } = p;
      if (film.readyState < 1) continue;
      film.muted = !cut.sound;
      film.volume = speaks(scene) ? UNDER_VOICE : 1;
      const inside = now - start, seen = inside >= 0 && inside < length + MELT;
      // A film that comes later waits at its first picture, so that it starts without a pause.
      const at = Math.min(cut.from + (seen ? Math.min(inside, cut.length - 0.01) : 0), film.duration - 0.01);
      if (playing && seen && inside < cut.length) {
        if (film.paused) { jump(film, at); film.play().catch(() => undefined); }
        else if (Math.abs(film.currentTime - at) > 0.3) jump(film, at);
      } else {
        if (!film.paused) film.pause();
        if (!film.seeking && Math.abs(film.currentTime - at) > 0.02) jump(film, at);
      }
      if (!seen || film.readyState < 2) continue;
      p.canvas.getContext("2d")!.drawImage(film, 0, 0, p.canvas.width, p.canvas.height);
      into.set(scene.id, prepare(p.canvas));
    }
  };
}

const opened = new Map<string, Promise<AudioBuffer>>();
/** One recorded voice, ready to be played. */
export function openSound(video: number, sound: number): Promise<AudioBuffer> {
  const address = apiAddress(`/videos/${video}/sounds/${sound}`);
  const known = opened.get(address);
  if (known) return known;
  const work = (async () => {
    const r = await fetch(address);
    if (!r.ok) throw new Error("A voice is missing. Make it again.");
    return new OfflineAudioContext(1, 1, 48_000).decodeAudioData(await r.arrayBuffer());
  })();
  opened.set(address, work);
  work.catch(() => opened.delete(address));
  return work;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Shows the video as it will be, and plays it with its voice. */
export function Preview({ video, plan, sounds, line, pictures, clips, show }: { video: number; plan: VideoPlan; sounds: Sound[]; line: ReturnType<typeof timeline>; pictures: Pictures; clips: Clips; /** The scene that is being edited. */ show: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const size = sizeOf(plan);
  const scale = plan.frame === "wide" ? 0.4 : 0.5;
  const now = Math.min(at, Math.max(0, line.total - 0.01));

  const voiceOf = (s: Scene) => voiceIn(plan, s, sounds);
  const films = usePlayers(plan, line, clips, playing, now, (s) => !!voiceOf(s));

  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (!c) return;
    const all: Pictures = new Map(pictures);
    films(all);
    drawMoment(c, plan, line.scenes, now, all);
  });
  useEffect(() => () => stop.current?.(), []);
  // The preview follows the scene in which the owner is typing.
  useEffect(() => {
    const t = show === null ? undefined : line.scenes.find((x) => x.scene.id === show);
    if (t && !stop.current) setAt(t.start + Math.min(1.2, t.length / 2));
  }, [show]);

  const play = async () => {
    const from = at >= line.total - 0.1 ? 0 : at;
    const audio = new AudioContext();
    let over = false;
    let frame = 0;
    const end = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(frame);
      void audio.close();
      stop.current = null;
      setPlaying(false);
    };
    stop.current = end;
    setPlaying(true);
    const [song, ...voices] = await Promise.all([
      plan.music ? openTrack(plan.music.track).catch(() => null) : null,
      ...line.scenes.map(async (t) => {
        const s = voiceOf(t.scene);
        return s ? { t, buffer: await openSound(video, s.id).catch(() => null) } : null;
      }),
    ]);
    if (over) return;
    const begin = performance.now();
    if (song && plan.music) playSong(audio, { buffer: song, music: plan.music }, musicLine(quietTimes(line.scenes, (id) => voiceOf(line.scenes.find((t) => t.scene.id === id)!.scene)?.seconds ?? 0, (id) => !!clips.get(line.scenes.find((t) => t.scene.id === id)!.scene.picture ?? 0)?.film.sound), line.total), from);
    for (const v of voices) {
      if (!v?.buffer) continue;
      const wait = v.t.start + BREATH - from;
      if (wait + v.buffer.duration <= 0) continue;
      const node = audio.createBufferSource();
      node.buffer = v.buffer;
      node.connect(audio.destination);
      node.start(audio.currentTime + Math.max(0, wait), Math.max(0, -wait));
    }
    const step = () => {
      const next = from + (performance.now() - begin) / 1000;
      setAt(Math.min(next, line.total));
      if (next >= line.total) end();
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  return (
    <div className="film">
      <canvas ref={canvas} width={size.width * scale} height={size.height * scale} style={{ aspectRatio: `${size.width} / ${size.height}` }} role="img" aria-label="Preview of the video" className={plan.frame} />
      <div className="row film-bar">
        <Button disabled={!line.scenes.length} onClick={() => (playing ? stop.current?.() : void play())}>{playing ? "Stop" : "Play"}</Button>
        <input type="range" min={0} max={line.total || 1} step={0.05} value={now} aria-label="Moment in the video" aria-valuetext={clock(now)} disabled={!line.scenes.length} onChange={(e) => { stop.current?.(); setAt(+e.target.value); }} />
        <span className="muted">{clock(now)} / {clock(line.total)}</span>
      </div>
    </div>
  );
}

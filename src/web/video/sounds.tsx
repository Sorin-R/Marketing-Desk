/** Music under a video, and the owner's own voice in a scene. */
import { useEffect, useRef, useState } from "react";
import { LOUDNESS, type Loudness, MOST_SPOKEN, type Music, type Sound, type Track } from "../../shared/videos.ts";
import { type Tune, TUNE_LENGTHS, type TuneView } from "../../shared/shots.ts";
import { api } from "../api.ts";
import { cents } from "../pictures.tsx";
import { Link } from "../router.tsx";
import { Button, ConfirmButton, Dialog, Field, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { showLength, UploadButton } from "../uploads.tsx";
import { sendTrack, trackUrl } from "./music.ts";
import { type Recording, startRecording, toVoice } from "./record.ts";

const SOUNDS = "audio/*,.mp3,.m4a,.wav,.ogg,.flac";

export function MusicCard({ tracks, music, onTracks, onChange }: { tracks: Track[]; music: Music | undefined; onTracks: (list: Track[]) => void; onChange: (m: Music | undefined) => void }) {
  const [busy, run] = useAction();
  const toast = useToast();
  const [making, setMaking] = useState(false);
  const track = tracks.find((t) => t.id === music?.track);
  const choose = (id: number | null) => onChange(id === null ? undefined : { track: id, from: 0, loud: music?.loud ?? "medium" });
  const arrived = (t: Track) => {
    onTracks([...tracks.filter((x) => x.id !== t.id), t].sort((a, b) => a.name.localeCompare(b.name)));
    choose(t.id);
  };
  const add = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void run(async () => {
      const t = await sendTrack(file);
      arrived(t);
      toast("Your music is under the video now. Press Play in the preview to hear both together.");
    });
  };
  return (
    <section className="card" aria-labelledby="music">
      <div className="row between"><h2 id="music">Music</h2><div className="actions start"><UploadButton busy={busy} step="Adding…" accept={SOUNDS} many={false} onFiles={add}>Add music from this device</UploadButton><Button disabled={busy} onClick={() => setMaking(true)}>Make music with AI</Button></div></div>
      {making && <MakeMusic onClose={() => setMaking(false)} onMade={(t) => { arrived(t.track); setMaking(false); toast(`The new music is under the video now. It cost about ${cents(t.cost)}.`); }} />}
      {tracks.length === 0 && !music ? <p>Add a music file (MP3, M4A or WAV, up to 30 MB). It comes and goes softly, and gets quieter while somebody speaks. This costs nothing. Or let an AI make music for you.</p> : (
        <div className="form-grid">
          <Field label="Which music">
            {(p) => (
              <select {...p} value={music?.track ?? ""} onChange={(e) => choose(e.target.value ? +e.target.value : null)}>
                <option value="">No music</option>
                {music && !track && <option value={music.track}>Deleted music</option>}
                {tracks.map((t) => <option key={t.id} value={t.id}>{t.name}, {showLength(t.seconds)}</option>)}
              </select>
            )}
          </Field>
          {music && track && <Field label="How loud" help="It gets quieter by itself while somebody speaks.">{(p) => <select {...p} value={music.loud} onChange={(e) => onChange({ ...music, loud: e.target.value as Loudness })}>{Object.entries(LOUDNESS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>}
        </div>
      )}
      {music && !track && <Notice kind="warn">This music was deleted. Choose other music, or none.</Notice>}
      {music && track && (
        <>
          {track.seconds > 6 && (
            <Field label="Start the music at" help={`The whole music is ${showLength(track.seconds)} long. If the video is longer, the music starts again.`}>
              {(p) => <div className="row slide"><input {...p} type="range" min={0} max={Math.floor(track.seconds - 3)} step={0.5} value={music.from} aria-valuetext={showLength(music.from)} onChange={(e) => onChange({ ...music, from: +e.target.value })} /><span className="muted">{showLength(music.from)}</span></div>}
            </Field>
          )}
          <Listen key={track.id} track={track} from={music.from} />
          <div className="actions start">
            <ConfirmButton busy={busy} question={`Delete “${track.name}” from the app? Finished videos keep their music. A video that you still want to change will need other music.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/videos/music/${track.id}`); onTracks(tracks.filter((t) => t.id !== track.id)); onChange(undefined); toast("Deleted."); })}>Delete this music</ConfirmButton>
          </div>
        </>
      )}
      <p className="help">Use only music that you may use for advertising: your own, or music with a licence for it. Networks switch the sound off or delete videos with other songs, and their owners can ask for money.</p>
    </section>
  );
}

/** A new piece of music from an AI. It stays in the list for other videos too. */
function MakeMusic({ onClose, onMade }: { onClose: () => void; onMade: (t: Tune) => void }) {
  const { data, error } = useLoad(() => api.get<TuneView>("/tunes"), []);
  const [mood, setMood] = useState("");
  const [seconds, setSeconds] = useState(TUNE_LENGTHS[0]!.seconds);
  const [busy, run] = useAction();
  const s = data?.setup;
  return (
    <Dialog title="Make music with AI" onClose={onClose}>
      {!data ? <p className="muted">{error ?? "Loading…"}</p> : !s ? <Notice title="This needs Google Gemini">Add it with an API key in <Link to="/settings">Settings</Link>, under AI models.</Notice> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => onMade(await api.post<Tune>("/tunes", { mood, seconds }))); }}>
          <Field label="How should it sound?" help="Name the mood, the instruments and the speed. No names of singers, bands or songs.">{(p) => <textarea {...p} rows={3} maxLength={1000} value={mood} disabled={busy} onChange={(e) => setMood(e.target.value)} placeholder="Warm acoustic guitar and soft drums, relaxed, medium speed" />}</Field>
          <Field label="Length" help="The music can become a little shorter or longer.">{(p) => <select {...p} value={seconds} disabled={busy} onChange={(e) => setSeconds(+e.target.value)}>{TUNE_LENGTHS.map((l) => <option key={l.seconds} value={l.seconds}>{l.name}</option>)}</select>}</Field>
          <p className="help">Instrumental, without singing. Keep this window open. It can take some minutes.</p>
          <div className="actions"><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={mood.trim().length < 3}>{busy ? "Making the music" : `Make it for about ${cents(s.model.price)}`}</Button></div>
        </form>
      )}
    </Dialog>
  );
}

/** A player that starts where the music starts in the video. */
function Listen({ track, from }: { track: Track; from: number }) {
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (player.current && player.current.readyState > 0) player.current.currentTime = from; }, [from]);
  return <audio ref={player} src={trackUrl(track.id)} controls preload="metadata" aria-label={`Listen to ${track.name}`} onLoadedMetadata={(e) => { e.currentTarget.currentTime = from; }} />;
}

/** Records what the owner says in one scene. */
export function OwnVoice({ name, sound, busy, onActive, onVoice, onListen, onDrop }: {
  name: string; sound: Sound | undefined; /** Something else is recorded or saved right now. */ busy: boolean; onActive: (on: boolean) => void;
  onVoice: (sound: Blob) => Promise<void>; onListen: () => void; onDrop: () => void;
}) {
  const [state, setState] = useState<"rest" | "asking" | "on" | "saving">("rest");
  const [since, setSince] = useState(0);
  const [level, setLevel] = useState(0);
  const [, run] = useAction();
  const now = useRef<Recording | null>(null);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; now.current?.cancel(); }; }, []);
  const set = (s: typeof state) => { setState(s); onActive(s !== "rest"); };

  const keep = (from: () => Promise<Blob>) => run(async () => {
    set("saving");
    try { await onVoice(await toVoice(await from())); } finally { set("rest"); }
  });
  const stop = () => {
    const r = now.current;
    now.current = null;
    if (r) void keep(() => r.stop());
  };
  const start = () => void run(async () => {
    set("asking");
    try {
      const r = await startRecording();
      // The owner may have left the page while the browser asked for the microphone.
      if (gone.current) return r.cancel();
      now.current = r;
      setSince(0);
      set("on");
    } catch (e) {
      set("rest");
      throw e;
    }
  });
  useEffect(() => {
    if (state !== "on") return;
    const begin = performance.now();
    const timer = setInterval(() => {
      const seconds = (performance.now() - begin) / 1000;
      setSince(seconds);
      setLevel(now.current?.level() ?? 0);
      if (seconds >= MOST_SPOKEN) stop();
    }, 100);
    return () => clearInterval(timer);
  }, [state]);

  if (state === "on") {
    return (
      <div className="row recording">
        <Button kind="primary" aria-label={`Stop recording ${name}`} onClick={stop}>Stop</Button>
        <span className="dot" aria-hidden /><span role="status">Recording</span><span className="muted">{showLength(since)}</span>
        <meter min={0} max={1} value={level} aria-label="How loud you are" />
      </div>
    );
  }
  return (
    <div className="row">
      {sound && <Button disabled={busy} aria-label={`Listen to your voice in ${name}`} onClick={onListen}>Listen, {sound.seconds.toFixed(1)} s</Button>}
      <Button kind={sound ? "quiet" : "normal"} busy={state !== "rest"} disabled={busy && state === "rest"} aria-label={`${sound ? "Record again" : "Record"}: ${name}`} onClick={start}>{state === "saving" ? "Saving" : state === "asking" ? "Opening the microphone" : sound ? "Record again" : "Record"}</Button>
      <label className={`button quiet upload ${busy ? "busy" : ""}`}><span>Use a sound file</span><input type="file" accept={SOUNDS} aria-label={`Use a sound file: ${name}`} disabled={busy || state !== "rest"} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void keep(async () => f); }} /></label>
      {sound && <Button kind="quiet" disabled={busy} aria-label={`Delete your voice in ${name}`} onClick={onDrop}>Delete</Button>}
    </div>
  );
}

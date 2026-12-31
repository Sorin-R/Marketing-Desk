import { useEffect, useMemo, useRef, useState } from "react";
import type { Brain, MediaItem, Post } from "../../shared/types.ts";
import {
  type Clip, emptyScene, firstCut, type Fit, FITS, type Frame, FRAMES, letSpeak, LONGEST, MOST_SAID, MOST_SCENES, MOST_WORDS, type Place, PLACES, sayingTime, type Scene, SHORTEST_CUT, timeline, type Tone, TONES, type Track, type Video, type VideoPlan,
  videoProblems, voiceIn, voiceProblems, type VoiceSetup, withoutVoice, WORD_LOOKS, type WordLook,
} from "../../shared/videos.ts";
import { api, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { showSize } from "../format.ts";
import { cents, orderScene, useStudio } from "../pictures.tsx";
import { MediaThumb, mediaUrl } from "../posts.tsx";
import { go, Link, useUnsaved } from "../router.tsx";
import { Title } from "../title.tsx";
import { Button, ConfirmButton, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { aimOf, whyNot } from "../video/make.ts";
import { openSound, Preview, usePictures } from "../video/preview.tsx";
import { MusicCard, OwnVoice } from "../video/sounds.tsx";
import { makeWhole } from "../video/whole.ts";
import { PicturePicker, showLength, useInNewPost } from "../uploads.tsx";
import { LENGTHS } from "./Videos.tsx";

export function VideoPage({ id }: { id: number }) {
  const { data: video, error, set } = useLoad(() => api.get<Video>(`/videos/${id}`), [id]);
  const { data: brain, error: brainError } = useLoad(() => api.get<Brain>("/brain"), []);
  const { data: voices, error: voiceError } = useLoad(() => api.get<VoiceSetup[]>("/videos/voices"), []);
  const { data: tracks, error: trackError, set: setTracks } = useLoad(() => api.get<Track[]>("/videos/music"), []);
  if (!video || !brain || !voices || !tracks) return <Loading error={error ?? brainError ?? voiceError ?? trackError} />;
  return <Editor video={video} brain={brain} voices={voices} tracks={tracks} onTracks={setTracks} onVideo={set} />;
}

/** crypto.randomUUID is missing when the app is opened through plain http from another device. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
/** The same for two plans with the same content, whatever was added first. */
const asText = ({ own, music, ...rest }: VideoPlan) => JSON.stringify([rest, !!own, music ?? null]);
const SECONDS = [2, 3, 4, 5, 6, 8, 10, 15];

function Editor({ video, brain, voices, tracks, onTracks, onVideo }: { video: Video; brain: Brain; voices: VoiceSetup[]; tracks: Track[]; onTracks: (list: Track[]) => void; onVideo: (v: Video) => void }) {
  const { connections } = useApp();
  const { data: studio } = useStudio();
  const [title, setTitle] = useState(video.title);
  const [plan, setPlan] = useState(video.plan);
  const [items, setItems] = useState(() => new Map(video.pictures.map((p) => [p.id, p])));
  const [show, setShow] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<string[]>([]);
  const [saving, runSave] = useAction();
  const [speaking, runSpeak] = useAction();
  const [thinking, runThink] = useAction();
  const [placing, runPlace] = useAction();
  const [idea, setIdea] = useState("");
  const [length, setLength] = useState(LENGTHS[0]!.scenes);
  const [part, setPart] = useState<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [cannot, setCannot] = useState<string | null>(null);
  /** The scene in which the owner speaks right now. */
  const [recording, setRecording] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const film = useRef<HTMLElement>(null);
  const toast = useToast();

  const dirty = title !== video.title || asText(plan) !== asText(video.plan);
  const making = part !== null;
  useUnsaved(dirty || making || drawing.length > 0 || recording !== null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => { void whyNot(aimOf(plan, 30)).then(setCannot); }, [plan.frame]);

  const change = (more: Partial<VideoPlan>) => setPlan((p) => ({ ...p, ...more }));
  /** Some changes come after a while, so they go into the newest version. */
  const edit = (id: string, more: Partial<Scene>) => setPlan((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, ...more } : s)) }));
  const move = (i: number, by: number) => setPlan((p) => { const scenes = [...p.scenes]; const [s] = scenes.splice(i, 1); scenes.splice(i + by, 0, s!); return { ...p, scenes }; });
  const add = (kind: Scene["kind"]) => setPlan((p) => {
    const last = p.scenes.at(-1)?.kind === "end" ? p.scenes.length - 1 : p.scenes.length;
    const scene = emptyScene(newId(), kind === "end" ? { kind, text: brain.name, small: brain.website.replace(/^https?:\/\/(www\.)?|\/$/g, "") } : {});
    return { ...p, scenes: kind === "end" ? [...p.scenes, scene] : p.scenes.toSpliced(last, 0, scene) };
  });

  const soundOf = (s: Scene) => voiceIn(plan, s, video.sounds);
  const speaks = plan.voice && (!!plan.own || voices.length > 0);
  const line = useMemo(() => timeline(plan, (s) => soundOf(s)?.seconds ?? sayingTime(s.say)), [plan, video.sounds]);
  const { pictures, clips, loading, error: pictureError } = usePictures(plan, items);
  const problems = videoProblems(plan, line.total, (p) => items.has(p));
  problems.push(...voiceProblems(plan, video.sounds));
  if (plan.music && !tracks.some((t) => t.id === plan.music!.track)) problems.push("The music was deleted. Choose other music, or none.");
  if (!plan.own && !voices.length && withoutVoice(plan, video.sounds).length) problems.push("A voice needs an AI from OpenAI or Google Gemini. Add one in Settings, or switch the voice off.");
  const setup = voices.find((v) => v.speakers.some((s) => s.id === plan.speaker)) ?? voices[0];
  const priceOf = (list: Scene[]) => ([...new Set(list.map((s) => s.say.trim()))].reduce((n, t) => n + sayingTime(t), 0) / 60) * (setup?.perMinute ?? 0);
  /** Those that a computer still has to speak, for money. */
  const missing = speaks && !plan.own ? withoutVoice(plan, video.sounds) : [];
  const picturePrice = studio?.setup?.qualities.find((q) => q.id === studio.setup!.quality)?.cost ?? 0;
  const bare = plan.scenes.filter((s) => s.kind === "picture" && s.picture === null && s.idea.trim().length >= 3 && !drawing.includes(s.id));

  const save = async (): Promise<Video> => {
    if (!dirty) return video;
    const v = await api.put<Video>(`/videos/${video.id}`, { title, plan });
    onVideo(v);
    return v;
  };
  const speak = (scenes: string[]) => void runSpeak(async () => {
    await save();
    const r = await api.post<{ video: Video; problem: string | null }>(`/videos/${video.id}/voice`, { scenes });
    onVideo(r.video);
    if (r.problem) throw new Error(r.problem);
  });
  const listen = (s: Scene) => void runSpeak(async () => {
    const audio = new AudioContext();
    const node = audio.createBufferSource();
    node.buffer = await openSound(video.id, soundOf(s)!.id);
    node.connect(audio.destination);
    node.onended = () => void audio.close();
    node.start();
  });
  const keepVoice = async (s: Scene, sound: Blob) => {
    // The app keeps the voice with the scene, so the scene has to be there first.
    await save();
    onVideo(await api.send<Video>(`/videos/${video.id}/voice/${encodeURIComponent(s.id)}`, sound, () => undefined));
  };
  const suggest = () => void runThink(async () => {
    const r = await api.post<{ title: string; scenes: Scene[] }>("/videos/suggest", { idea, post: video.post?.id ?? null, pictures: plan.scenes.flatMap((s) => (s.kind === "picture" && s.picture !== null ? [s.picture] : [])), scenes: length, voice: plan.voice });
    const known = await api.get<MediaItem[]>("/videos/pictures");
    setItems((old) => new Map([...old, ...known.map((m) => [m.id, m] as const)]));
    // The logo on the last card stays.
    const logo = plan.scenes.find((s) => s.kind === "end")?.picture ?? null;
    change({ scenes: r.scenes.map((s) => (s.kind === "end" ? { ...s, picture: logo } : s)) });
    if (title === "New video") setTitle(r.title);
    toast("The scenes are planned. Read them, and change what you like.");
  });
  const draw = async (scenes: Scene[]) => {
    setDrawing((d) => [...d, ...scenes.map((s) => s.id)]);
    for (const s of scenes) {
      try {
        const p = await orderScene(s.idea, plan.frame);
        setItems((old) => new Map(old).set(p.id, p));
        edit(s.id, { picture: p.id, clip: undefined });
      } catch (e) {
        toast(errorText(e), true);
        // The next one would most likely fail for the same reason.
        setDrawing([]);
        return;
      }
      setDrawing((d) => d.filter((x) => x !== s.id));
    }
  };

  const make = async () => {
    setFailed(null);
    setPart(0);
    const control = new AbortController();
    stop.current = control;
    try {
      await makeWhole(await save(), { pictures, clips, onVideo, progress: setPart, stop: control.signal });
      setPart(null);
      toast("Your video is ready.");
      film.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    } catch (e) {
      setPart(null);
      if (!control.signal.aborted) setFailed(errorText(e));
    }
  };

  const ready = video.file && video.fresh && !dirty;
  const place = () => void runPlace(async () => {
    const post = await api.post<Post>(`/videos/${video.id}/post`);
    go(`/posts/${post.id}`);
    toast("The video is in the post now.");
  });
  const filled = plan.scenes.some((s) => s.idea || s.say || (s.kind === "picture" && s.text));
  const seen = plan.scenes.filter((s) => s.kind === "picture").length;

  return (
    <>
      <div className="page-head"><Title help="video" apart>Video</Title><Link to="/videos">All videos</Link></div>
      {video.file && (
        <section className="card" aria-labelledby="film" ref={film}>
          <h2 id="film">{ready ? "Your video is ready" : "The video as you made it last"}</h2>
          {!ready && <Notice kind="warn">You changed something since then. Press “Make the video” again to see it here.</Notice>}
          <div className="finished">
            <video key={video.file.id} src={mediaUrl(video.file)} controls preload="metadata" aria-label={title} />
            <div className="stack">
              {ready && <p>Watch it once from beginning to end. It is not published yet: put it in a post, and approve the post as usual.</p>}
              <div className="actions start">
                {ready && video.post && <Button kind="primary" busy={placing} onClick={place}>Put it in the post</Button>}
                {ready && <Button kind={video.post ? "normal" : "primary"} onClick={() => useInNewPost(video.file!, title)}>Use in a new post</Button>}
                <a className="button normal" href={`${mediaUrl(video.file)}?download`} download={video.file.name}>Save the file</a>
              </div>
              <p className="help">{ready && video.post && `In the post “${video.post.title}”, it takes the place of the pictures. `}MP4, {showSize(video.file.size)}{video.posts > 0 && `, in ${video.posts} ${video.posts === 1 ? "post" : "posts"}`}.</p>
            </div>
          </div>
        </section>
      )}
      <div className="editor video-editor">
        <fieldset className="editor-main plain-set" disabled={making}>
          {connections.length > 0 && (
            <section className="card ai" aria-labelledby="ai">
              <h2 id="ai">Plan it with AI</h2>
              <Field label={video.post ? "Anything the AI should know? (optional)" : "What is the video about?"} help={video.post ? `The AI reads the post “${video.post.title}” and plans the scenes.` : "The AI plans the scenes and chooses from your pictures and videos."}>
                {(p) => <textarea {...p} rows={2} maxLength={4000} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="Three reasons to try our winter soups" />}
              </Field>
              <div className="row bottom">
                <Field label="Length">{(p) => <select {...p} value={length} onChange={(e) => setLength(+e.target.value)}>{LENGTHS.map((l) => <option key={l.scenes} value={l.scenes}>{l.name}</option>)}</select>}</Field>
                {filled
                  ? <ConfirmButton kind="primary" tone="primary" busy={thinking} disabled={!video.post && idea.trim().length < 3} question={`The new plan replaces the scenes you have now. Your pictures stay in the app.${video.sounds.some((s) => s.key.startsWith("own:")) ? " Your recorded voice is deleted with the old scenes." : ""}`} confirm="Plan new scenes" onConfirm={suggest}>{thinking ? "Planning" : "Plan the scenes"}</ConfirmButton>
                  : <Button kind="primary" busy={thinking} disabled={!video.post && idea.trim().length < 3} onClick={suggest}>{thinking ? "Planning" : "Plan the scenes"}</Button>}
              </div>
            </section>
          )}

          <section className="card" aria-labelledby="look">
            <h2 id="look">Look</h2>
            <Field label="Name of the video" help="Only you see it.">{(p) => <input {...p} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}</Field>
            <div className="form-grid">
              <Field label="Shape" help={`For ${FRAMES.find((f) => f.id === plan.frame)!.goodFor}.`}>{(p) => <select {...p} value={plan.frame} onChange={(e) => change({ frame: e.target.value as Frame })}>{FRAMES.map((f) => <option key={f.id} value={f.id}>{f.name}, {f.ratio}</option>)}</select>}</Field>
              <Field label="Words">{(p) => <select {...p} value={plan.look} onChange={(e) => change({ look: e.target.value as WordLook })}>{Object.entries(WORD_LOOKS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
              <Field label="Place of the words">{(p) => <select {...p} value={plan.place} onChange={(e) => change({ place: e.target.value as Place })}>{Object.entries(PLACES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
              <Field label="Colour" help={brain.colors.length ? undefined : <>Add your brand colours in <Link to="/business">Business</Link>.</>}>
                {(p) => (
                  <div className="row colours">
                    <input {...p} type="color" value={plan.colour} onChange={(e) => change({ colour: e.target.value })} />
                    {brain.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => <button key={c} type="button" className="plain" style={{ background: c }} aria-label={`Brand colour ${c}`} aria-pressed={c.toLowerCase() === plan.colour} onClick={() => change({ colour: c.toLowerCase() })} />)}
                  </div>
                )}
              </Field>
            </div>
          </section>

          <section className="card" aria-labelledby="voice">
            <h2 id="voice">Voice</h2>
            <fieldset className="plain-set" disabled={recording !== null}>
              <legend className="sr">Who speaks in the video?</legend>
              <label className="choice"><input type="radio" name="who" checked={!plan.voice} onChange={() => change({ voice: false })} /> <span>Nobody speaks <span className="help">People hear your own videos, and the music if you add some.</span></span></label>
              <label className="choice"><input type="radio" name="who" checked={plan.voice && !plan.own} disabled={!voices.length} onChange={() => setPlan((p) => ({ ...letSpeak(p), own: undefined }))} /> <span>A computer voice {setup ? <span className="help">About {cents(setup.perMinute)} for a minute. It first reads the words on the screen, and you can write other words for every scene.</span> : <span className="help">It needs an AI from OpenAI or Google Gemini. <Link to="/settings">Add one in Settings</Link>.</span>}</span></label>
              <label className="choice"><input type="radio" name="who" checked={plan.voice && !!plan.own} onChange={() => setPlan((p) => ({ ...letSpeak(p), own: true }))} /> <span>My own voice <span className="help">Free. You speak each scene here with a microphone, or use a sound file, for example from your phone.</span></span></label>
            </fieldset>
            {plan.voice && plan.own && <p>Press <strong>Record</strong> at each scene below, and read the words there aloud. The app cuts off the silence before and after them.</p>}
            {plan.voice && !plan.own && setup && (
              <div className="form-grid">
                <Field label="Which voice">{(p) => <select {...p} value={plan.speaker} onChange={(e) => change({ speaker: e.target.value })}><option value="">Let the app choose</option>{voices.map((v) => <optgroup key={v.provider} label={v.label}>{v.speakers.map((s) => <option key={s.id} value={s.id}>{s.id.split(":")[1]![0]!.toUpperCase() + s.id.split(":")[1]!.slice(1)}{s.about && `, ${s.about}`}</option>)}</optgroup>)}</select>}</Field>
                <Field label="How">{(p) => <select {...p} value={plan.tone} onChange={(e) => change({ tone: e.target.value as Tone })}>{Object.entries(TONES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</Field>
                <Field wide label="Small note on the screen" help="AI services and many networks want people to know that a computer speaks. Write it in the language of your customers. If you leave it empty, say it in the text of the post.">{(p) => <input {...p} value={plan.notice} maxLength={40} onChange={(e) => change({ notice: e.target.value })} />}</Field>
              </div>
            )}
          </section>

          <MusicCard tracks={tracks} music={plan.music} onTracks={onTracks} onChange={(music) => change({ music })} />

          <section aria-labelledby="scenes">
            <div className="row between"><h2 id="scenes">Scenes</h2>{studio?.setup && bare.length > 1 && <Button busy={drawing.length > 0} onClick={() => void draw(bare)}>Make the {bare.length} missing pictures for about {cents(picturePrice * bare.length)}</Button>}</div>
            <ol className="scenes">
              {plan.scenes.map((s, i) => {
                const item = s.picture === null ? undefined : items.get(s.picture);
                const sound = speaks ? soundOf(s) : undefined;
                const name = s.kind === "end" ? "Last card" : `Scene ${i + 1}`;
                const timed = line.scenes[i]!;
                return (
                  <li key={s.id} className="card scene" onFocus={() => setShow(s.id)}>
                    <div className="row between">
                      <h3>{name} <span className="muted">{timed.length.toFixed(1)} s</span></h3>
                      <div className="row">
                        <Button kind="quiet" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                        <Button kind="quiet" aria-label={`Move ${name} down`} disabled={i === plan.scenes.length - 1} onClick={() => move(i, 1)}>↓</Button>
                        <Button kind="quiet" aria-label={`Remove ${name}`} onClick={() => change({ scenes: plan.scenes.filter((x) => x.id !== s.id) })}>Remove</Button>
                      </div>
                    </div>
                    <div className="scene-body">
                      <div className="scene-picture">
                        {item ? <MediaThumb item={item} /> : <div className="no-film" style={s.kind === "end" ? { background: plan.colour } : undefined}>{drawing.includes(s.id) ? <span className="spinner" aria-hidden /> : s.kind === "end" ? "" : "No picture"}</div>}
                        <Button aria-label={`${item ? "Change" : "Choose"} the ${s.kind === "end" ? "logo" : "picture or video"} of ${name}`} onClick={() => setPicking(s.id)}>{item ? "Change" : s.kind === "end" ? "Add a logo" : "Choose"}</Button>
                        {item && <Button kind="quiet" aria-label={`Take the ${s.clip ? "video" : "picture"} away from ${name}`} onClick={() => edit(s.id, { picture: null, clip: undefined })}>Take away</Button>}
                      </div>
                      <div className="stack">
                        {s.picture !== null && !item && <Notice kind="warn">The {s.clip ? "video" : "picture"} of this scene was deleted. Choose another one.</Notice>}
                        {s.clip && item && <Cut clip={s.clip} seconds={clips.get(item.id)?.film.seconds ?? item.seconds ?? s.clip.from + s.clip.length} silent={clips.has(item.id) && !clips.get(item.id)!.film.sound} spoken={!!speaks && (!!sound || !!s.say.trim())} waits={timed.length - s.clip.length} onChange={(clip) => edit(s.id, { clip })} />}
                        <Field label="Words on the screen">{(p) => <textarea {...p} rows={2} maxLength={MOST_WORDS} value={s.text} onChange={(e) => edit(s.id, { text: e.target.value })} />}</Field>
                        {s.kind === "end" && <Field label="Smaller line below">{(p) => <input {...p} maxLength={MOST_WORDS} value={s.small} onChange={(e) => edit(s.id, { small: e.target.value })} />}</Field>}
                        {speaks && (
                          <Field label={plan.own ? "What you say" : "The voice says"} help={plan.own ? "To read it aloud. People do not see it. Leave it empty if you do not speak in this scene." : undefined}>{(p) => <textarea {...p} rows={2} maxLength={MOST_SAID} value={s.say} onChange={(e) => edit(s.id, { say: e.target.value })} />}</Field>
                        )}
                        {plan.voice && plan.own && (
                          <OwnVoice name={name} sound={sound} busy={speaking || saving || (recording !== null && recording !== s.id)} onActive={(on) => setRecording(on ? s.id : null)}
                            onVoice={(wav) => keepVoice(s, wav)} onListen={() => listen(s)} onDrop={() => void runSpeak(async () => onVideo(await api.delete<Video>(`/videos/${video.id}/voice/${encodeURIComponent(s.id)}`)))} />
                        )}
                        {speaks && !plan.own && s.say.trim() && (
                          <div className="row">
                            {sound ? <><Button disabled={speaking} onClick={() => listen(s)}>Listen</Button><Button kind="quiet" busy={speaking} onClick={() => speak([s.id])}>Say it again for about {cents(priceOf([s]))}</Button></> : <Button busy={speaking} onClick={() => speak([s.id])}>Make this voice for about {cents(priceOf([s]))}</Button>}
                          </div>
                        )}
                        {sound?.differs && <Notice kind="warn">The voice may have said something else: “{sound.differs}”. Listen to it, or let it speak again.</Notice>}
                        {s.kind === "picture" && s.picture === null && studio?.setup && (
                          <>
                            <Field label="What a new picture could show">{(p) => <textarea {...p} rows={2} maxLength={2000} value={s.idea} onChange={(e) => edit(s.id, { idea: e.target.value })} placeholder="A steaming bowl of soup on a wooden table, morning light" />}</Field>
                            <div className="actions start"><Button busy={drawing.includes(s.id)} disabled={s.idea.trim().length < 3} onClick={() => void draw([s])}>{drawing.includes(s.id) ? "Making. This can take two minutes" : `Make this picture for about ${cents(picturePrice)}`}</Button></div>
                          </>
                        )}
                        <details>
                          <summary>More for this scene</summary>
                          <div className="form-grid">
                            {!s.clip && <Field label="How long" help={speaks && (sound || s.say.trim()) ? "It never ends before the voice does." : undefined}>{(p) => <select {...p} value={s.seconds ?? ""} onChange={(e) => edit(s.id, { seconds: e.target.value ? +e.target.value : null })}><option value="">As long as it needs</option>{[...new Set([...SECONDS, ...(s.seconds ? [s.seconds] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} seconds</option>)}</select>}</Field>}
                            {s.kind === "picture" && <Field label={s.clip ? "Video" : "Picture"}>{(p) => <select {...p} value={s.fit} onChange={(e) => edit(s.id, { fit: e.target.value as Fit })}>{Object.entries(FITS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>}</Field>}
                          </div>
                        </details>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="actions start">
              <Button disabled={plan.scenes.length >= MOST_SCENES} onClick={() => add("picture")}>Add a scene</Button>
              {!plan.scenes.some((s) => s.kind === "end") && <Button disabled={plan.scenes.length >= MOST_SCENES} onClick={() => add("end")}>Add a last card</Button>}
            </div>
          </section>
        </fieldset>

        <aside className="editor-side">
          <section className="card" aria-labelledby="see">
            <h2 id="see">Preview</h2>
            <Preview video={video.id} plan={plan} sounds={video.sounds} line={line} pictures={pictures} clips={clips} show={show} />
            {plan.voice && withoutVoice(plan, video.sounds).length > 0 && <p className="help">Scenes without a recorded voice are silent here. Their length is a guess.</p>}
            {pictureError && <Notice kind="bad">{pictureError}</Notice>}
          </section>
          {cannot ? <Notice kind="warn" title="Not in this browser">{cannot}</Notice> : problems.length > 0 && <Notice kind="warn" title="Before the video can be made"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
          {failed && <Notice kind="bad" title="The video could not be made">{failed}</Notice>}
          <div className="actions column">
            {making ? (
              <>
                <progress value={part} max={1} aria-label="Progress" />
                <p className="muted" role="status">{part === 0 ? "Getting ready" : `${Math.round(part * 100)} %`}. Keep this page open.</p>
                <Button onClick={() => stop.current?.abort()}>Cancel</Button>
              </>
            ) : (
              <>
                <Button kind="primary" disabled={!!cannot || problems.length > 0 || loading || drawing.length > 0 || speaking || saving || recording !== null} onClick={() => void make()}>Make the video</Button>
                <p className="help">{missing.length ? `The voice costs about ${cents(priceOf(missing))}. The rest is free.` : "This costs nothing."} {seen > 0 && `Your computer needs about ${Math.max(5, Math.round((line.total * 0.6) / 5) * 5)} seconds or more.`}</p>
                <Button busy={saving} disabled={!dirty || drawing.length > 0} onClick={() => void runSave(async () => { await save(); toast("Saved."); })}>{dirty ? "Save" : "Saved"}</Button>
              </>
            )}
          </div>
          <p className="help">{Math.round(line.total)} of at most {LONGEST} seconds.{video.cost > 0 && ` The voice has cost ${cents(video.cost)} so far.`}</p>
        </aside>
      </div>
      {picking && <PicturePicker use={plan.scenes.find((s) => s.id === picking)?.kind === "end" ? "logo" : "scene"} onClose={() => setPicking(null)} onUse={([m]) => { setItems((old) => new Map(old).set(m!.id, m!)); edit(picking, { picture: m!.id, clip: m!.mime.startsWith("video/") ? firstCut(m!.seconds ?? 0) : undefined }); setPicking(null); }} />}
    </>
  );
}

const tenth = (n: number) => Math.round(n * 10) / 10;
/** "1:04.5" */
const exactly = (s: number) => `${Math.floor(tenth(s) / 60)}:${(tenth(s) % 60).toFixed(1).padStart(4, "0")}`;

/** Which part of a film is shown. The preview follows at once. */
function Cut({ clip, seconds, silent, spoken, waits, onChange }: { clip: Clip; seconds: number; silent: boolean; spoken: boolean; /** So long the voice speaks after the film has ended. */ waits: number; onChange: (c: Clip) => void }) {
  const end = Math.floor(seconds * 10) / 10;
  const from = (n: number) => onChange({ ...clip, from: n, length: tenth(Math.min(clip.length, Math.max(SHORTEST_CUT, end - n))) });
  return (
    <div className="cut">
      <Field label="Start at" help={`The whole video is ${showLength(seconds)} long.`}>
        {(p) => <div className="row slide"><input {...p} type="range" min={0} max={Math.max(0, tenth(end - SHORTEST_CUT))} step={0.1} value={clip.from} aria-valuetext={exactly(clip.from)} onChange={(e) => from(+e.target.value)} /><span className="muted">{exactly(clip.from)}</span></div>}
      </Field>
      <Field label="Show for">
        {(p) => <div className="row slide"><input {...p} type="range" min={SHORTEST_CUT} max={Math.max(SHORTEST_CUT, tenth(Math.min(LONGEST, end - clip.from)))} step={0.1} value={clip.length} aria-valuetext={`${clip.length.toFixed(1)} seconds`} onChange={(e) => onChange({ ...clip, length: +e.target.value })} /><span className="muted">{clip.length.toFixed(1)} s</span></div>}
      </Field>
      {silent ? <p className="help">This video has no sound.</p> : <label className="choice"><input type="checkbox" checked={clip.sound} onChange={(e) => onChange({ ...clip, sound: e.target.checked })} /> <span>With its own sound{spoken && clip.sound && <span className="help">It gets quieter while the voice speaks.</span>}</span></label>}
      {waits > 0.2 && <p className="help">The voice needs {waits.toFixed(1)} seconds more than this part. The last picture stands still for so long.</p>}
    </div>
  );
}

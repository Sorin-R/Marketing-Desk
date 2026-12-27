/** A video that the app has planned, shown where it was planned: in the chat, and in the weekly plan. One button makes the film and puts it into its post. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Post } from "../../shared/types.ts";
import { sayingTime, type Scene, timeline, type Video, videoProblems, voiceIn, voiceProblems, type VoiceSetup, withoutVoice } from "../../shared/videos.ts";
import { api, errorText } from "../api.ts";
import { cents, orderScene, useStudio } from "../pictures.tsx";
import { mediaUrl } from "../posts.tsx";
import { Link, useUnsaved } from "../router.tsx";
import { Button, Loading, Notice, useLoad, useToast } from "../ui.tsx";
import { useInNewPost } from "../uploads.tsx";
import { aimOf, whyNot } from "./make.ts";
import { Preview, usePictures } from "./preview.tsx";
import { makeWhole } from "./whole.ts";

export function PlannedVideo({ id, onPlaced }: { id: number; /** The film is in its post now. */ onPlaced?: (p: Post) => void }) {
  const { data: video, error, set } = useLoad(() => api.get<Video>(`/videos/${id}`), [id]);
  if (error) return <p className="muted">This video was deleted.</p>;
  return video ? <Planned video={video} onVideo={set} onPlaced={onPlaced} /> : <Loading error={null} />;
}

function Planned({ video: v, onVideo, onPlaced }: { video: Video; onVideo: (v: Video) => void; onPlaced?: (p: Post) => void }) {
  const { plan } = v;
  const { data: studio } = useStudio();
  const { data: voices } = useLoad(() => api.get<VoiceSetup[]>("/videos/voices"), []);
  const [part, setPart] = useState<number | null>(null);
  const [drawing, setDrawing] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [cannot, setCannot] = useState<string | null>(null);
  const [inPost, setInPost] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const toast = useToast();
  const items = useMemo(() => new Map(v.pictures.map((p) => [p.id, p])), [v.pictures]);
  const line = useMemo(() => timeline(plan, (s) => voiceIn(plan, s, v.sounds)?.seconds ?? sayingTime(s.say)), [plan, v.sounds]);
  const { pictures, clips, error } = usePictures(plan, items);
  const busy = part !== null || drawing !== "";
  useUnsaved(busy);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => { void whyNot(aimOf(plan, 30)).then(setCannot); }, [plan.frame]);

  const ready = v.file !== null && v.fresh;
  const problems = [...videoProblems(plan, line.total, (p) => items.has(p)), ...voiceProblems(plan, v.sounds)];
  const missing = plan.own ? [] : withoutVoice(plan, v.sounds);
  const setup = voices?.find((x) => x.speakers.some((s) => s.id === plan.speaker)) ?? voices?.[0];
  const voicePrice = (missing.reduce((n, s) => n + sayingTime(s.say), 0) / 60) * (setup?.perMinute ?? 0);
  const bare = plan.scenes.filter((s) => s.kind === "picture" && s.picture === null && s.idea.trim().length >= 3);
  const price = studio?.setup?.qualities.find((q) => q.id === studio.setup!.quality)?.cost ?? 0;

  const place = async () => {
    const post = await api.post<Post>(`/videos/${v.id}/post`);
    setInPost(true);
    onPlaced?.(post);
    toast("The video is in the post now. Watch it once, then approve the post as usual.");
  };
  const work = async (what: (signal: AbortSignal) => Promise<void>) => {
    setFailed(null);
    const control = new AbortController();
    stop.current = control;
    try {
      await what(control.signal);
    } catch (e) {
      if (!control.signal.aborted) setFailed(errorText(e));
    } finally {
      setPart(null);
      setDrawing("");
    }
  };
  const make = () => void work(async (signal) => {
    setPart(0);
    // It may have been changed on its own page, or by the assistant, since this card was drawn.
    const now = await api.get<Video>(`/videos/${v.id}`);
    onVideo(now);
    const done = now.file && now.fresh ? now : await makeWhole(now, { onVideo, progress: setPart, stop: signal });
    if (done.post) await place();
    else toast("Your video is ready.");
  });
  const draw = () => void work(async (signal) => {
    for (const [i, s] of bare.entries()) {
      setDrawing(`Making picture ${i + 1} of ${bare.length}. Each can take two minutes`);
      const p = await orderScene(s.idea, plan.frame);
      const now = await api.get<Video>(`/videos/${v.id}`);
      onVideo(await api.put<Video>(`/videos/${v.id}`, { title: now.title, plan: { ...now.plan, scenes: now.plan.scenes.map((x): Scene => (x.id === s.id && x.picture === null ? { ...x, picture: p.id } : x)) } }));
      signal.throwIfAborted();
    }
  });

  return (
    <div className="card planned-video">
      <div className="planned-see">
        {ready ? <video key={v.file!.id} src={mediaUrl(v.file!)} controls preload="metadata" aria-label={v.title} /> : <Preview video={v.id} plan={plan} sounds={v.sounds} line={line} pictures={pictures} clips={clips} show={null} />}
      </div>
      <div className="stack">
        <h3>{v.title}</h3>
        <p className="muted">{ready ? "The video is ready" : "A video is planned"}: {plan.scenes.length} {plan.scenes.length === 1 ? "scene" : "scenes"}, about {Math.round(line.total)} seconds{plan.voice ? ", with a voice" : ""}{plan.music ? ", with music" : ""}.{!ready && " Press Play to see how it will look."}</p>
        <details>
          <summary>The words in it</summary>
          <ol className="planned-words">{plan.scenes.map((s) => <li key={s.id}>{[s.text, s.small].map((t) => t.trim()).filter(Boolean).join(" · ") || "Only the picture"}{plan.voice && s.say.trim() && <span className="muted"> “{s.say.trim()}”</span>}</li>)}</ol>
        </details>
        {!ready && bare.length > 0 && !busy && <p className="muted">{bare.length === 1 ? "One scene has" : `${bare.length} scenes have`} no picture. There, the words stand alone on your colour.{studio?.setup && <> <button type="button" className="link" onClick={draw}>Make {bare.length === 1 ? "a picture" : `${bare.length} pictures`} for about {cents(price * bare.length)}</button></>}</p>}
        {!ready && (cannot ? <Notice kind="warn">{cannot}</Notice> : problems.length > 0 && <Notice kind="warn"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>)}
        {failed ? <Notice kind="bad" title="That did not work">{failed}</Notice> : error && <Notice kind="bad" title="One of its pictures or videos cannot be shown">{error} Press Open and change to choose another one.</Notice>}
        {part !== null ? (
          <div className="actions start"><progress value={part} max={1} aria-label="Progress" /><span className="muted" role="status">{part === 0 ? "Getting ready" : `${Math.round(part * 100)} %`}. Keep this page open.</span><Button onClick={() => stop.current?.abort()}>Cancel</Button></div>
        ) : drawing ? <p className="muted" role="status"><span className="spinner" aria-hidden /> {drawing}. Keep this page open.</p> : (
          <div className="actions start">
            {!ready && <Button kind="primary" disabled={!!cannot || problems.length > 0} onClick={make}>{v.post ? "Make the video and put it in the post" : "Make the video"}</Button>}
            {ready && v.post && !inPost && v.posts === 0 && <Button kind="primary" onClick={() => void work(place)}>Put it in the post</Button>}
            {ready && !v.post && <Button kind="primary" onClick={() => useInNewPost(v.file!, v.title)}>Use in a new post</Button>}
            <Link to={`/videos/${v.id}`} className="button normal">Open and change</Link>
          </div>
        )}
        {!ready && !busy && <p className="help">{missing.length ? `The voice costs about ${cents(voicePrice)}. The rest is free.` : "This costs nothing."} Your computer makes the film. {v.post ? "Until you press the button, the post goes out without it." : "Nothing is published before you approve a post with it."}</p>}
      </div>
    </div>
  );
}

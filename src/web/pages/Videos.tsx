import { useState } from "react";
import type { FilmCard, SpokenFilm } from "../../shared/said.ts";
import type { MediaItem, Upload } from "../../shared/types.ts";
import type { Scene, Video, VideoCard, VoiceSetup } from "../../shared/videos.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { EditButton, EditHere } from "../editor.tsx";
import { showMoment } from "../format.ts";
import { MediaThumb, mediaUrl } from "../posts.tsx";
import { go, Link } from "../router.tsx";
import { AiVideos } from "../shots.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, useAction, useLoad, useToast } from "../ui.tsx";
import { FILMS, PicturePicker, showLength, UploadButton, UploadHere, Uploads, useInNewPost } from "../uploads.tsx";
import { keepOpen, openFile } from "../video/cut.ts";

export const LENGTHS = [{ scenes: 3, name: "Short, about 15 seconds" }, { scenes: 5, name: "Medium, about 25 seconds" }, { scenes: 8, name: "Long, about 40 seconds" }];

export function Videos() {
  const { connections } = useApp();
  const { data, error, reload } = useLoad(() => api.get<{ videos: VideoCard[]; clips: Upload[] }>("/videos"), []);
  const { data: voices } = useLoad(() => api.get<VoiceSetup[]>("/videos/voices"), []);
  // Also from the page Competitors.
  const [idea, setIdea] = useState(() => (history.state as { idea?: string } | null)?.idea ?? "");
  const [length, setLength] = useState(LENGTHS[0]!.scenes);
  const [voice, setVoice] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;

  const plan = () => void run(async () => {
    const r = await api.post<{ title: string; scenes: Scene[] }>("/videos/suggest", { idea, post: null, pictures: [], scenes: length, voice });
    const v = await api.post<Video>("/videos", { title: r.title });
    await api.put(`/videos/${v.id}`, { title: r.title, plan: { ...v.plan, voice, scenes: r.scenes } });
    go(`/videos/${v.id}`);
  });
  const start = (pictures: MediaItem[]) => void run(async () => {
    const v = await api.post<Video>("/videos", { pictures: pictures.map((p) => p.id) });
    go(`/videos/${v.id}`);
  });
  return (
    <>
      <div className="page-head"><Title help="video">Videos</Title><div className="actions start"><EditHere kind="videos" onChanged={() => void reload()} /><UploadHere kind="videos" onChanged={reload} /></div></div>
      <p>Short videos from your pictures and your own videos, with a few words and a voice if you want one. They suit TikTok, reels on Instagram and Facebook, YouTube, LinkedIn and more. To post a video that is finished already, press “Upload videos”, then “Use in a new post”.</p>
      <section className="card ai" aria-labelledby="start">
        <h2 id="start">Start a video</h2>
        {connections.length > 0 ? (
          <form onSubmit={(e) => { e.preventDefault(); plan(); }}>
            <Field label="What is the video about?" help="The AI plans the scenes and chooses from your pictures and videos. You can change everything afterwards.">
              {(p) => <textarea {...p} rows={Math.min(8, Math.max(2, Math.ceil(idea.length / 90)))} maxLength={4000} value={idea} disabled={busy} onChange={(e) => setIdea(e.target.value)} placeholder="Three reasons to try our winter soups" />}
            </Field>
            <div className="row bottom">
              <Field label="Length">{(p) => <select {...p} value={length} disabled={busy} onChange={(e) => setLength(+e.target.value)}>{LENGTHS.map((l) => <option key={l.scenes} value={l.scenes}>{l.name}</option>)}</select>}</Field>
              {!!voices?.length && <label className="choice"><input type="checkbox" checked={voice} disabled={busy} onChange={(e) => setVoice(e.target.checked)} /> With a voice</label>}
            </div>
            <div className="actions start">
              <Button kind="primary" type="submit" busy={busy} disabled={idea.trim().length < 3}>{busy ? "Planning" : "Plan it with AI"}</Button>
              <Button disabled={busy} onClick={() => setPicking(true)}>Start with my pictures or videos</Button>
            </div>
          </form>
        ) : (
          <>
            <p>Choose your pictures or videos and write the words yourself. With an AI model in <Link to="/settings">Settings</Link>, the app can also plan the video for you.</p>
            <div className="actions start"><Button kind="primary" busy={busy} onClick={() => setPicking(true)}>Start with my pictures or videos</Button></div>
          </>
        )}
        <p className="help">For a post that you have already, open the post and press “Make a video”.</p>
      </section>
      <AiVideos clips={data.clips} onChanged={() => void reload()} />
      <LongVideos />
      <section aria-labelledby="mine">
        <h2 id="mine">Your videos</h2>
        {!data.videos.length && <p className="muted">Videos you make appear here. Nothing is published until you put a video in a post and approve it.</p>}
        <div className="gallery films">{data.videos.map((v) => <Card key={v.id} video={v} onChanged={() => void reload()} />)}</div>
      </section>
      <Uploads kind="videos" items={data.clips.filter((c) => !c.shot)} onChanged={() => void reload()} />
      {picking && <PicturePicker use="scenes" onClose={() => setPicking(false)} onUse={(list) => { setPicking(false); start(list); }} />}
    </>
  );
}

/** Long videos that become short ones. They can stay on the owner's computer. */
function LongVideos() {
  const { data } = useLoad(() => api.get<{ films: FilmCard[] }>("/films"), []);
  const [busy, run] = useAction();
  const choose = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void run(async () => {
      const clip = await openFile(file);
      const film = await api.post<SpokenFilm>("/films", { name: file.name, size: file.size, seconds: clip.film.seconds });
      keepOpen(film.id, clip);
      go(`/videos/films/${film.id}`);
    });
  };
  return (
    <section className="card" aria-labelledby="long">
      <h2 id="long">Short clips from a long video</h2>
      <p>For a talk, an interview or a recording of a meeting. An AI writes down what is said and suggests the best parts. You choose, and your computer cuts them, with subtitles if you like. The long video stays on your computer.</p>
      <div className="actions start"><UploadButton many={false} busy={busy} step="Opening" accept={FILMS} onFiles={choose}>Choose a long video</UploadButton></div>
      {!!data?.films.length && (
        <ul className="film-list">
          {data.films.map((f) => (
            <li key={f.id}>
              <Link to={`/videos/films/${f.id}`}>{f.name}</Link>
              <span className="muted">{showLength(f.seconds)}, {!f.ready ? (f.heard > 0 ? "partly written down" : "not written down yet") : !f.clips ? "written down" : `${f.clips} ${f.clips === 1 ? "clip" : "clips"}${f.made ? `, ${f.made} made` : ""}`}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Card({ video: v, onChanged }: { video: VideoCard; onChanged: () => void }) {
  const [busy, run] = useAction();
  const toast = useToast();
  return (
    <article className="card film-card">
      {v.file ? <video src={mediaUrl(v.file)} controls preload="metadata" aria-label={v.title} /> : v.cover ? <MediaThumb item={v.cover} /> : <div className="no-film" aria-hidden />}
      <div className="stack">
        <h3><Link to={`/videos/${v.id}`}>{v.title}</Link></h3>
        <p>{!v.file ? <Badge tone="plain">Not made yet</Badge> : v.fresh ? <Badge tone="good">Ready</Badge> : <Badge tone="warn">Changed since it was made</Badge>}</p>
        <p className="muted">{showMoment(v.updatedAt)}, {v.scenes} {v.scenes === 1 ? "scene" : "scenes"}{v.posts > 0 && `, in ${v.posts} ${v.posts === 1 ? "post" : "posts"}`}</p>
        <div className="actions start">
          <Button onClick={() => go(`/videos/${v.id}`)}>Open</Button>
          {v.file && v.fresh && <Button kind="primary" onClick={() => useInNewPost(v.file!, v.title)}>Use in a new post</Button>}
          {v.file && v.fresh && <EditButton item={v.file} onSaved={onChanged} />}
          <ConfirmButton busy={busy} question={`Delete “${v.title}”${v.posts ? "? The finished video stays in the posts that have it" : " with its finished video"}. This cannot be undone.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/videos/${v.id}`); toast("Deleted."); onChanged(); })}>Delete</ConfirmButton>
        </div>
      </div>
    </article>
  );
}

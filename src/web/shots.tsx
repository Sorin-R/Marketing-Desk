/** The page Videos: a video that an AI makes from words, or from one photo. */
import { useEffect, useRef, useState } from "react";
import type { Shot, ShotModel, ShotShape, ShotView } from "../shared/shots.ts";
import type { MediaItem, Upload } from "../shared/types.ts";
import { api, errorText } from "./api.ts";
import { showMoment } from "./format.ts";
import { cents } from "./pictures.tsx";
import { MediaThumb } from "./posts.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Notice, Segments, useAction, useLoad, useToast } from "./ui.tsx";
import { PicturePicker, UploadCard } from "./uploads.tsx";

const SHAPES = [["story", "Upright, for reels"], ["wide", "Wide, for YouTube"]] as const;
const near = (list: number[], wish: number) => list.reduce((a, b) => (Math.abs(b - wish) < Math.abs(a - wish) ? b : a));

export function AiVideos({ clips, onChanged }: { clips: Upload[]; onChanged: () => void }) {
  const { data, error, reload, set } = useLoad(() => api.get<ShotView>("/shots"), []);
  const [again, setAgain] = useState<Shot | null>(null);
  const toast = useToast();
  const latest = useRef(data);
  latest.current = data;
  const making = !!data?.shots.some((s) => s.state === "making");
  useEffect(() => {
    if (!making) return;
    const timer = setInterval(() => void api.get<Shot[]>("/shots/list").then((shots) => {
      const before = latest.current;
      if (!before) return;
      const done = shots.filter((s) => s.state !== "making" && before.shots.some((b) => b.id === s.id && b.state === "making"));
      set({ ...before, shots });
      if (!done.length) return;
      onChanged();
      void reload();
      toast(done.some((s) => s.state === "ready") ? "Your new video is ready. It is below, under “Videos made with AI”." : "A video could not be made. The reason is below.", !done.some((s) => s.state === "ready"));
    }, () => undefined), 5_000);
    return () => clearInterval(timer);
  }, [making]);
  if (!data) return error ? <Loading error={error} /> : null;
  return (
    <>
      <section className="card ai" aria-labelledby="ai-video">
        <h2 id="ai-video" className="jump">Make a video with AI</h2>
        <p>Describe a scene, or bring one of your photos to life. The AI films it for you.</p>
        {data.problem ? <Notice kind="bad">{data.problem} <Link to="/settings">Open Settings</Link></Notice>
          : !data.setup ? <Notice title="This needs an AI that makes videos">Google Gemini, OpenRouter and Higgsfield can do it. <Link to="/settings">Add one in Settings</Link>, under AI models.</Notice>
          : <Maker key={again?.id ?? 0} view={data} model={data.setup.model} start={again} onOrdered={() => void reload().then(() => setTimeout(() => document.getElementById("ai-videos")?.scrollIntoView({ block: "start" }), 80))} />}
      </section>
      {data.shots.length > 0 && (
        <section aria-labelledby="ai-videos">
          <h2 id="ai-videos" className="jump">Videos made with AI</h2>
          <p className="muted">Look at each one before you use it. An AI can get hands, letters and products wrong. Networks that ask are told that it was made by an AI.</p>
          <div className="gallery films">{data.shots.map((s) => {
            const clip = clips.find((c) => c.id === s.media);
            if (clip) return <UploadCard key={s.id} item={clip} note={`${s.model}, ${s.size}, ${cents(s.cost)}`} onChanged={() => { onChanged(); void reload(); }} />;
            return <Waiting key={s.id} shot={s} onAgain={() => { setAgain(s); document.getElementById("ai-video")?.scrollIntoView({ block: "start" }); }} onChanged={() => void reload()} />;
          })}</div>
        </section>
      )}
    </>
  );
}

function Maker({ view, model, start, onOrdered }: { view: ShotView; model: ShotModel; start: Shot | null; onOrdered: () => void }) {
  const [idea, setIdea] = useState(start?.idea ?? "");
  const [photo, setPhoto] = useState<MediaItem | null>(null);
  const [picking, setPicking] = useState(false);
  const [wantShape, setShape] = useState<ShotShape>(start?.shape ?? "story");
  const [wantSeconds, setSeconds] = useState(start?.seconds ?? 5);
  const [wantSize, setSize] = useState(start?.size ?? "720p");
  const [price, setPrice] = useState<{ of: string; usd: number } | { of: string; error: string } | null>(null);
  const [turn, setTurn] = useState(0);
  const [busy, run] = useAction();
  const toast = useToast();
  const shape = model.shapes.includes(wantShape) ? wantShape : model.shapes[0]!;
  const seconds = near(model.lengths, wantSeconds);
  const size = model.sizes.includes(wantSize) ? wantSize : model.sizes[Math.min(1, model.sizes.length - 1)]!;
  const order = { shape, seconds, size, photo: photo?.id ?? null };
  const key = JSON.stringify([view.setup!.connectionId, model.id, order, turn]);
  useEffect(() => {
    let gone = false;
    const timer = setTimeout(() => void api.post<{ price: number }>("/shots/price", order).then((r) => !gone && setPrice({ of: key, usd: r.price }), (e: unknown) => !gone && setPrice({ of: key, error: errorText(e) })), 250);
    return () => { gone = true; clearTimeout(timer); };
  }, [key]);
  const now = price?.of === key ? price : null, usd = now && "usd" in now ? now.usd : null;
  const left = view.limit === null ? null : Math.max(0, view.limit - view.spent);
  const over = usd !== null && left !== null && usd > left + 1e-9;
  const send = () => void run(async () => {
    try {
      await api.post("/shots", { ...order, idea, price: usd });
      toast("Your video is being made. This takes some minutes. You can leave this page.");
      setIdea("");
      setPhoto(null);
      onOrdered();
    } finally {
      // The price may be another one now.
      setTurn((n) => n + 1);
    }
  });
  const child = view.setup!.provider === "gemini" || model.id.startsWith("google/");
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (usd !== null && !over) send(); }}>
      <Field label="What happens in the video?" help={photo ? "Say what moves, and how the camera moves." : "Name the subject, the place, the light, and what moves."}>
        {(p) => <textarea {...p} rows={3} maxLength={4000} value={idea} disabled={busy} onChange={(e) => setIdea(e.target.value)} placeholder={photo ? "Steam rises from the bowl. The camera moves slowly closer." : "A cook ladles pumpkin soup into a white bowl. Steam rises. Warm evening light, slow camera."} />}
      </Field>
      {model.photo && (photo ? (
        <div className="row shot-photo"><MediaThumb item={photo} /><div className="actions start"><Button disabled={busy} onClick={() => setPicking(true)}>Another photo</Button><Button disabled={busy} onClick={() => setPhoto(null)}>No photo</Button></div></div>
      ) : <div className="actions start"><Button disabled={busy} onClick={() => setPicking(true)}>Bring a photo to life</Button></div>)}
      {photo && child && <p className="help">In the United Kingdom, Switzerland and the EU, Google takes no photos with children. It also refuses photos of well-known people.</p>}
      <Segments label="Shape" value={shape} options={SHAPES.filter(([id]) => model.shapes.includes(id))} onChange={setShape} />
      {photo && model.followsPhoto && <p className="help">With this model, the video gets the shape of your photo.</p>}
      <div className="form-grid">
        <Field label="Length">{(p) => <select {...p} value={seconds} disabled={busy} onChange={(e) => setSeconds(+e.target.value)}>{model.lengths.map((n) => <option key={n} value={n}>{n} seconds</option>)}</select>}</Field>
        <Field label="Quality" help={`${model.name}${model.sound ? ", with sound" : model.sound === false ? ", without sound" : ""}`}>{(p) => <select {...p} value={size} disabled={busy} onChange={(e) => setSize(e.target.value)}>{model.sizes.map((s) => <option key={s} value={s}>{s}</option>)}</select>}</Field>
      </div>
      {now && "error" in now && <Notice kind="bad">{now.error}</Notice>}
      {over && <Notice kind="warn">This costs more than what is left of your monthly limit for videos. Choose a shorter one, or change the limit in <Link to="/settings">Settings</Link>, under Videos.</Notice>}
      <div className="actions start">
        <Button kind="primary" type="submit" busy={busy} disabled={idea.trim().length < 3 || usd === null || over}>{busy ? "Ordering" : usd === null ? "Make the video" : `Make it for about ${cents(usd)}`}</Button>
        <span className="muted" aria-live="polite">{!now ? "Asking for the price…" : left !== null && `${cents(left)} left this month.`}</span>
      </div>
      {picking && <PicturePicker use="photo-alive" onClose={() => setPicking(false)} onUse={([m]) => { setPicking(false); if (m) setPhoto(m); }} />}
    </form>
  );
}

function Waiting({ shot: s, onAgain, onChanged }: { shot: Shot; onAgain: () => void; onChanged: () => void }) {
  const [busy, run] = useAction();
  return (
    <article className="card film-card">
      <div className="no-film" aria-hidden />
      <div className="stack">
        <p>{s.state === "making" ? <Badge tone="info">Being made</Badge> : s.state === "failed" ? <Badge tone="bad">Not made</Badge> : <Badge tone="warn">Please check</Badge>}</p>
        <p>{s.idea}</p>
        <p className="muted">{showMoment(s.at)}, {s.model}, {s.seconds} seconds, {s.size}{s.state !== "failed" && `, about ${cents(s.cost)}`}</p>
        {s.state === "making" && <p className="help"><span className="spinner" aria-hidden /> This takes some minutes. You can leave this page.{s.error && ` Last answer: ${s.error}`}</p>}
        {s.error && s.state !== "making" && <Notice kind={s.state === "failed" ? "bad" : "warn"}>{s.error}{s.state === "failed" && " You paid nothing for it, as far as the service says."}</Notice>}
        {s.state !== "making" && (
          <div className="actions start">
            <Button disabled={busy} onClick={onAgain}>Use the words again</Button>
            <ConfirmButton busy={busy} question="Remove this from the list?" confirm="Remove" onConfirm={() => void run(async () => { await api.delete(`/shots/${s.id}`); onChanged(); })}>Remove</ConfirmButton>
          </div>
        )}
      </div>
    </article>
  );
}

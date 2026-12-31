import { useEffect, useRef, useState } from "react";
import { type Shape, shape, SHAPES, shapeOf } from "../../shared/pictures.ts";
import type { Picture, PictureSetup, Upload } from "../../shared/types.ts";
import { api } from "../api.ts";
import { EditButton, EditHere } from "../editor.tsx";
import { showMoment } from "../format.ts";
import { cents, NeedsPictureAi, orderShapes, PictureMaker, PictureSet, useStudio } from "../pictures.tsx";
import { Title } from "../title.tsx";
import { Button, ConfirmButton, Dialog, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { UploadHere, Uploads, useInNewPost } from "../uploads.tsx";

export function Pictures() {
  const { data: studio, error: studioError } = useStudio();
  const { data, error, reload } = useLoad(() => api.get<{ pictures: Picture[]; photos: Upload[]; making: number }>("/pictures"), []);
  const [change, setChange] = useState<Picture | null>(null);
  const [mine, setMine] = useState(false);
  const top = useRef<HTMLElement>(null);
  const gallery = useRef<HTMLElement>(null);
  // An order from before, or from a post, may still be under way.
  const waiting = !!data?.making;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  if (!data || !studio) return <Loading error={error ?? studioError} />;
  const started = () => setMine(true);
  const arrived = (p?: Picture) => {
    setMine(false);
    // The form is long, so the first result is brought into view.
    void reload().then(() => p && !p.versions.length && gallery.current?.scrollIntoView({ block: "start" }));
  };
  return (
    <>
      <div className="page-head"><Title help="picture">Pictures</Title><div className="actions start"><EditHere kind="photos" onChanged={() => void reload()} /><UploadHere kind="photos" onChanged={reload} /></div></div>
      {!studio.setup ? <NeedsPictureAi /> : (
        <section className="card ai" aria-labelledby="make" ref={top}>
          <div className="row between"><h2 id="make">{change ? "Change a picture" : "Make a picture"}</h2>{change && <Button kind="quiet" onClick={() => setChange(null)}>Start a new one instead</Button>}</div>
          <PictureMaker key={change?.id ?? "new"} setup={studio.setup} change={change} onStart={started} onPicture={arrived} onDone={() => arrived()} />
        </section>
      )}
      <section aria-labelledby="gallery" ref={gallery}>
        <h2 id="gallery">Pictures made here</h2>
        {waiting && !mine && <p className="muted" role="status"><span className="spinner" aria-hidden /> A picture is being made. It appears here when it is ready.</p>}
        {!data.pictures.length && !waiting && <p className="muted">Pictures you make appear here. You can use each one in as many posts as you like.</p>}
        <div className="gallery">
          {data.pictures.map((p) => <PictureCard key={p.id} picture={p} setup={studio.setup} onChanged={() => void reload()} onChange={() => { setChange(p); top.current?.scrollIntoView({ block: "start" }); }} />)}
        </div>
        {data.pictures.length > 0 && <p className="help">Some networks want realistic AI pictures to be marked. When you post there by hand, look for a switch such as “AI-generated”.</p>}
      </section>
      <Uploads kind="photos" items={data.photos} onChanged={() => void reload()} />
    </>
  );
}

function PictureCard({ picture: p, setup, onChanged, onChange }: { picture: Picture; setup: PictureSetup | null; onChanged: () => void; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [busy, run] = useAction();
  const toast = useToast();
  const have = [p, ...p.versions].map(shapeOf);
  const rest = SHAPES.filter((s) => !have.includes(s.id));
  const use = () => {
    useInNewPost(p);
    toast("The picture is in the new post, below the text.");
  };
  return (
    <article className="card picture-card">
      <PictureSet item={p} save />
      <p className="clamp post-text">{p.idea}</p>
      <p className="muted">{showMoment(p.createdAt)}{p.cost > 0 && `, ${cents(p.cost)}`}{p.posts > 0 && `, in ${p.posts} ${p.posts === 1 ? "post" : "posts"}`}</p>
      <div className="actions start">
        <Button kind="primary" onClick={use}>Use in a new post</Button>
        <EditButton item={p} onSaved={onChanged} />
        {setup && <Button onClick={onChange}>Change with AI</Button>}
        {setup && rest.length > 0 && <Button onClick={() => setAdding(true)}>Other shapes</Button>}
        <ConfirmButton busy={busy} disabled={p.posts > 0} question={`Delete this picture${p.versions.length ? " with all its shapes" : ""}? This cannot be undone.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/pictures/${p.id}`); onChanged(); })}>Delete</ConfirmButton>
      </div>
      {adding && setup && <MoreShapes picture={p} setup={setup} rest={rest.map((s) => s.id)} onClose={() => { setAdding(false); onChanged(); }} />}
    </article>
  );
}

function MoreShapes({ picture, setup, rest, onClose }: { picture: Picture; setup: PictureSetup; rest: Shape[]; onClose: () => void }) {
  const [chosen, setChosen] = useState<Shape[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useAction();
  const toast = useToast();
  const cost = setup.qualities.find((q) => q.id === setup.quality)!.cost;
  const make = () => run(async () => {
    setError(null);
    const problem = await orderShapes(picture.id, chosen, () => undefined);
    if (problem) return setError(problem);
    toast("The new shapes are ready.");
    onClose();
  });
  return (
    <Dialog title="Other shapes" onClose={onClose}>
      <p>The AI makes the same picture again in another shape. When you use the picture in a post, each network gets the shape that suits it.</p>
      <div>{rest.map((s) => <label key={s} className="choice"><input type="checkbox" disabled={busy} checked={chosen.includes(s)} onChange={() => setChosen((c) => (c.includes(s) ? c.filter((x) => x !== s) : [...c, s]))} /> <span>{shape(s).name} <span className="muted">{shape(s).ratio}</span></span></label>)}</div>
      {error && <Notice kind="bad">{error}</Notice>}
      <div className="actions"><span className="muted" role="status">{busy ? "This can take up to two minutes." : chosen.length > 0 && `About ${cents(cost * chosen.length)}`}</span><Button kind="primary" busy={busy} disabled={!chosen.length} onClick={() => void make()}>{busy ? "Making" : "Make"}</Button></div>
    </Dialog>
  );
}

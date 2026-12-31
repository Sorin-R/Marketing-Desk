import { useEffect, useRef, useState } from "react";
import { fits, FITS, type Look, LOOKS, missingShapes, networkOf, pictureFor, type Quality, QUALITY_NAME, type Shape, shape, SHAPES, shapeOf, shapesFor, suggestShapes } from "../shared/pictures.ts";
import type { Brain, MediaItem, Picture, PictureEvent, PictureSetup } from "../shared/types.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { MediaThumb, mediaUrl } from "./posts.tsx";
import { Link } from "./router.tsx";
import { Button, Dialog, Field, Loading, Notice, useAction, useLoad } from "./ui.tsx";
import { drawInto, loadPicture } from "./video/draw.ts";

export interface StudioState {
  setup: PictureSetup | null;
  connections: { id: number; label: string; provider: string }[];
}
export const useStudio = () => useLoad(() => api.get<StudioState>("/pictures/setup"), []);
export const cents = (usd: number) => new Intl.NumberFormat(navigator.language, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: usd < 0.01 ? 3 : 2 }).format(usd);

/** Waits for all shapes of one order. Every picture is handed over as soon as it is ready. */
async function order(path: string, body: unknown, onPicture: (p: Picture) => void): Promise<string | null> {
  let problem: string | null = null;
  await api.stream<PictureEvent>(path, body, (e) => {
    if (e.type === "picture") onPicture(e.picture);
    if (e.type === "error") problem = e.text;
  });
  return problem;
}

/** One new picture for a scene of a video. */
export const orderScene = async (idea: string, of: Shape): Promise<Picture> => {
  let made: Picture | null = null;
  const problem = await order("/pictures", { idea, words: "", look: "photo", brand: true, shapes: [of], sources: [], change: null }, (p) => (made = p));
  if (!made) throw new Error(problem ?? "The picture could not be made.");
  return made;
};
export const orderShapes = (id: number, shapes: Shape[], onPicture: (p: Picture) => void) => order(`/pictures/${id}/shapes`, { shapes }, onPicture);

const USED_FOR: Record<Shape, string> = {
  square: "LinkedIn, and suits almost every network", portrait: "Instagram, Facebook, Threads", tall: "Pinterest", story: "TikTok, Snapchat, stories and status", wide: "X, YouTube, blogs, email",
};
export function NeedsPictureAi() {
  return <Notice title="Pictures need an AI from OpenAI or Google Gemini">The key you use for text works for pictures too. <Link to="/settings">Add one in Settings</Link></Notice>;
}

const ShapeIcon = ({ of }: { of: Shape }) => <span className="shape-icon" aria-hidden><i style={{ aspectRatio: `${shape(of).width} / ${shape(of).height}`, [shape(of).width >= shape(of).height ? "width" : "height"]: "100%" }} /></span>;

/** All shapes of one picture, side by side at the same height. */
export function PictureSet({ item, save }: { item: MediaItem; save?: boolean }) {
  const all = [item, ...item.versions];
  return (
    <div className="picture-set">
      {all.map((m) => (
        <figure key={m.id}>
          <img src={mediaUrl(m)} alt={m.alt || m.name} loading="lazy" style={m.width && m.height ? { aspectRatio: `${m.width} / ${m.height}` } : undefined} />
          {(all.length > 1 || save) && <figcaption>{all.length > 1 && <span>{shape(shapeOf(m)).name}</span>} {save && <a href={`${mediaUrl(m)}?download`} download={m.name}>Save</a>}</figcaption>}
        </figure>
      ))}
    </div>
  );
}

/**
 * Cuts a picture so that strict networks take it, and saves it as a JPG. A small overhang is cut off.
 * When more would be lost, the whole picture stays and a soft copy of it fills the sides.
 */
export async function fitPicture(item: MediaItem, networks: string[]): Promise<MediaItem> {
  const rules = networks.flatMap((n) => FITS[n]?.ratio ?? []);
  const img = new Image();
  await new Promise((done, failed) => {
    img.onload = done;
    img.onerror = () => failed(new Error(`${item.name} could not be opened.`));
    img.src = mediaUrl(item);
  });
  const { naturalWidth: w, naturalHeight: h } = img;
  const ratio = rules.length ? Math.min(1.91, Math.max(0.8, w / h)) : w / h;
  const kept = Math.min(ratio / (w / h), w / h / ratio);
  let width = Math.min(1440, kept > 0.84 ? Math.min(w, h * ratio) : Math.max(w, h * ratio));
  let height = width / ratio;
  if (height > 1800) [width, height] = [1800 * ratio, 1800];
  const canvas = document.createElement("canvas");
  // Rounded towards the allowed side, so that a pixel does not decide.
  canvas.width = ratio < 1 ? Math.ceil(width) : Math.floor(width);
  canvas.height = ratio < 1 ? Math.floor(height) : Math.ceil(height);
  const c = canvas.getContext("2d")!;
  c.imageSmoothingQuality = "high";
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  const draw = (from: CanvasImageSource, fw: number, fh: number, scale: number) => c.drawImage(from, (canvas.width - fw * scale) / 2, (canvas.height - fh * scale) / 2, fw * scale, fh * scale);
  const cover = Math.max(canvas.width / w, canvas.height / h);
  if (kept > 0.84) draw(img, w, h, cover);
  else {
    // Very small and then large again: a blur that every browser can do.
    const tiny = document.createElement("canvas");
    tiny.width = Math.max(4, Math.round((24 * w) / Math.max(w, h)));
    tiny.height = Math.max(4, Math.round((24 * h) / Math.max(w, h)));
    tiny.getContext("2d")!.drawImage(img, 0, 0, tiny.width, tiny.height);
    draw(tiny, tiny.width, tiny.height, Math.max(canvas.width / tiny.width, canvas.height / tiny.height));
    draw(img, w, h, Math.min(canvas.width / w, canvas.height / h));
  }
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
  if (!blob) throw new Error("The picture could not be saved.");
  const form = new FormData();
  form.set("file", blob, "fitted.jpg");
  return api.post<MediaItem>(`/media/${item.id}/fit`, form);
}

/** The same picture in another shape, free of charge. Nothing is cut off: a soft copy of it fills the space that is left. */
export async function fitShape(item: MediaItem, to: Shape): Promise<MediaItem> {
  const ready = await loadPicture(item);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = to === "story" ? [1080, 1920] : [shape(to).width, shape(to).height];
  drawInto(canvas.getContext("2d")!, ready, "whole");
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
  if (!blob) throw new Error("The picture could not be saved.");
  const form = new FormData();
  form.set("file", blob, "fitted.jpg");
  return api.post<MediaItem>(`/media/${item.id}/fit`, form);
}

/** A story or a reel is a place of its own on some networks. */
const useSpotName = () => {
  const { networkById } = useApp();
  return (spot: string) => { const n = networkOf(spot); return (networkById.get(n)?.name ?? n) + (spot === n ? "" : spot.endsWith("-reel") ? " reel" : " story"); };
};

/** Networks that would refuse this picture in every shape it has. A moving GIF would stop moving, so it is left alone. */
export const refuse = (networks: string[], item: MediaItem) => (item.mime.startsWith("image/") && item.mime !== "image/gif" ? networks.filter((n) => !fits(n, pictureFor(n, item))) : []);

export function FitPicture({ item, networks, onChange }: { item: MediaItem; networks: string[]; onChange: (p: MediaItem) => void }) {
  const name = useSpotName();
  const [busy, run] = useAction();
  const strict = refuse(networks, item);
  if (!strict.length) return null;
  return <p className="help">{strict.map(name).join(" and ")} would refuse this picture as it is. <button type="button" className="link" disabled={busy} onClick={() => void run(async () => onChange(await fitPicture(item, strict)))}>{busy ? "Working…" : "Make it fit"}</button></p>;
}

/** Says which shape goes where, and offers to make one that is missing. */
export function ShapesInPost({ item, networks, setup, onChange }: { item: MediaItem; networks: string[]; setup: PictureSetup | null; onChange: (p: MediaItem) => void }) {
  const name = useSpotName();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!item.mime.startsWith("image/") || item.mime === "image/gif" || !networks.length) return null;
  const missing = missingShapes(networks, item);
  const unhappy = networks.filter((n) => shapesFor(n).some((s) => missing.includes(s)) && missingShapes([n], item).length);
  const groups = Map.groupBy(networks, (n) => pictureFor(n, item).id);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      setError(await orderShapes(item.id, missing, onChange));
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  const cost = setup?.qualities.find((q) => q.id === setup.quality)?.cost;
  return (
    <div className="shapes-in-post">
      {item.versions.length > 0 && <ul>{[...groups].map(([id, list]) => { const m = [item, ...item.versions].find((x) => x.id === id)!; return <li key={id}><MediaThumb item={m} /><span>{shape(shapeOf(m)).name}{m.mime === item.mime ? "" : ` (${m.mime.split("/")[1] === "jpeg" ? "JPG" : m.mime.split("/")[1]!.toUpperCase()})`} for {list.map(name).join(", ")}</span></li>; })}</ul>}
      {missing.length > 0 && (
        <p className="help">{unhappy.map(name).join(", ")} {unhappy.length === 1 ? "shows" : "show"} another shape better: {missing.map((s) => shape(s).name.toLowerCase()).join(", ")}.{" "}
          {setup && (busy ? <><span className="spinner" aria-hidden /> Making it. This can take up to two minutes.</> : <button type="button" className="link" onClick={() => void make()}>Make it{cost !== undefined && ` for about ${cents(cost * missing.length)}`}</button>)}
        </p>
      )}
      {error && <Notice kind="bad">{error}</Notice>}
    </div>
  );
}

/** The form that orders a picture. It works on its own page and inside a post. */
export function PictureMaker({ setup, networks = [], wanted, post, change, onStart, onPicture, onDone }: {
  setup: PictureSetup; networks?: string[]; /** Shapes that are needed, when it is not for networks. */ wanted?: Shape[]; post?: { title: string; text: string }; change?: MediaItem | null;
  onStart?: () => void; onPicture: (p: Picture) => void; onDone?: () => void;
}) {
  const { networkById, connections } = useApp();
  const { data: brain } = useLoad(() => api.get<Brain>("/brain"), []);
  const [idea, setIdea] = useState("");
  const [words, setWords] = useState("");
  // The AI describes its own idea. When the owner changes the idea, that description may no longer be true.
  const [proposal, setProposal] = useState({ idea: "", words: "", shows: "" });
  const [look, setLook] = useState<Look>("auto");
  // A change keeps the colours as they are, unless the owner asks for the brand colours.
  const [brand, setBrand] = useState(!change);
  const [chosen, setChosen] = useState<Shape[] | null>(null);
  const [quality, setQuality] = useState<Quality>(setup.quality);
  const [sources, setSources] = useState<MediaItem[]>([]);
  const [uploading, runUpload] = useAction();
  const [thinking, runIdea] = useAction();
  const [ready, setReady] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => void (alive.current = false); }, []);

  const suggested = wanted ?? (networks.length ? suggestShapes(networks) : change?.width ? [...new Set([change, ...change.versions].map(shapeOf))] : suggestShapes([]));
  const shapes = chosen ?? suggested;
  const cost = (setup.qualities.find((q) => q.id === quality) ?? setup.qualities.at(-1)!).cost * shapes.length;
  const left = networks.filter((n) => !shapesFor(n).some((s) => shapes.includes(s)));
  const working = ready !== null;
  const name = (n: string) => networkById.get(n)?.name ?? n;

  const upload = (files: FileList | null) => void runUpload(async () => {
    for (const file of [...(files ?? [])].slice(0, 4 - sources.length)) {
      const form = new FormData();
      form.set("file", file);
      const item = await api.post<MediaItem>("/media", form);
      setSources((s) => [...s, item]);
    }
  });
  const suggest = () => void runIdea(async () => {
    const r = await api.post<typeof proposal>("/pictures/idea", post);
    setProposal(r);
    setIdea(r.idea);
    setWords(r.words);
  });
  const make = async () => {
    setReady(0);
    setError(null);
    onStart?.();
    let problem: string | null;
    try {
      problem = await order("/pictures", { idea, words, shows: idea === proposal.idea && words === proposal.words ? proposal.shows : "", look, brand, shapes, quality, sources: sources.map((s) => s.id), change: change?.id ?? null }, (p) => {
        if (alive.current) setReady(1 + p.versions.length);
        onPicture(p);
      });
    } catch (e) {
      problem = errorText(e);
    }
    if (!alive.current) return;
    setReady(null);
    setError(problem);
    onDone?.();
  };

  return (
    <form className="maker" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      {change && <div className="row"><MediaThumb item={change} /><p className="grow">A new picture is made from this one. The old one stays.</p></div>}
      <Field label={change ? "What should be different?" : "What should the picture show?"} help={change ? "Everything you do not mention stays as it is." : "Name the subject, the place and the mood. The AI knows your business profile."}>
        {(p) => <textarea {...p} rows={3} required minLength={3} maxLength={4000} value={idea} disabled={working} onChange={(e) => setIdea(e.target.value)} placeholder={change ? "Warmer light, and a spoon beside the bowl" : "A steaming bowl of tomato soup on a wooden counter, morning light, a window with snow outside"} />}
      </Field>
      {post && !change && (
        <div className="actions start"><Button busy={thinking} disabled={working || !connections.length || post.text.trim().length < 3} onClick={suggest}>{thinking ? "Reading the post" : "Suggest an idea from the text"}</Button>
          {post.text.trim().length < 3 && <span className="help">Write the text of the post first.</span>}
        </div>
      )}
      <div className="form-grid">
        <Field label="Words in the picture (optional)" help="A few words at most. Check the spelling in the result.">{(p) => <input {...p} maxLength={200} value={words} disabled={working} onChange={(e) => setWords(e.target.value)} placeholder="Soup is on" />}</Field>
        {!change && <Field label="Look">{(p) => <select {...p} value={look} disabled={working} onChange={(e) => setLook(e.target.value as Look)}>{LOOKS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>}
        <Field label="Quality">{(p) => <select {...p} value={quality} disabled={working} onChange={(e) => setQuality(e.target.value as Quality)}>{setup.qualities.map((q) => <option key={q.id} value={q.id}>{QUALITY_NAME[q.id]}, about {cents(q.cost)} each</option>)}</select>}</Field>
      </div>
      {brain && (brain.colors.length > 0
        ? <label className="choice"><input type="checkbox" checked={brand} disabled={working} onChange={(e) => setBrand(e.target.checked)} /> <span>Use my brand colours <span className="swatches">{brain.colors.map((c) => <i key={c} style={{ background: c }} title={c} />)}</span></span></label>
        : <p className="help">Add your brand colours in <Link to="/business">Business</Link>, and pictures will use them.</p>)}
      <fieldset className="shapes" disabled={working}>
        <legend>Shapes</legend>
        <div className="choices">
          {SHAPES.map((s) => {
            const on = shapes.includes(s.id);
            const fits = networks.filter((n) => shapesFor(n).includes(s.id));
            return (
              <label key={s.id} className="choice">
                <input type="checkbox" checked={on} onChange={() => setChosen(on ? shapes.filter((x) => x !== s.id) : [...shapes, s.id])} />
                <ShapeIcon of={s.id} />
                <span>{s.name} <span className="muted">{s.ratio}<br />{networks.length ? (fits.length ? `suits ${fits.map(name).join(", ")}` : "not needed for these channels") : USED_FOR[s.id]}</span></span>
              </label>
            );
          })}
        </div>
        <p className={left.length ? "help warn-text" : "help"}>{left.length ? `No shape is chosen that suits ${left.map(name).join(", ")}.` : "Every shape is a picture of its own and costs as much as one. Each network gets the one that suits it."}</p>
      </fieldset>
      <div className="field">
        <span className="label">Your own photos (optional)</span>
        {sources.length > 0 && <ul className="media-list">{sources.map((s) => <li key={s.id}><MediaThumb item={s} /><span className="grow muted">{s.name}</span><Button kind="quiet" disabled={working} aria-label={`Remove ${s.name}`} onClick={() => setSources(sources.filter((x) => x !== s))}>Remove</Button></li>)}</ul>}
        {sources.length < 4 && <label className={`button normal upload ${uploading || working ? "busy" : ""}`}>{uploading ? "Adding…" : "Add a photo"}<input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={uploading || working} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} /></label>}
        <p className="help">Your product, shop or logo. The AI builds the picture around it. The photos are sent to {setup.label}.</p>
      </div>
      {error && <Notice kind="bad">{error}</Notice>}
      <div className="actions start">
        <Button kind="primary" type="submit" busy={working} disabled={idea.trim().length < 3 || !shapes.length || uploading || thinking}>{working ? "Making" : change ? "Make the new picture" : shapes.length > 1 ? `Make ${shapes.length} shapes` : "Make the picture"}</Button>
        <span className="muted" role="status">{working ? `${shapes.length > 1 ? `${ready} of ${shapes.length} ready. ` : ""}This can take up to two minutes. You can leave: finished pictures are kept in Pictures.` : shapes.length > 0 && `About ${cents(cost)}`}</span>
      </div>
    </form>
  );
}

/** Inside a post: make a picture for it, change one, or take one that exists. */
export function PictureDialog({ networks, wanted, post, change, useName = "Use this picture", onUse, onClose }: { networks: string[]; wanted?: Shape[]; post: { title: string; text: string }; change: MediaItem | null; useName?: string; onUse: (p: Picture) => void; onClose: () => void }) {
  const { data: studio, error } = useStudio();
  const { data: earlier } = useLoad(() => api.get<{ pictures: Picture[] }>("/pictures"), []);
  const [made, setMade] = useState<Picture | null>(null);
  const [working, setWorking] = useState(false);
  const result = useRef<HTMLDivElement>(null);
  const shown = made && `${made.id} ${made.versions.length} ${working}`;
  useEffect(() => { if (shown) result.current?.scrollIntoView({ block: "nearest" }); }, [shown]);
  const [from, setFrom] = useState(change);
  return (
    <Dialog title={from ? "Change a picture" : "Make a picture"} onClose={onClose} wide>
      {!studio ? <Loading error={error} /> : !studio.setup ? <NeedsPictureAi /> : (
        <PictureMaker key={from?.id ?? "new"} setup={studio.setup} networks={networks} wanted={wanted} post={post} change={from} onStart={() => { setMade(null); setWorking(true); }} onPicture={setMade} onDone={() => setWorking(false)} />
      )}
      {made && (
        <div className="made" ref={result}>
          <PictureSet item={made} />
          <p className="muted">Look closely before you use it: hands, writing and your product. It cost {cents(made.cost)}.</p>
          {working ? <p className="muted"><span className="spinner" aria-hidden /> The other shapes are being made.</p> : <div className="actions start">
            <Button kind="primary" onClick={() => onUse(made)}>{useName}</Button>
            <Button onClick={() => { setFrom(made); setMade(null); }}>Change it</Button>
          </div>}
        </div>
      )}
      {!from && earlier !== null && earlier.pictures.length > 0 && (
        <details>
          <summary>Take one of your {earlier.pictures.length === 1 ? "pictures" : `${earlier.pictures.length} pictures`}</summary>
          <div className="pick">{earlier.pictures.map((p) => <button key={p.id} type="button" className="plain" aria-label={`Use: ${p.idea || p.name}`} onClick={() => onUse(p)}><MediaThumb item={p} /></button>)}</div>
        </details>
      )}
    </Dialog>
  );
}

import { type ChangeEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { errorText } from "./api.ts";
import { Icon } from "./icons.tsx";
import { CLEAREST, COLOURS, glowOf, type Look, PHOTO_TYPES, preparePhoto, saveLook, savedLook, savedPhoto, START, TINTS, wear } from "./look.ts";
import { Button, Dialog, Segments, useAction, useToast } from "./ui.tsx";
import { WALLS, wallImage } from "./walls.ts";

const same = (a: Look, b: Look) => (Object.keys(a) as (keyof Look)[]).every((k) => a[k] === b[k]);

/** The settings for the look of the app. Nothing changes outside the small picture before Save. */
export function Appearance({ onDone, cancel }: { onDone?: () => void; cancel?: () => void }) {
  const [look, setLook] = useState(savedLook);
  const [saved, setSaved] = useState(look);
  /** undefined: still the saved one. */
  const [photo, setPhoto] = useState<Blob | null | undefined>(undefined);
  const [address, setAddress] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, run] = useAction();
  const toast = useToast();
  const change = (next: Partial<Look>) => setLook((l) => ({ ...l, ...next }));
  // The photo of last time can be chosen again, also while another background is on.
  useEffect(() => {
    let gone = false, url: string | null = null;
    void Promise.resolve(photo === undefined ? savedPhoto() : photo).then((p) => { if (!gone) setAddress(url = p ? URL.createObjectURL(p) : null); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [photo]);
  // A picture shows best through glass. Whoever prefers solid panels can switch back.
  const hang = (wall: Look["wall"]) => setLook((l) => ({ ...l, wall, glass: l.glass || (l.wall === "plain" && wall !== "plain") }));
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProblem(null);
    try { setPhoto(await preparePhoto(file)); hang("photo"); } catch (x) { setProblem(errorText(x)); }
  };
  const shade = look.mode === "light" ? "light" : "dark";
  const save = () => void run(async () => {
    try { await saveLook(look, photo); } catch { throw new Error("The browser does not let the app save this. A private window may be the reason."); }
    setSaved(look);
    setPhoto(undefined);
    toast("Your look is saved.");
    onDone?.();
  });
  return (
    <div className="appearance">
      <Preview look={look} photo={address} />
      <Segments label="Light or dark" value={look.mode} onChange={(mode) => change({ mode })} options={[["dark", "Dark", "moon"], ["light", "Light", "sun"], ["auto", "Like the device", "screen"]]} />
      <Swatches label="Colour" help="For buttons, links and charts." colours={COLOURS} value={look.colour} pick={(colour) => change({ colour })} />
      <fieldset>
        <legend>Background</legend>
        <div className="walls">
          {WALLS.map((w) => <Wall key={w.id} name={w.name} image={wallImage(w.id, shade, glowOf(look, shade))} on={look.wall === w.id} pick={() => hang(w.id)} />)}
          {address && <Wall name="My photo" image={`url("${address}")`} on={look.wall === "photo"} pick={() => hang("photo")} />}
        </div>
        <div className="row photo-row">
          <label className="button normal upload"><Icon name="pictures" />{address ? "Choose another photo" : "Upload my photo"}<input type="file" accept={PHOTO_TYPES.join()} aria-label="Upload my photo" onChange={(e) => void upload(e)} /></label>
          {address && <Button kind="quiet" onClick={() => { setPhoto(null); if (look.wall === "photo") change({ wall: "plain" }); }}>Remove the photo</Button>}
          <span className="help">JPG, PNG or WebP, up to 10 MB</span>
        </div>
        {problem && <p className="help bad-text" role="alert">{problem}</p>}
      </fieldset>
      <fieldset>
        <legend>Panels</legend>
        <Segments label="Panels" value={look.glass ? "glass" : "solid"} onChange={(v) => change({ glass: v === "glass" })} options={[["solid", "Solid"], ["glass", "Glass"]]} />
      </fieldset>
      {look.glass && (
        <>
          <Swatches label="Glass colour" colours={TINTS} value={look.tint} pick={(tint) => change({ tint })} />
          <div className="field">
            <div className="row between"><label htmlFor="clear">Glass transparency</label><output htmlFor="clear">{look.clear}%</output></div>
            <input id="clear" type="range" min={0} max={CLEAREST} value={look.clear} onChange={(e) => change({ clear: +e.target.value })} />
          </div>
        </>
      )}
      <p className="help">Saved only in this browser. Your photo stays on this device.</p>
      <div className="actions sticky">
        <Button kind="quiet" disabled={busy || same(look, START)} onClick={() => { setLook(START); setProblem(null); }}>Reset</Button>
        <div className="actions">
          {cancel && <Button disabled={busy} onClick={cancel}>Cancel</Button>}
          <Button kind="primary" busy={busy} disabled={!cancel && photo === undefined && same(look, saved)} onClick={save}>Save</Button>
        </div>
      </div>
    </div>
  );
}

export const AppearanceDialog = ({ onClose }: { onClose: () => void }) => <Dialog title="Appearance" icon="look" onClose={onClose}><Appearance onDone={onClose} cancel={onClose} /></Dialog>;

function Swatches({ label, help, colours, value, pick }: { label: string; help?: ReactNode; colours: readonly (readonly [string, string])[]; value: string; pick: (hex: string) => void }) {
  const name = useId();
  const own = !colours.some(([c]) => c === value);
  return (
    <fieldset className="swatch-set">
      <legend>{label}</legend>
      {help && <p className="help">{help}</p>}
      <div className="swatch-row">
        {colours.map(([hex, title]) => <label key={hex} title={title} className="swatch"><input type="radio" name={name} aria-label={title} checked={hex === value} onChange={() => pick(hex)} /><i style={{ background: hex }}><Icon name="check" /></i></label>)}
        <label title="A colour of your own" className={`swatch own-colour ${own ? "chosen" : ""}`}><input type="color" aria-label={`${label}: a colour of your own`} value={value} onChange={(e) => pick(e.target.value)} /><i style={own ? { background: value } : undefined}><Icon name={own ? "check" : "plus"} /></i></label>
      </div>
    </fieldset>
  );
}

function Wall({ name, image, on, pick }: { name: string; image: string; on: boolean; pick: () => void }) {
  return (
    <button type="button" className="wall-choice" aria-pressed={on} onClick={pick}>
      <span style={{ backgroundImage: image }}>{on && <Icon name="check" />}</span>{name}
    </button>
  );
}

/** A small app that wears the chosen look. */
function Preview({ look, photo }: { look: Look; photo: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => wear(look, photo, box.current!), [look, photo]);
  return (
    <div ref={box} className="look-preview" aria-hidden>
      <div className="mini-side"><b />{[62, 48, 70, 54, 40].map((w, i) => <span key={w} className={i === 1 ? "on" : ""}><i /><em style={{ width: `${w}%` }} /></span>)}</div>
      <div className="mini-sheet">
        <div className="mini-head"><strong>Metrics</strong><span className="mini-button">New post</span></div>
        <div className="mini-tiles">{["1,284", "96", "7.5%"].map((n, i) => <div key={n}><small>{["Views", "Likes", "Rate"][i]}</small><strong>{n}</strong></div>)}</div>
        <div className="mini-chart">{[34, 52, 41, 66, 58, 84, 72, 47, 90, 63, 78, 55].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
      </div>
    </div>
  );
}

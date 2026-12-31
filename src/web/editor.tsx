/** The window with the photo and video editor, and the buttons that open it. */
import { useEffect, useRef, useState } from "react";
import { canEdit, EDITOR_IDS, EDITORS, type EditorId, type EditorPass, type EditorView, kindOf, needsMp4 } from "../shared/editor.ts";
import type { SpokenFilm } from "../shared/said.ts";
import type { MediaItem } from "../shared/types.ts";
import type { VideoCard } from "../shared/videos.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { whyNotHere } from "./editor-address.ts";
import { type Draft, type Handle, type Job, OPEN } from "./editor-kinds.ts";
import { showMoment, showSize } from "./format.ts";
import { Icon } from "./icons.tsx";
import { colours, savedLook, shadeOf } from "./look.ts";
import { PictureDialog } from "./pictures.tsx";
import { mediaUrl } from "./posts.tsx";
import { go, useUnsaved } from "./router.tsx";
import { Badge, Button, Dialog, Loading, Notice, useAction, useLoad } from "./ui.tsx";
import { PicturePicker, readyForPost, useInNewPost, useStop } from "./uploads.tsx";

type Kind = "photo" | "video";
/** What the editor gave back. "of" is the file here that it began with. */
interface Result { file: File; kind: Kind; of: number | null; url: string }

const time = (at: number | string | null): number => (at === null ? Number.NaN : typeof at === "number" ? at : Date.parse(at));
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** "soup.png" becomes "soup edited", and stays so the next time. The app adds the right ending itself. */
const nameFor = (name: string) => `${name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/ edited$/, "")} edited`;

async function fetchFile(item: MediaItem): Promise<File> {
  const r = await fetch(mediaUrl(item)).catch(() => null);
  if (!r?.ok) throw new Error(`The file ${item.name} could not be opened. Load the page again.`);
  return new File([await r.blob()], item.name, { type: item.mime });
}

export interface EditorProps {
  /** Which editor opens. */
  editor: EditorId;
  /** What to begin with. null: an empty video. */
  item: MediaItem | null;
  /** A new file has arrived in the app. */
  onSaved: (m: MediaItem) => void;
  /** Where the result goes, for example back into the post. Without it, it can go into a new post. */
  use?: { label: string; take: (m: MediaItem) => void };
  onClose: () => void;
}

/** Fills the whole screen, because every editor needs room. */
function EditorWindow({ editor, item, onSaved, use, onClose }: EditorProps) {
  const { name: maker, mostBytes, mostMinutes } = EDITORS[editor];
  const elsewhere = whyNotHere(useApp().state.mode);
  const window_ = useRef<HTMLDialogElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const handle = useRef<Handle | null>(null);
  const source = useRef<{ id: number; name: string } | null>(item && { id: item.id, name: item.name });
  const [step, setStep] = useState<string | null>("Opening the editor…");
  const [problem, setProblem] = useState<string | null>(null);
  const [until, setUntil] = useState(Number.NaN);
  const [now, setNow] = useState(Date.now);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [asking, setAsking] = useState<{ question: string; confirm: string; then: () => void } | null>(null);
  const [shelf, setShelf] = useState(false);
  /** Something may have been changed since the last draft or result. The editor does not say so, but a press inside it is a sign. */
  const [touched, setTouched] = useState(false);
  const [kind, setKind] = useState<Kind>(item ? kindOf(item) : "video");
  const [turn, setTurn] = useState(0);
  const stopping = useStop();
  useUnsaved(touched || !!result);

  useEffect(() => {
    const d = window_.current!;
    if (!d.open) d.showModal();
    document.documentElement.classList.add("editing");
    return () => { document.documentElement.classList.remove("editing"); d.close(); };
  }, []);

  useEffect(() => {
    const stop = stopping();
    let over = false;
    const gone = () => over || stop.aborted;
    void (async () => {
      setProblem(null);
      setStep("Opening the editor…");
      try {
        if (elsewhere) throw new Error(elsewhere);
        let start = item;
        if (start?.seconds && start.seconds > mostMinutes * 60) throw new Error(`The editor takes videos of up to ${mostMinutes} minutes. Press “Start a video with it” instead, or cut it shorter on your phone first.`);
        if (start && needsMp4(start, mostBytes)) start = await readyForPost(start, setStep, stop);
        if (gone()) return;
        setStep("Opening the editor…");
        const file = start ? await fetchFile(start) : undefined;
        if (gone()) return;
        const pass = await api.post<EditorPass>("/editor/open", { editor });
        if (gone()) return;
        const look = savedLook(), shade = shadeOf(look);
        const opened = await OPEN[editor]({
          ...pass, container: place.current!, file, mode: item ? kindOf(item) : "video", theme: shade, accent: colours(look, shade).accent,
          onExport: ({ file: made, mode }) => { if (gone()) return; setTouched(false); setShelf(false); setAsking(null); setResult((old) => { if (old) URL.revokeObjectURL(old.url); return { file: made, kind: mode, of: source.current?.id ?? null, url: URL.createObjectURL(made) }; }); },
          onClose: () => { if (!gone()) onClose(); },
          onError: (e) => { handle.current = null; if (!gone()) setProblem(`The editor stopped: ${e.message}`); },
        });
        if (gone()) return opened.destroy();
        handle.current = opened;
        setUntil(pass.expiresAt);
        setStep(null);
      } catch (e) {
        if (gone()) return;
        setStep(null);
        setProblem(errorText(e));
      }
    })();
    return () => { over = true; handle.current?.destroy(); handle.current = null; place.current?.replaceChildren(); };
  }, [turn]);

  useEffect(() => {
    // A press into the editor takes the attention away from this page. Nothing else tells that somebody works there.
    const left = () => setTimeout(() => { if (document.activeElement instanceof HTMLIFrameElement && place.current?.contains(document.activeElement)) setTouched(true); });
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const shade = () => handle.current?.setTheme(shadeOf(savedLook()));
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    addEventListener("blur", left);
    dark.addEventListener("change", shade);
    return () => { clearInterval(tick); removeEventListener("blur", left); dark.removeEventListener("change", shade); };
  }, []);

  const ask = (question: string, confirm: string, then: () => void) => (touched ? setAsking({ question, confirm, then }) : then());
  const close = () => ask("Close the editor? What you changed since your last draft is lost. Save a draft to go on another time, or finish with Done or Export to keep the result.", "Close without saving", onClose);
  const again = () => { setTouched(false); setSaid(null); setUntil(Number.NaN); setTurn((n) => n + 1); };
  const open = step === null && problem === null;

  const saveDraft = async () => {
    setBusy(true);
    setSaid({ text: "Saving the draft…" });
    try {
      const draft = await handle.current!.saveProject(source.current ? source.current.name.replace(/\.[a-z0-9]{2,4}$/i, "") : undefined);
      setTouched(false);
      setSaid({ text: `Saved as a draft at ${clock(Date.now())}. You find it under “Drafts”.` });
      // Only so that a result from this draft gets the description of the original. The draft itself is safe already.
      if (source.current) await api.put("/editor/drafts", { editor, project: draft.id, of: source.current.id }).catch(() => undefined);
    } catch (e) {
      setSaid({ text: `The draft was not saved: ${errorText(e)}`, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const openDraft = (d: Draft, of: number | null) => {
    setShelf(false);
    ask(`Open “${d.name}”? What you changed since your last draft is lost.`, "Open it", () => void (async () => {
      setBusy(true);
      setSaid({ text: `Opening “${d.name}”…` });
      try {
        const opened = await handle.current!.openProject(d.id);
        source.current = of === null ? null : { id: of, name: opened.name };
        setKind(opened.mode);
        setTouched(false);
        setSaid({ text: `This is your draft “${opened.name}”.` });
      } catch (e) {
        setSaid({ text: `The draft did not open: ${errorText(e)}`, bad: true });
      } finally {
        setBusy(false);
      }
    })());
  };

  const left = until - now;
  return (
    <dialog ref={window_} className="editor-window" aria-labelledby="editor-title" onCancel={(e) => { if (e.target !== window_.current) return; e.preventDefault(); close(); }}>
      <header>
        <h2 id="editor-title"><Icon name="pen" /><span className="name">{source.current?.name ?? "New video"}</span></h2>
        <div className="row">
          {open && <Button busy={busy} onClick={() => void saveDraft()}>Save draft</Button>}
          {open && <Button disabled={busy} onClick={() => setShelf(true)}>Drafts</Button>}
          <button type="button" className="plain close" aria-label="Close the editor" onClick={close}><Icon name="close" /></button>
        </div>
      </header>
      {said && <p className={`editor-says ${said.bad ? "bad-text" : ""}`} role={said.bad ? "alert" : "status"}><span>{said.text}</span><button type="button" className="plain" aria-label="Close message" onClick={() => setSaid(null)}>×</button></p>}
      {open && left <= 10 * 60_000 && (
        <div className="editor-says warn-text" role="status">
          {left > 0 ? <span>{maker} closes this editor at {clock(until)}. Save a draft before then, and open it again to go on.</span> : <><span>The hour of this editor is over, and drafts can no longer be saved. A photo can often still be finished with Done.</span><Button onClick={() => ask("Open the editor again? What you changed since your last draft is lost.", "Open again", again)}>Open again</Button></>}
        </div>
      )}
      <div className="editor-place">
        <div ref={place} className="editor-frame" />
        {step !== null && <div className="editor-waits" role="status"><span className="spinner" aria-hidden /><p>{step}</p><p className="muted">{kind === "video" && step.includes("MP4") ? `The editor takes MP4 files of up to ${mostBytes / 1024 / 1024} MB, so your computer makes one from your video. Keep this window open.` : "This takes a few seconds."}</p></div>}
        {problem !== null && (
          <div className="editor-waits">
            <Notice kind="bad" title="The editor is not open">{problem}</Notice>
            <div className="actions"><Button onClick={() => { onClose(); go("/settings?tab=editor"); }}>Settings of the editor</Button><Button kind="primary" onClick={again}>Try again</Button></div>
          </div>
        )}
      </div>
      {asking && (
        <Dialog title="Please confirm" onClose={() => setAsking(null)}>
          <p>{asking.question}</p>
          <div className="actions"><Button onClick={() => setAsking(null)}>Keep editing</Button><Button kind="danger" onClick={() => { const { then } = asking; setAsking(null); setTouched(false); then(); }}>{asking.confirm}</Button></div>
        </Dialog>
      )}
      {shelf && handle.current && <Shelf editor={handle.current} id={editor} onDraft={openDraft} onFilm={(file) => { setShelf(false); setResult({ file, kind: "video", of: null, url: URL.createObjectURL(file) }); }} onClose={() => setShelf(false)} />}
      {result && <Finished key={result.url} result={result} name={source.current ? nameFor(source.current.name) : result.file.name} use={use} onSaved={onSaved} onAgain={() => { URL.revokeObjectURL(result.url); setResult(null); }} onDone={() => { URL.revokeObjectURL(result.url); onClose(); }} />}
    </dialog>
  );
}

/** The result is stored at once, so it is safe whatever the owner presses next. */
function Finished({ result: r, name, use, onSaved, onAgain, onDone }: { result: Result; name: string; use: EditorProps["use"]; onSaved: EditorProps["onSaved"]; onAgain: () => void; onDone: () => void }) {
  const [saved, setSaved] = useState<MediaItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState("Saving…");
  const [busy, setBusy] = useState(false);
  const stopping = useStop();
  const what = r.kind === "photo" ? "photo" : "video";
  const save = async () => {
    setError(null);
    setStep("Saving…");
    try {
      const m = await api.send<MediaItem>(`/editor/${r.kind}?name=${encodeURIComponent(name)}${r.of === null ? "" : `&of=${r.of}`}`, r.file, (part) => setStep(`Saving, ${Math.round(part * 100)} %`));
      setSaved(m);
      onSaved(m);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const once = useRef(false);
  useEffect(() => { if (!once.current) { once.current = true; void save(); } }, []);
  const take = async () => {
    const stop = stopping();
    setBusy(true);
    try {
      const ready = await readyForPost(saved!, setStep, stop);
      if (stop.aborted) return;
      if (use) use.take(ready);
      else useInNewPost(ready, "", true);
      onDone();
    } catch (e) {
      if (!stop.aborted) { setError(errorText(e)); setBusy(false); }
    }
  };
  return (
    <Dialog title={saved ? `Your new ${what} is saved` : error ? `The ${what} is not saved yet` : `Saving your ${what}`} onClose={() => { if (saved && !busy) onAgain(); }}>
      {r.kind === "photo" ? <img className="editor-result" src={r.url} alt="The changed photo" /> : <video className="editor-result" src={r.url} controls playsInline aria-label="The changed video" />}
      {error && <Notice kind="bad">{error}</Notice>}
      {saved ? <p>It is a new file on the page {r.kind === "photo" ? "Pictures" : "Videos"}{r.of !== null && ". The original stays as it is"}.</p> : !error && <p role="status"><span className="spinner" aria-hidden /> {step}</p>}
      {saved && busy && <p role="status" className="muted">{step}</p>}
      <div className="actions">
        {saved ? (
          <>
            <Button disabled={busy} onClick={onAgain}>Keep editing</Button>
            <Button disabled={busy} onClick={onDone}>Close the editor</Button>
            <Button kind="primary" busy={busy} onClick={() => void take()}>{use?.label ?? "Use in a new post"}</Button>
          </>
        ) : error && (
          <>
            <Button onClick={onAgain}>Back to the editor</Button>
            <a className="button normal" href={r.url} download={r.file.name}>Save to this device</a>
            <Button kind="primary" onClick={() => void save()}>Try again</Button>
          </>
        )}
      </div>
    </Dialog>
  );
}

const STATES: Record<Job["state"], [string, "plain" | "good" | "warn" | "bad"]> = { queued: ["Waiting its turn", "plain"], working: ["Being made", "plain"], done: ["Ready", "good"], failed: ["Did not work", "bad"] };

/** What the editor keeps for this business: drafts until they are deleted, and finished videos for a day. */
function Shelf({ editor, id, onDraft, onFilm, onClose }: { editor: Handle; id: EditorId; onDraft: (d: Draft, of: number | null) => void; onFilm: (file: File) => void; onClose: () => void }) {
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [films, setFilms] = useState<Job[] | null>(null);
  const [began, setBegan] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const alive = useRef(true);
  const load = async () => {
    try {
      const [d, f, v] = await Promise.all([editor.listProjects(), editor.listExports(), api.get<EditorView>("/editor")]);
      if (!alive.current) return;
      setDrafts([...d].sort((a, b) => time(b.updatedAt) - time(a.updatedAt)));
      setFilms([...f].sort((a, b) => time(b.createdAt) - time(a.createdAt)));
      setBegan(v.editors[id].drafts);
    } catch (e) {
      if (alive.current) setError(errorText(e));
    }
  };
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, []);
  const working = !!films?.some((f) => f.state === "queued" || f.state === "working");
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load(), 5_000);
    return () => clearInterval(timer);
  }, [working]);
  const doing = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try { await work(); } catch (e) { if (alive.current) setError(errorText(e)); } finally { if (alive.current) { setBusy(null); setSure(null); } }
  };
  const remove = (id: string, work: () => Promise<unknown>) => (sure === id ? <Button kind="danger" busy={busy === id} onClick={() => void doing(id, async () => { await work(); await load(); })}>Really delete</Button> : <Button kind="quiet" disabled={busy !== null} onClick={() => setSure(id)}>Delete</Button>);
  const moment = (at: number | string | null) => (Number.isNaN(time(at)) ? "" : showMoment(time(at)));
  return (
    <Dialog title="Drafts and finished videos" onClose={onClose} wide>
      {error && <Notice kind="bad">{error}</Notice>}
      {!drafts || !films ? !error && <Loading error={null} /> : (
        <>
          <section aria-labelledby="shelf-drafts">
            <h3 id="shelf-drafts">Drafts</h3>
            {!drafts.length && <p className="muted">No drafts yet. Press “Save draft” to go on another time.</p>}
            <ul className="shelf">{drafts.map((d) => (
              <li key={d.id}>
                <div className="grow"><strong>{d.name}</strong><span className="of muted">{d.mode === "photo" ? "Photo" : "Video"}, {moment(d.updatedAt)}{d.bytes > 0 && `, ${showSize(d.bytes)}`}</span></div>
                <Button disabled={busy !== null} onClick={() => onDraft(d, began[d.id] ?? null)}>Open</Button>
                {remove(d.id, () => editor.deleteProject(d.id, d.revision))}
              </li>
            ))}</ul>
          </section>
          <section aria-labelledby="shelf-films">
            <h3 id="shelf-films">Finished videos of the last 24 hours</h3>
            <p className="muted">{films.length ? "Did you close the editor before a video was ready? Bring it into the app here." : "Videos that you finish with Export appear here for a day."}</p>
            <ul className="shelf">{films.map((f) => (
              <li key={f.id}>
                <div className="grow"><Badge tone={STATES[f.state]?.[1] ?? "plain"}>{STATES[f.state]?.[0] ?? f.state}</Badge><span className="of muted">{moment(f.createdAt)}{f.state === "done" && moment(f.expiresAt) && `, kept until ${moment(f.expiresAt)}`}{f.error && `, ${f.error}`}</span></div>
                {f.state === "done" && <Button busy={busy === f.id && sure !== f.id} disabled={busy !== null} onClick={() => void doing(f.id, async () => { const file = await editor.downloadExport(f.id); if (alive.current) onFilm(file); })}>Bring it into the app</Button>}
                {f.state !== "working" && remove(f.id, () => editor.deleteExport(f.id))}
              </li>
            ))}</ul>
          </section>
          <p className="help">Drafts are kept at {EDITORS[id].name} with their original files until you delete them.</p>
        </>
      )}
    </Dialog>
  );
}

function ConnectFirst({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Set up the editor first" icon="pen" onClose={onClose}>
      <p>Photos and videos are edited in an editor that opens inside this app. You choose it in the settings{EDITOR_IDS.length === 1 && `, for now ${EDITORS[EDITOR_IDS[0]].name}`}, and connect it with a key of your own. Each business has its own.</p>
      <p>That takes about five minutes, and you do it only once.</p>
      <div className="actions"><Button onClick={onClose}>Not now</Button><Button kind="primary" onClick={() => { onClose(); go("/settings?tab=editor"); }}>Set it up</Button></div>
    </Dialog>
  );
}

type Where = "ask" | "ai" | EditorId | "connect";
interface EditProps {
  item: MediaItem | null;
  /** Something new may be in the app now. */
  onSaved: (m?: MediaItem) => void;
  use?: EditorProps["use"];
  /** A post has its own window for pictures, because it knows the channels and the text. */
  onAi?: () => void;
  /** A slide of a series is changed in the series, where its words are. */
  onSeries?: () => void;
}

/** Asks where to edit: with the tools of this app, or in the editor that is connected. An empty video goes to the editor at once. */
function EditFlow({ item, onSaved, use, onAi, onSeries, onClose }: EditProps & { onClose: () => void }) {
  const film = !!item && kindOf(item) === "video";
  const { data, error } = useLoad(async () => {
    const [view, own] = await Promise.all([api.get<EditorView>("/editor"), film ? api.get<{ videos: VideoCard[] }>("/videos") : null]);
    // A video that was made here has scenes, which can still be changed.
    return { used: view.used, made: own?.videos.find((v) => v.file?.id === item!.id)?.id ?? null };
  }, []);
  const [where, setWhere] = useState<Where>("ask");
  const [busy, run] = useAction();
  if (!data) return <Dialog key="wait" title="Edit" icon="pen" onClose={onClose}><Loading error={error} /></Dialog>;

  const editor = data.used ?? EDITOR_IDS[0];
  const there: Where = data.used ?? "connect";
  const now = where === "ask" && !item ? there : where;
  if (now === "connect") return <ConnectFirst onClose={onClose} />;
  if (now === "ai") return <PictureDialog networks={[]} post={{ title: "", text: "" }} change={item} useName="Use in a new post" onClose={() => { onSaved(); onClose(); }} onUse={(p) => useInNewPost(p)} />;
  if (now !== "ask") return <EditorWindow editor={now} item={item} use={use} onSaved={onSaved} onClose={onClose} />;

  const series = !!item!.series && !!onSeries;
  const leaves = use ? " You leave this post, so save it first." : "";
  const about = series ? "Change the words, the colours and the order of the slides. This costs nothing."
    : !film ? "Say what should be different, and your AI makes a new picture. You see the price first."
    : data.made !== null ? `Change the scenes, the words, the voice and the colours. Then make the video again.${leaves}`
    : `Add subtitles, or cut short clips from it.${leaves}`;
  const here = () => {
    if (series) { onClose(); return onSeries!(); }
    if (!film) { if (!onAi) return setWhere("ai"); onClose(); return onAi(); }
    if (data.made !== null) { onClose(); return go(`/videos/${data.made}`); }
    void run(async () => { const { id } = await api.post<SpokenFilm>("/films", { media: item!.id }); onClose(); go(`/videos/films/${id}`); });
  };
  const name = EDITORS[editor].name;
  return (
    <Dialog key="where" title="Where do you want to edit?" icon="pen" onClose={onClose}>
      <p className="muted edit-name">{item!.name}</p>
      <div className="edit-where">
        <button type="button" data-first disabled={busy} onClick={here}>
          <Icon name={film ? "videos" : "pictures"} />
          <span><strong>Edit in Marketing Desk</strong><span className="help">{about}</span></span>
        </button>
        <button type="button" disabled={busy} onClick={() => setWhere(there)}>
          <Icon name="pen" />
          <span><strong>Edit in {name}</strong><span className="help">{film ? "Cut and change it by hand." : "Change it by hand."} The file goes to {name}.{!data.used && " Not connected yet."}</span></span>
        </button>
      </div>
      <p className="help">The original stays as it is.</p>
    </Dialog>
  );
}

/** "Edit" on one photo or video. */
export function EditButton({ item, kind = "normal", disabled, ...flow }: EditProps & { item: MediaItem; kind?: "normal" | "quiet"; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!canEdit(item)) return null;
  return (
    <>
      <Button kind={kind} disabled={disabled} aria-label={`Edit ${item.name}`} onClick={() => setOpen(true)}>Edit</Button>
      {open && <EditFlow item={item} {...flow} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The button at the top of the pages Pictures and Videos. */
export function EditHere({ kind, onChanged }: { kind: "photos" | "videos"; onChanged: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const [open, setOpen] = useState<{ item: MediaItem | null } | null>(null);
  const photos = kind === "photos";
  return (
    <>
      <Button onClick={() => setChoosing(true)}><Icon name="pen" />{photos ? "Edit a photo" : "Edit a video"}</Button>
      {choosing && <PicturePicker use={photos ? "photo" : "film"} onClose={() => setChoosing(false)} onAdded={onChanged} onUse={(list) => { setChoosing(false); setOpen({ item: list[0] ?? null }); }} />}
      {open && <EditFlow item={open.item} onSaved={onChanged} onClose={() => setOpen(null)} />}
    </>
  );
}

/** What the owner saw somewhere and drops in here: a screenshot, a leaflet, a newsletter, a video. An AI reads it and files it under the right competitor. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { TheirPost } from "../shared/competitors.ts";
import { MOST_FILE } from "../shared/attach.ts";
import { MAX_CLIP, TOO_LARGE } from "../shared/film.ts";
import { FIND_KINDS, type FindAbout, type FindForm, type FindRead, type FindsView, type FindView, LONGEST_FIND, MOST_AT_ONCE, MOST_NOTE, MOST_VIEWS } from "../shared/finds.ts";
import { linksIn, networkOf } from "../shared/fetched.ts";
import { type Price, showPrice, showWhole } from "../shared/prices.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { fetchVideo, forget, GetHelper, useKeywords } from "./fetched.tsx";
import { showMoment, showMoney } from "./format.ts";
import { apiAddress } from "./here.ts";
import { Icon, type IconName } from "./icons.tsx";
import { go, Link, usePath } from "./router.tsx";
import { Badge, Button, Dialog, Field, Loading, Menu, Notice, useAction, useLoad, useToast } from "./ui.tsx";
import { looksLikeFilm, showLength } from "./uploads.tsx";
import { toSpeech } from "./video/record.ts";
import { copiesOfPicture, copiesOfVideo } from "./video/view.ts";
import { count, Out, showDay, useIdea } from "./watching.tsx";

const ACCEPT = "image/*,video/*,.mov,.m4v,.pdf,.eml,.docx,.xlsx,.pptx,.csv,.txt,.md,.html,.htm,application/pdf,message/rfc822";
const ICONS: Record<FindForm, IconName> = { picture: "pictures", video: "videos", file: "file" };
const lang = navigator.language;

/** The list, which is read again while the AI is at work. */
export function useFinds(changed: () => void) {
  const { data, error, reload, set } = useLoad(() => api.get<FindsView>("/competitors/finds"), []);
  const reading = !!data?.reading, was = useRef(false);
  useEffect(() => {
    // Prices, offers and news may be new now.
    if (was.current && !reading) changed();
    was.current = reading;
    if (!reading) return;
    const timer = setInterval(() => void reload(), 2_000);
    return () => clearInterval(timer);
  }, [reading, reload]);
  return { data, error, set };
}

/** Files that are dropped or pasted anywhere on the page, and links that are pasted. A file that misses its field would otherwise replace the whole app. */
function useAnywhere(files: (list: File[]) => void, on: () => boolean, links?: (list: string[]) => void): boolean {
  const [over, setOver] = useState(false);
  const now = useRef({ files, on, links });
  now.current = { files, on, links };
  useEffect(() => {
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files") && now.current.on();
    const listen = {
      dragover: (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; setOver(true); },
      dragleave: (e: DragEvent) => { if (!e.relatedTarget) setOver(false); },
      drop: (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); setOver(false); now.current.files([...e.dataTransfer!.files]); },
      paste: (e: ClipboardEvent) => {
        const list = now.current.links && now.current.on() && !(e.target as Element).closest?.("input, textarea, select, [contenteditable]") ? linksIn(e.clipboardData?.getData("text/plain") ?? "") : [];
        if (list.length) { e.preventDefault(); return now.current.links!(list); }
        // Word and Excel put a picture of the text beside the text. There, the text is meant.
        if (!now.current.on() || !e.clipboardData?.files.length || e.clipboardData.types.includes("text/plain")) return;
        e.preventDefault();
        now.current.files([...e.clipboardData.files]);
      },
    };
    for (const [name, f] of Object.entries(listen)) document.addEventListener(name, f as EventListener);
    return () => { for (const [name, f] of Object.entries(listen)) document.removeEventListener(name, f as EventListener); };
  }, []);
  return over;
}

function Choose({ kind = "normal", onFiles, children }: { kind?: "normal" | "primary"; onFiles: (list: File[]) => void; children: ReactNode }) {
  return <label className={`button ${kind} upload`}>{children}<input type="file" multiple accept={ACCEPT} onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>;
}

/** One quiet line where things can be dropped. The whole page takes them too. */
export function DropFinds({ view, competitorId = null, set, sent }: { view: FindsView; competitorId?: number | null; set: (v: FindsView) => void; sent: () => void }) {
  const [open, setOpen] = useState<{ files?: File[]; links?: string[]; begin?: "text" | "link" } | null>(null);
  const files = (list: File[]) => { if (list.length) setOpen({ files: list }); };
  const over = useAnywhere(files, () => !document.querySelector("dialog[open]"), (links) => setOpen({ links }));
  const name = view.competitors.find((c) => c.id === competitorId)?.name;
  return (
    <>
      <div role="group" className={over ? "drop-finds over" : "drop-finds"} aria-label="Add something that you saw">
        <Icon name="eye" />
        <p><strong>{over ? "Drop it here" : `Saw something ${name ? `of ${name}` : "of a competitor"}?`}</strong> <span className="muted">Paste the link of a video, or drop a screenshot, a leaflet or a newsletter here. Your AI reads it and keeps what matters.</span></p>
        <div className="actions"><Button kind="primary" onClick={() => setOpen({ begin: "link" })}>Paste a link</Button><Button onClick={() => setOpen({ begin: "text" })}>Paste a text</Button><Choose onFiles={files}>Choose files</Choose></div>
      </div>
      {open && <AddFinds view={view} competitorId={competitorId} {...open} onClose={() => setOpen(null)} set={set} sent={sent} />}
    </>
  );
}

/** Several pictures can be one thing, such as both sides of a leaflet. */
interface Thing { key: number; name: string; form: FindForm; files: File[]; face: string | null; error?: string; /** The app gets the video from there. */ link?: string }
let keys = 0;
const thing = (file: File): Thing => {
  const form = looksLikeFilm(file) ? "video" : file.type.startsWith("image/") ? "picture" : "file";
  return { key: ++keys, name: file.name || "Picture", form, files: [file], face: form === "picture" ? URL.createObjectURL(file) : null };
};
const fromLink = (link: string): Thing => ({ key: ++keys, name: `Video on ${networkOf(link)}`, form: "video", files: [], face: null, link });
const cut = (name: string, most: number) => (name.length > most ? `${name.slice(0, most - 1)}…` : name);

/** Makes everything small in the browser. The AI never gets the video itself. null: the window was closed. */
async function prepare(t: Thing, about: Pick<FindAbout, "competitorId" | "note" | "postId">, say: (step: string) => void, began: (link: string) => void, gone: () => boolean): Promise<FormData | null> {
  const form = new FormData();
  let [file] = t.files as [File], { name } = t, seconds: number | null = null, linkId: string | null = null, voice: File | null = null;
  if (t.link) {
    say(`Getting the video from ${networkOf(t.link)}`);
    const got = await fetchVideo(t.link, began, gone);
    if (!got) return null;
    ({ id: linkId, video: file, sound: voice } = got);
    name = got.info.name;
  }
  if (t.form === "video") {
    if (file.size > MAX_CLIP) throw new Error(TOO_LARGE);
    say("Looking at the video");
    const film = await copiesOfVideo(file);
    ({ seconds } = film);
    for (const v of film.views) form.append("view", v, "view.jpg");
    say("Taking the sound out of it");
    // Many videos are silent.
    const sound = await toSpeech(voice ?? file, LONGEST_FIND).catch(() => null);
    if (sound) form.set("sound", sound, "sound.wav");
  } else if (t.form === "picture") {
    say("Making a small copy");
    for (const f of t.files) for (const v of await copiesOfPicture(f, Math.max(1, Math.floor(MOST_VIEWS / t.files.length)))) form.append("view", v, "view.jpg");
  } else {
    if (file.size > MOST_FILE) throw new Error("This file is larger than 10 MB. Add only the pages that matter, or a screenshot of them.");
    form.set("file", file, file.name);
  }
  form.set("about", JSON.stringify({ name: cut(name, 300), form: t.form, seconds, linkId, ...about } satisfies FindAbout));
  return form;
}

export function AddFinds({ view, competitorId = null, post, files: given = [], links = [], begin, onClose, set, sent }: { view: FindsView; competitorId?: number | null; /** Only the video of this post. */ post?: TheirPost; files?: File[]; links?: string[]; /** Where the cursor stands. */ begin?: "text" | "link"; onClose: () => void; set: (v: FindsView) => void; sent: () => void }) {
  const [things, setThings] = useState<Thing[]>(() => [...given.map(thing), ...[...links, ...(post?.url ? [post.url] : [])].map(fromLink)].slice(0, MOST_AT_ONCE));
  const [together, setTogether] = useState(false);
  const [text, setText] = useState("");
  const [writing, setWriting] = useState(begin === "text");
  const [link, setLink] = useState("");
  const { data: keywords, set: setKeywords } = useKeywords();
  const fetching = useRef<string | null>(null);
  const [whose, setWhose] = useState(competitorId);
  const [note, setNote] = useState("");
  const [step, setStep] = useState<{ key: number; text: string } | null>(null);
  const toast = useToast();
  const gone = useRef(false);
  const faces = useRef(new Set<string>());
  for (const t of things) if (t.face) faces.current.add(t.face);
  useEffect(() => { gone.current = false; return () => { gone.current = true; if (fetching.current) forget(fetching.current); for (const f of faces.current) URL.revokeObjectURL(f); }; }, []);
  const add = (list: File[]) => {
    if (step) return;
    if (list.length + things.length > MOST_AT_ONCE) toast(`${MOST_AT_ONCE} things are the most at once.`, true);
    setThings([...things, ...list.slice(0, MOST_AT_ONCE - things.length).map(thing)]);
  };
  const over = useAnywhere(add, () => true);
  const pictures = things.filter((t) => t.form === "picture"), pdf = things.some((t) => /\.pdf$/i.test(t.name) || t.files[0]?.type === "application/pdf");
  const typed = linksIn(link), wrong = !!link.trim() && !typed.length;
  const online = typed.length > 0 || things.some((t) => t.link), missing = online && !!keywords && !keywords.helper.here;
  const look = things.some((t) => t.form !== "file") || online, film = things.some((t) => t.form === "video") || online;
  const blind = look && !view.sees, closed = pdf && !view.readsPdf;
  const all: Thing[] = [
    ...(together && pictures.length > 1 ? [{ ...pictures[0]!, name: `${pictures[0]!.name} and ${pictures.length - 1} more`, files: pictures.flatMap((t) => t.files) }, ...things.filter((t) => t.form !== "picture")] : things),
    ...(text.trim().length > 2 ? [{ key: 0, name: "Pasted text", form: "file" as const, files: [new File([text], "Pasted text.txt", { type: "text/plain" })], face: null }] : []),
  ];
  const send = async () => {
    const failed = new Map<number, string>(), fresh = typed.map(fromLink), list = [...all, ...fresh].slice(0, MOST_AT_ONCE);
    if (fresh.length) { setThings([...things, ...fresh]); setLink(""); }
    for (const t of list) {
      if (gone.current) return;
      try {
        setStep({ key: t.key, text: "Beginning" });
        const form = await prepare(t, { competitorId: whose, note: note.trim(), postId: post?.id ?? null }, (s) => setStep({ key: t.key, text: s }), (id) => { fetching.current = id; if (gone.current) forget(id); }, () => gone.current);
        // Closed in the meantime: then the AI does not get it, and it costs nothing.
        if (gone.current || !form) return;
        setStep({ key: t.key, text: "Handing it to your AI" });
        set(await api.post<FindsView>("/competitors/finds", form));
      } catch (e) {
        failed.set(t.key, errorText(e));
      }
      if (fetching.current) { forget(fetching.current); fetching.current = null; }
    }
    setStep(null);
    if (failed.size < list.length) sent();
    if (!failed.size) return onClose();
    // What did not work stays, with the reason.
    const problem = failed.get(0);
    if (problem) toast(problem, true); else setText("");
    setThings(list.filter((t) => t.key && failed.has(t.key)).map((t) => ({ ...t, error: failed.get(t.key) })));
    if (together && list.length !== things.length + fresh.length) setTogether(false);
  };
  return (
    <Dialog title={post ? `Read this video of ${post.competitor}` : "Add what you saw"} onClose={onClose}>
      <form className="stack add-finds" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {post && !things.length && <p>Add the video as a file, such as a recording of your screen while it plays.</p>}
        {!post && !step && <Field label="Link of a video" help="From TikTok, Instagram, YouTube, Facebook, X and many others. Everybody must be able to see it." error={wrong ? "Paste only the link, such as https://www.tiktok.com/@their-shop/video/123." : undefined}>{(p) => <input {...p} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} data-first={begin === "link" || undefined} value={link} maxLength={2_000} onChange={(e) => setLink(e.target.value)} placeholder="https://" />}</Field>}
        {things.length > 0 && (
          <ul className="things" aria-label="What you add">{things.map((t) => (
            <li key={t.key} className={t.error ? "thing bad" : "thing"}>
              <span className="thing-face">{t.face ? <img src={t.face} alt="" /> : <Icon name={ICONS[t.form]} />}</span>
              <span className="thing-words"><span className="thing-name">{t.name}</span><span className="thing-small" role={t.error ? "alert" : undefined}>{step?.key === t.key ? <><span className="spinner" aria-hidden />{step.text}</> : t.error ?? t.link?.replace(/^https?:\/\/(www\.)?/, "") ?? { picture: "Picture", video: "Video", file: "File" }[t.form]}</span></span>
              {!step && <button type="button" className="thing-off" aria-label={`Take out ${t.name}`} onClick={() => setThings(things.filter((x) => x.key !== t.key))}><Icon name="close" /></button>}
            </li>
          ))}</ul>
        )}
        {!step && !(post && things.some((t) => !t.error)) && <div className={over ? "drop-zone over" : "drop-zone"}><span className="muted">{over ? "Drop it here" : things.length ? "Drop more here" : "Drop files here"}</span><Choose onFiles={add}>{things.length ? "Add more" : "Choose files"}</Choose></div>}
        {pictures.length > 1 && <label className="choice"><input type="checkbox" checked={together} disabled={!!step} onChange={(e) => setTogether(e.target.checked)} /> <span>The pictures belong together, such as both sides of a leaflet</span></label>}
        {writing ? <Field label="Text of a newsletter, a message or a page">{(p) => <textarea {...p} rows={6} maxLength={60_000} value={text} data-first={begin === "text" || undefined} disabled={!!step} onChange={(e) => setText(e.target.value)} />}</Field>
          : !post && !step && <div className="actions start"><Button kind="quiet" onClick={() => setWriting(true)}>Paste a text instead</Button></div>}
        {!post && <Field label="Whose is it?">{(p) => (
          <select {...p} value={whose ?? ""} disabled={!!step} onChange={(e) => setWhose(e.target.value ? +e.target.value : null)}>
            <option value="">{online ? "The app looks at the channel" : "Let the AI look for the name"}</option>
            {view.competitors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}</Field>}
        <Field label="Something the AI should know" help="You can leave this empty.">{(p) => <input {...p} value={note} maxLength={MOST_NOTE} disabled={!!step} onChange={(e) => setNote(e.target.value)} placeholder="It was in my letter box this morning" />}</Field>
        {missing && <GetHelper helper={keywords.helper} set={setKeywords} />}
        {!view.hasAi ? <Notice kind="warn" title="This needs an AI model"><Link to="/settings">Add one in Settings</Link>.</Notice>
          : blind ? <Notice kind="warn" title="Your AI model cannot look at pictures">Or it was not tested yet. Press Test in <Link to="/settings">Settings, AI models</Link>, or choose another model there.</Notice>
          : closed && <Notice kind="warn" title="Your AI model cannot open PDF files">Add a screenshot of the page instead, or choose another model in <Link to="/settings">Settings</Link>.</Notice>}
        <p className="help">
          Your AI provider charges a little for each thing, and you see the cost afterwards.{" "}
          {film && (view.ear ? `Writing down what is said costs about ${showMoney(view.ear.perMinute)} a minute more at ${view.ear.name}. ` : "Nobody can listen to the sound yet. That needs an API key of OpenAI or Google Gemini. ")}
          {film && `Your AI gets still pictures of the video${view.ear ? " and its sound" : ""}. The video itself does not go to the AI${online ? ", and the app deletes it afterwards" : ""}. `}
          Add only what you may use. It is for you alone, and the app publishes nothing of it.
        </p>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={!!step} disabled={!(all.length + typed.length) || wrong || missing || !view.hasAi || blind || closed}>{step ? "Working" : all.length + typed.length > 1 ? `Read all ${all.length + typed.length}` : "Read it"}</Button></div>
      </form>
    </Dialog>
  );
}

const MANY = 12;
export function Finds({ list, view, set, one }: { list: FindView[]; view: FindsView; set: (v: FindsView) => void; /** Only this competitor, so its name is left out. */ one?: boolean }) {
  const { query } = usePath();
  const wanted = Number(query.get("find")) || null;
  const [most, setMost] = useState(() => Math.max(MANY, list.findIndex((f) => f.id === wanted) + 1));
  useEffect(() => { if (wanted) document.getElementById(`find-${wanted}`)?.scrollIntoView({ block: "center" }); }, [wanted]);
  // What waits for the owner comes first.
  const order = { asks: 0, failed: 0, reading: 1, done: 2 };
  const sorted = list.toSorted((a, b) => order[a.state] - order[b.state]);
  return (
    <>
      <ul className="finds">{sorted.slice(0, most).map((f) => <Find key={f.id} f={f} view={view} set={set} one={one} wanted={f.id === wanted} />)}</ul>
      {list.length > most && <div className="actions start"><Button onClick={() => setMost(most + 24)}>Show more</Button></div>}
    </>
  );
}
/** The part of the page where all of them stand. */
export function AllFinds({ finds, error, sent }: { finds: { data: FindsView | null; set: (v: FindsView) => void }; error: string | null; sent: () => void }) {
  const { data, set } = finds;
  if (!data) return <Loading error={error} />;
  return (
    <>
      <DropFinds view={data} set={set} sent={sent} />
      {data.finds.length > 0 ? <Finds list={data.finds} view={data} set={set} /> : (
        <div className="card">
          <p><strong>Nothing here yet.</strong></p>
          <p className="muted">You see a lot that the app does not find by itself, in the networks and on paper. Put it here, and the app does the rest:</p>
          <ul className="plain-list">
            <li><strong>A price list or a leaflet:</strong> its prices and offers stand beside yours, and the next one shows what has changed.</li>
            <li><strong>A screenshot of an ad or a post:</strong> what they promise, and what you could do.</li>
            <li><strong>The link of a video:</strong> the app gets it. You read what is said, its first three seconds, how it is built and why it may work. Then you can make your own about the topic.</li>
          </ul>
        </div>
      )}
    </>
  );
}

const line = (p: FindRead["prices"][number]) => showWhole(p satisfies Pick<Price, "amount" | "currency" | "unit" | "least">, lang);
function Find({ f, view, set, one, wanted }: { f: FindView; view: FindsView; set: (v: FindsView) => void; one?: boolean; wanted: boolean }) {
  const [busy, run] = useAction();
  const [large, setLarge] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const { read } = f;
  const give = (competitorId: number) => void run(async () => set(await api.put<FindsView>(`/competitors/finds/${f.id}`, { competitorId })));
  const drop = () => void run(async () => set(await api.delete<FindsView>(`/competitors/finds/${f.id}`)));
  const picture = (id: number) => apiAddress(`/competitors/finds/pictures/${id}`);
  const guess = view.competitors.find((c) => c.id === read?.guess);
  const few = 6, prices = read?.prices ?? [];
  return (
    <li id={`find-${f.id}`} className={["card added-card", read?.film && "with-film", wanted && "wanted", f.state === "asks" && "asks"].filter(Boolean).join(" ")}>
      <div className="find-head">
        <p className="muted"><Badge tone="plain">{read ? FIND_KINDS[read.kind] : { picture: "Picture", video: "Video", file: "File" }[f.form]}</Badge>{!one && f.competitor && <> <Link to={`/competitors/${f.competitorId}`}>{f.competitor}</Link> ·</>} {read?.date ? `from ${showDay(Date.parse(read.date))}, added ${showDay(f.at)}` : `added ${showMoment(f.at)}`}{f.seconds !== null && ` · ${showLength(f.seconds)}`}</p>
        {f.state !== "reading" && (
          <Menu className="find-menu" end label={`More for ${read?.title ?? f.name}`} button={<Icon name="more" />} groups={[
            ...(f.state === "done" && view.competitors.length > 1 ? [{ title: "It belongs to", items: view.competitors.map((c) => ({ key: String(c.id), label: c.name, on: c.id === f.competitorId, pick: () => { if (c.id !== f.competitorId) give(c.id); } })) }] : []),
            { items: [{ key: "delete", label: "Delete it", icon: "bin" as const, danger: true, pick: () => setAll(true) }] },
          ]} />
        )}
      </div>
      <div className={f.pictures.length ? "find-body with-pictures" : "find-body"}>
        {f.pictures.length > 0 && (
          <button type="button" className="find-picture" aria-label={`Look at ${f.pictures.length > 1 ? `the ${f.pictures.length} pictures` : "the picture"} of ${read?.title ?? f.name}`} onClick={() => setLarge(0)}>
            <img src={picture(f.pictures[0]!)} alt="" loading="lazy" />{f.pictures.length > 1 && <span>{f.pictures.length}</span>}
          </button>
        )}
        <div className="stack">
          <h3>{read?.title ?? f.name}</h3>
          {f.state === "reading" && <p role="status"><span className="spinner" aria-hidden /> Your AI is reading it</p>}
          {f.state === "failed" && <Notice kind="bad" title="That did not work">{f.problem}</Notice>}
          {read?.summary && <p>{read.summary}</p>}
          {read && read.offers.length > 0 && <ul className="find-offers">{read.offers.map((o) => <li key={o.text}><Badge tone="good">Offer</Badge> <span>{o.text}{o.ends && <span className="muted"> until {showDay(Date.parse(o.ends))}</span>}</span></li>)}</ul>}
          {prices.length > 0 && (
            <dl className="find-prices">{prices.slice(0, prices.length > few + 1 ? few : prices.length).map((p, i) => <div key={i}><dt>{p.name}</dt><dd>{p.was !== null && <del>{showPrice(p.was, p.currency, lang)}</del>} {line(p)}</dd></div>)}</dl>
          )}
          {prices.length > few + 1 && <details className="find-more"><summary>{count(prices.length - few, "more price")}</summary><dl className="find-prices">{prices.slice(few).map((p, i) => <div key={i}><dt>{p.name}</dt><dd>{p.was !== null && <del>{showPrice(p.was, p.currency, lang)}</del>} {line(p)}</dd></div>)}</dl></details>}
          {f.link && <p><Out to={f.link.url}>Open it on {f.link.network}</Out></p>}
          {read?.old && <p className="help">It is more than three months old. So its prices do not stand on the part Prices.</p>}
        </div>
      </div>
      {read?.film && <Film read={read} />}
      {read && f.state === "done" && (read.why || read.move) && <p className="find-why">{read.why}{read.move && <> <strong>What you could do:</strong> {read.move}</>}</p>}
      {f.state === "asks" && (
        <div className="find-asks" role="group" aria-label={`Whose is ${read?.title ?? f.name}?`}>
          {f.link?.byUrl && !view.competitors.some((c) => c.name === f.link!.by) && <><p>It comes from <Out to={f.link.byUrl}>{f.link.by}</Out>, who is not on your list yet.</p><div className="actions start"><Button kind="primary" busy={busy} onClick={() => void run(async () => set(await api.post<FindsView>(`/competitors/finds/${f.id}/rival`)))}>Add {cut(f.link.by, 40)} as a competitor</Button></div></>}
          {view.competitors.length > 0 && <p><strong>{f.link?.byUrl ? "Or is it from one of these?" : "Whose is it?"}</strong> <span className="muted">{read?.shown ? `The AI read the name “${read.shown}”.` : "The AI found no name of a competitor on it."}</span></p>}
          <div className="actions start">{[...(guess ? [guess] : []), ...view.competitors.filter((c) => c !== guess)].slice(0, 6).map((c) => <Button key={c.id} kind={c === guess && !f.link?.byUrl ? "primary" : "normal"} busy={busy} onClick={() => give(c.id)}>{c.name}</Button>)}
            {view.competitors.length > 6 && <Menu label="Another competitor" button={<>Another<Icon name="down" /></>} groups={[{ items: view.competitors.map((c) => ({ key: String(c.id), label: c.name, pick: () => give(c.id) })) }]} />}</div>
        </div>
      )}
      {f.state === "failed" && <div className="actions start"><Button busy={busy} onClick={() => void run(async () => set(await api.post<FindsView>(`/competitors/finds/${f.id}/again`)))}>Try again</Button><Button kind="quiet" busy={busy} onClick={drop}>Delete it</Button></div>}
      {f.state === "reading" && <div className="actions start"><Button kind="quiet" busy={busy} onClick={drop}>Cancel</Button></div>}
      {f.state === "done" && <Next f={f} changed={async () => set(await api.get<FindsView>("/competitors/finds"))} />}
      {(f.cost !== null && f.cost > 0 && f.state !== "reading" || read?.people) && <p className="help">{read?.people && "Somebody can be recognised in it, so the app kept no picture. "}{f.cost !== null && f.cost > 0 && `Reading it cost ${showMoney(f.cost)}.`}</p>}
      {large !== null && (
        <Dialog wide title={read?.title ?? f.name} onClose={() => setLarge(null)}>
          <div className="find-large"><img src={picture(f.pictures[large]!)} alt={f.form === "video" ? `Moments of the video, part ${large + 1}` : `Part ${large + 1} of what you added`} /></div>
          {f.pictures.length > 1 && <div className="actions"><Button disabled={!large} onClick={() => setLarge(large - 1)}>Back</Button><span className="muted">{large + 1} of {f.pictures.length}</span><Button disabled={large === f.pictures.length - 1} onClick={() => setLarge(large + 1)}>Next</Button></div>}
        </Dialog>
      )}
      {all && (
        <Dialog title="Please confirm" onClose={() => setAll(false)}>
          <p>Delete “{read?.title ?? f.name}”? {f.state === "done" && "Its prices, offers and news go too. "}Nothing happens on their side.</p>
          <div className="actions"><Button onClick={() => setAll(false)}>Cancel</Button><Button kind="danger" onClick={() => { setAll(false); drop(); }}>Delete it</Button></div>
        </Dialog>
      )}
    </li>
  );
}

/** How a video is built. That is what one can learn from it. */
function Film({ read }: { read: FindRead }) {
  const { film, said, unheard } = read;
  if (!film) return null;
  return (
    <div className="film-read">
      {film.opening && <div><h4>The first three seconds</h4><p>{film.opening}</p></div>}
      {film.why && <div><h4>Why it may work</h4><p>{film.why}</p></div>}
      {film.parts.length > 0 && <div><h4>How it is built</h4><ol>{film.parts.map((p, i) => <li key={i}>{p}</li>)}</ol></div>}
      {(film.screen.length > 0 || said || unheard) && (
        <div>
          {film.screen.length > 0 && <details><summary>Words on the screen ({film.screen.length})</summary><ul>{film.screen.map((s, i) => <li key={i}>{s}</li>)}</ul></details>}
          {said && <details><summary>What is said</summary><p className="post-text">{said}</p></details>}
          {unheard && <p className="help">{unheard}</p>}
        </div>
      )}
    </div>
  );
}

const STATE = { used: "Post made", planned: "In the weekly plan", ignored: "Not important" } as const;
/** What can follow from it. The writer gets only the topic, never their words. */
function Next({ f, changed }: { f: FindView; changed: () => Promise<void> }) {
  const { connections } = useApp();
  const [busy, run] = useAction();
  const [doing, setDoing] = useState<"film" | "post" | "plan" | null>(null);
  const start = useIdea(), toast = useToast();
  const act = (what: NonNullable<typeof doing>, work: () => Promise<unknown>) => { setDoing(what); void run(work).then(() => setDoing(null)); };
  const { event } = f;
  if (!connections.length || !event) return null;
  return (
    <div className="actions start">
      {f.read?.film && <Button kind="primary" busy={doing === "film"} disabled={busy} onClick={() => act("film", async () => {
        const { idea } = await api.post<{ idea: string }>(`/competitors/finds/${f.id}/film`);
        go("/videos", { state: { idea } });
        toast("The idea stands in the field “What is the video about?”. Change what you like, then press Plan it with AI.");
      })}>{doing === "film" ? "Looking for your angle" : "Make my own video about this"}</Button>}
      <Button busy={doing === "post"} disabled={busy} onClick={() => act("post", async () => start((await api.post<{ brief: string }>(`/competitors/events/${event.id}/idea`)).brief))}>{doing === "post" ? "Looking for your angle" : "Make a post"}</Button>
      {event.state === "new" ? <Button busy={doing === "plan"} disabled={busy} onClick={() => act("plan", async () => { await api.post(`/competitors/events/${event.id}/plan`); await changed(); })}>{doing === "plan" ? "Looking for your angle" : "Put it in the weekly plan"}</Button>
        : <span className="row"><Badge tone={event.state === "ignored" ? "plain" : "good"}>{STATE[event.state]}</Badge>{event.state === "planned" && <Button kind="quiet" disabled={busy} onClick={() => act("plan", async () => { await api.put(`/competitors/events/${event.id}`, { state: "new" }); await changed(); })}>Take it out</Button>}</span>}
    </div>
  );
}

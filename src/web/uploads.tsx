/** Photos and videos that the owner adds: how they get in, where they are kept, and how they get into a post or a video. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { canEdit } from "../shared/editor.ts";
import { aimFor, fitsPosts, MAX_CLIP, TOO_LARGE } from "../shared/film.ts";
import type { SpokenFilm } from "../shared/said.ts";
import type { MediaItem, Upload } from "../shared/types.ts";
import type { Video } from "../shared/videos.ts";
import { api, errorText } from "./api.ts";
import { EditButton } from "./editor.tsx";
import { showMoment, showSize } from "./format.ts";
import { MediaThumb, mediaUrl } from "./posts.tsx";
import { go } from "./router.tsx";
import { Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";
import { lookInto } from "./video/clips.ts";
import { makeReady } from "./video/ready.ts";

export const PHOTOS = "image/jpeg,image/png,image/webp";
export const FILMS = "video/mp4,video/quicktime,.mp4,.mov,.m4v";
export const POST_FILES = `${PHOTOS},image/gif,${FILMS}`;

/** "0:07" */
export const showLength = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;
const percent = (part: number) => `${Math.round(part * 100)} %`;
export const isFilm = (m: { mime: string }) => m.mime.startsWith("video/");
export const looksLikeFilm = (f: File) => f.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(f.name);

/** force: does not ask about changes on this page, because the owner was asked already. */
export const useInNewPost = (item: MediaItem, title = "", force = false) => go("/posts/new", { force, state: { copy: { title, campaign: "", text: "", media: [item], targets: [], scheduledLocal: null } } });

type Say = (what: string) => void;

function sendAsItIs(file: File): Promise<MediaItem> {
  const form = new FormData();
  form.set("file", file);
  return api.post<MediaItem>("/media", form);
}
async function sendFilm(file: File, say: Say, forPost: boolean): Promise<MediaItem> {
  if (file.size > MAX_CLIP) throw new Error(TOO_LARGE);
  const film = await lookInto(file);
  // Better to hear it now than after a long upload.
  if (forPost) aimFor(film);
  return api.send<MediaItem>(`/videos/clips?name=${encodeURIComponent(file.name)}`, file, (part) => say(`Adding, ${percent(part)}`));
}
/** Networks take this file without any change. What it is stands in its first bytes. */
async function isReady(file: File): Promise<boolean> {
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  return fitsPosts({ mime: /^.{4}ftyp(?!qt)/s.test(head) ? "video/mp4" : "video/quicktime", size: file.size });
}
/** For a post, an MP4 goes in as it is, even one that this computer cannot open. */
const send = async (file: File, say: Say, forPost: boolean) => (!looksLikeFilm(file) || (forPost && (await isReady(file))) ? sendAsItIs(file) : sendFilm(file, say, forPost));

/** The same video as a file that networks take. It is made once, and kept with the original. */
export async function readyForPost(item: MediaItem, say: Say, stop: AbortSignal): Promise<MediaItem> {
  if (fitsPosts(item)) return item;
  const { ready } = await api.get<{ ready: MediaItem | null }>(`/videos/clips/${item.id}/ready`);
  if (ready) return ready;
  say("Making an MP4…");
  const film = await makeReady(item, (part) => say(`Making an MP4, ${percent(part)}`), stop);
  stop.throwIfAborted();
  return api.send<MediaItem>(`/videos/clips/${item.id}/ready`, film, () => say("Saving…"));
}

/** Adds files one after the other. What has arrived stays, even if the next one does not work. */
export async function addFiles(files: Iterable<File> | null, say: Say, forPost: boolean, arrived: (m: MediaItem, say: Say) => void | Promise<void>): Promise<void> {
  // The field is emptied right after, and its list with it.
  const list = [...(files ?? [])];
  for (const [i, file] of list.entries()) {
    const which: Say = (what) => say(list.length > 1 ? `${i + 1} of ${list.length}: ${what}` : what);
    try {
      which("Adding…");
      await arrived(await send(file, which, forPost), which);
    } catch (e) {
      throw list.length > 1 && !(e instanceof DOMException && e.name === "AbortError") ? new Error(`${file.name}: ${errorText(e)}`) : e;
    }
  }
}

/** Work that ends when the owner leaves the page. */
export function useStop(): () => AbortSignal {
  const all = useRef(new Set<AbortController>());
  useEffect(() => () => { for (const c of all.current) c.abort(); }, []);
  return () => { const c = new AbortController(); all.current.add(c); return c.signal; };
}

export function UploadButton({ kind = "normal", busy, step, accept, many = true, disabled, onFiles, children }: { kind?: "normal" | "primary"; busy: boolean; step: string; accept: string; many?: boolean; disabled?: boolean; onFiles: (files: FileList | null) => void; children: ReactNode }) {
  return (
    <label className={`button ${kind} upload ${busy ? "busy" : ""}`}>
      <span role="status">{busy ? step || "Adding…" : children}</span>
      <input type="file" multiple={many} accept={accept} disabled={busy || disabled} onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
    </label>
  );
}

/** The button at the top of the pages Pictures and Videos. What was added is shown further down, so the page goes there. */
export function UploadHere({ kind, onChanged }: { kind: "photos" | "videos"; onChanged: () => Promise<unknown> }) {
  const [busy, run] = useAction();
  const [step, setStep] = useState("");
  const toast = useToast();
  const photos = kind === "photos";
  const add = (files: FileList | null) => void run(async () => {
    let count = 0;
    try {
      await addFiles(files, setStep, false, async () => { count++; await onChanged(); });
    } finally {
      if (count) {
        const what = photos ? "photo" : "video";
        toast(count === 1 ? `Your ${what} is here now. Press “Use in a new post” to post it.` : `Your ${count} ${what}s are here now.`);
        // One moment later, when the new ones are drawn.
        setTimeout(() => document.getElementById("uploads")?.scrollIntoView({ block: "start" }), 80);
      }
    }
  });
  return <UploadButton kind="primary" busy={busy} step={step} accept={photos ? `${PHOTOS},image/gif` : FILMS} onFiles={add}>{photos ? "Upload photos" : "Upload videos"}</UploadButton>;
}

/** Everything that the owner added, on the pages Pictures and Videos. */
export function Uploads({ kind, items, onChanged }: { kind: "photos" | "videos"; items: Upload[]; onChanged: () => void }) {
  const photos = kind === "photos";
  return (
    <section aria-labelledby="uploads">
      <h2 id="uploads" className="jump">{photos ? "Photos you uploaded" : "Videos you uploaded"}</h2>
      <p className="muted">{photos ? "Photos that you upload at the top of this page, in a post or by phone are kept here." : "Videos that you upload at the top of this page or in a post are kept here."} You can use each one in as many posts and videos as you like.{!photos && " MP4 or MOV, up to 300 MB."}</p>
      {items.length > 0 && <div className="gallery films">{items.map((m) => <UploadCard key={m.id} item={m} onChanged={onChanged} />)}</div>}
    </section>
  );
}

export function UploadCard({ item, note, onChanged }: { item: Upload; note?: string; onChanged: () => void }) {
  const [alt, setAlt] = useState(item.alt);
  const [step, setStep] = useState("");
  const [busy, run] = useAction();
  const toast = useToast();
  const stopping = useStop();
  const film = isFilm(item);
  const changed = alt.trim() !== item.alt;
  const save = async () => { if (changed) await api.put(`/media/${item.id}`, { alt }); };
  const use = () => void run(async () => {
    const stop = stopping();
    try {
      await save();
      const ready = await readyForPost({ ...item, alt: alt.trim() }, setStep, stop);
      if (stop.aborted) return;
      useInNewPost(ready);
      toast(`The ${film ? "video" : "picture"} is in the new post, below the text.`);
    } catch (e) {
      if (!stop.aborted) throw e;
    } finally {
      setStep("");
    }
  });
  const start = () => void run(async () => {
    await save();
    go(`/videos/${(await api.post<Video>("/videos", { pictures: [item.id] })).id}`);
  });
  const words = () => void run(async () => {
    await save();
    go(`/videos/films/${(await api.post<SpokenFilm>("/films", { media: item.id })).id}`);
  });
  return (
    <article className={`card film-card ${film ? "" : "photo"}`}>
      {film ? <video src={mediaUrl(item)} controls preload="metadata" aria-label={item.alt || item.name} /> : <MediaThumb item={item} />}
      <div className="stack">
        <h3>{item.name}</h3>
        <p className="muted">{showMoment(item.createdAt)}, {item.seconds !== null && `${showLength(item.seconds)}, `}{showSize(item.size)}{item.posts > 0 && `, in ${item.posts} ${item.posts === 1 ? "post" : "posts"}`}{note && <><br />{note}</>}</p>
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await save(); toast("Saved."); onChanged(); }); }}>
          <Field label="What can be seen in it?">{(p) => <textarea {...p} rows={2} maxLength={1000} value={alt} onChange={(e) => setAlt(e.target.value)} placeholder={film ? "Our cook stirs a pot of soup" : "A bowl of pumpkin soup"} />}</Field>
          {changed && <div className="actions start"><Button type="submit" busy={busy}>Save</Button></div>}
        </form>
        <div className="actions start">
          <Button kind="primary" busy={busy} onClick={use}>{step || "Use in a new post"}</Button>
          <EditButton item={{ ...item, alt }} disabled={busy} onSaved={onChanged} />
          {(!film || item.seconds !== null) && item.mime !== "image/gif" && <Button disabled={busy} onClick={start}>Start a video with it</Button>}
          {film && item.seconds !== null && <Button disabled={busy} onClick={words}>Subtitles and clips</Button>}
          <ConfirmButton busy={busy} disabled={item.posts > 0} question={`Delete “${item.name}”? Finished videos stay as they are. A video that you still want to change will miss this ${film ? "part" : "picture"}. This cannot be undone.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/media/${item.id}`); toast("Deleted."); onChanged(); })}>Delete</ConfirmButton>
        </div>
        {step && <p className="help">Networks take MP4 files of up to 50 MB, so your computer makes one from it. Keep this page open. Nothing is cut off.</p>}
      </div>
    </article>
  );
}

const TITLES = { scenes: "Choose pictures or videos", scene: "Choose a picture or a video", logo: "Choose a picture", post: "Choose from your pictures and videos", chat: "Choose from your pictures and videos", photo: "Which photo do you want to edit?", "photo-alive": "Which photo comes to life?", film: "Which video do you want to edit?" };
/** All pictures and videos of the business, and a way to add new ones. */
export function PicturePicker({ use, without = [], most: limit, onUse, onAdded, onClose }: { use: keyof typeof TITLES; /** Those that are there already. */ without?: number[]; /** So many at once. */ most?: number; /** For "film", an empty list means that the owner starts without one. */ onUse: (list: MediaItem[]) => void; /** A new file is in the app now, whatever the owner does next. */ onAdded?: () => void; onClose: () => void }) {
  const chat = use === "chat", post = use === "post" || chat, edit = use === "photo" || use === "film", still = use === "logo" || use === "photo" || use === "photo-alive", many = post || use === "scenes";
  const { data: all, error, set } = useLoad(() => api.get<MediaItem[]>(post || edit ? "/media" : "/videos/pictures"), []);
  const [chosen, setChosen] = useState<MediaItem[]>([]);
  const [busy, run] = useAction();
  const [step, setStep] = useState("");
  const most = limit ?? (post ? 20 - without.length : 11);
  const data = all?.filter((m) => !(still && isFilm(m)) && !(use === "film" && !isFilm(m)) && !(edit && !canEdit(m)) && !without.includes(m.id));
  const pick = (m: MediaItem) => (many ? setChosen((c) => (c.some((x) => x.id === m.id) ? c.filter((x) => x.id !== m.id) : [...c, m].slice(0, most))) : onUse([m]));
  const upload = (files: FileList | null) => {
    let known = all ?? [];
    void run(() => addFiles(files, setStep, post, (m) => {
      onAdded?.();
      if (!many) return onUse([m]);
      known = [m, ...known];
      set(known);
      setChosen((c) => [...c, m].slice(0, most));
    }));
  };
  return (
    <Dialog title={TITLES[use]} onClose={onClose} wide>
      {!data ? <Loading error={error} /> : (
        <>
          {use === "scenes" && <p className="help">Each picture or video becomes a scene, in the order in which you choose them. At most eleven. Of a long video, you choose the part afterwards.</p>}
          {chat && <p className="help">The assistant can look at them, and put them into a post or a video for you.</p>}
          {post && !chat && <p className="help">They appear in the post in the order in which you choose them. Many networks take only one video, without pictures beside it.</p>}
          {!data.length && <Notice>There is nothing {without.length ? "else " : ""}here yet. {use === "film" ? "Add a video from this device." : <>Add photos{!still && " or videos"} from this device, or make pictures on the page Pictures.</>}</Notice>}
          <div className="pick">
            {data.map((m) => {
              const n = chosen.findIndex((x) => x.id === m.id);
              return (
                <button key={m.id} type="button" className="plain" aria-pressed={many ? n >= 0 : undefined} aria-label={`${many ? "Choose" : "Use"}${isFilm(m) ? " video" : ""}: ${m.alt || m.name}`} onClick={() => pick(m)}>
                  {isFilm(m) ? <><video src={`${mediaUrl(m)}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} /><span className="long">▶{m.seconds !== null && ` ${showLength(m.seconds)}`}</span></> : <img src={mediaUrl(m)} alt="" loading="lazy" />}
                  {n >= 0 && <span className="count">{n + 1}</span>}
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="actions">
        <UploadButton busy={busy} step={step} many={many} disabled={!data} accept={still ? PHOTOS : use === "film" ? FILMS : post ? POST_FILES : `${PHOTOS},${FILMS}`} onFiles={upload}>{use === "film" ? "Add a video from this device" : still ? "Add a picture from this device" : "Add pictures or videos from this device"}</UploadButton>
        {use === "film" && <Button disabled={busy} onClick={() => onUse([])}>Start with an empty video</Button>}
        {many && <Button kind="primary" disabled={!chosen.length || busy} onClick={() => onUse(chosen)}>{chat ? (chosen.length ? `Add ${chosen.length} to the message` : "Add to the message") : post ? (chosen.length ? `Put ${chosen.length} in the post` : "Put in the post") : chosen.length ? `Start with ${chosen.length} ${chosen.length === 1 ? "scene" : "scenes"}` : "Start"}</Button>}
      </div>
    </Dialog>
  );
}

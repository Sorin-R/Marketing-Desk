/** What the owner adds to a message in the chat: with the button +, by dropping it, or by pasting it. */
import { type ClipboardEvent, type DragEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Attach, type Attached, MOST_ATTACHED, MOST_FILE } from "../shared/attach.ts";
import type { Connection, MediaItem } from "../shared/types.ts";
import { api, errorText } from "./api.ts";
import { showSize } from "./format.ts";
import { Icon } from "./icons.tsx";
import { MediaThumb, mediaUrl } from "./posts.tsx";
import { Link } from "./router.tsx";
import { Menu, useToast } from "./ui.tsx";
import { addFiles, FILMS, isFilm, looksLikeFilm, PHOTOS, PicturePicker, readyForPost, showLength } from "./uploads.tsx";
import { viewOf } from "./video/view.ts";

const FILES = ".pdf,.docx,.xlsx,.pptx,.csv,.tsv,.txt,.md,.json,.html,.htm,.xml,.srt,.vtt,application/pdf,text/*";

/** One thing beside the words. Until "send" is there, it is still on its way, or it did not work. */
export interface Added { key: number; name: string; icon: "pictures" | "videos" | "file"; step: string; error?: string; send: Attach | null; shown: Attached | null }
type Result = { send: Attach; shown: Attached };
type Say = (what: string) => void;

const form = (blob: Blob, name: string) => { const f = new FormData(); f.set("file", blob, name); return f; };
/** A picture or video that is in the app, with the small copy for the AI. */
async function withView(item: MediaItem, say: Say, stop: AbortSignal): Promise<Result> {
  const m = await readyForPost(item, say, stop);
  stop.throwIfAborted();
  say("Making a small copy for the AI…");
  // Without it, the AI only knows the name. That is no reason to refuse the file.
  const view = await viewOf(m).then((b) => api.post<{ id: number }>("/chats/views", form(b, "view.jpg"))).then((r) => r.id, () => null);
  const kind = isFilm(m) ? "video" : "picture";
  return { send: { kind, id: m.id, view }, shown: { kind, id: m.id, name: m.name, media: m } };
}

let keys = 0;
export function useAdded() {
  const [list, setList] = useState<Added[]>([]);
  const now = useRef(list);
  now.current = list;
  const running = useRef(new Map<number, AbortController>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const toast = useToast();
  useEffect(() => () => { for (const c of running.current.values()) c.abort(); }, []);

  // One after the other: a long video would make the others slower, not faster.
  const start = useCallback((things: { name: string; icon: Added["icon"]; work: (say: Say, stop: AbortSignal) => Promise<Result> }[]) => {
    const free = MOST_ATTACHED - now.current.length;
    if (things.length > free) toast(`A message can have ${MOST_ATTACHED} things beside the words at most.`, true);
    const mine = things.slice(0, Math.max(0, free)).map((t) => ({ ...t, key: ++keys }));
    setList((l) => [...l, ...mine.map(({ key, name, icon }): Added => ({ key, name, icon, step: "Waiting…", send: null, shown: null }))]);
    for (const { key, work } of mine) {
      const stop = new AbortController();
      running.current.set(key, stop);
      const change = (part: Partial<Added>) => setList((l) => l.map((a) => (a.key === key ? { ...a, ...part } : a)));
      queue.current = queue.current.then(async () => {
        if (stop.signal.aborted) return;
        try {
          change({ step: "Adding…" });
          const r = await work((step) => change({ step }), stop.signal);
          if (stop.signal.aborted) forget(r.send);
          else change({ ...r, name: r.shown.name, step: "" });
        } catch (e) {
          if (!stop.signal.aborted) change({ step: "", error: errorText(e) });
        } finally {
          running.current.delete(key);
        }
      });
    }
  }, [toast]);

  const files = useCallback((given: Iterable<File> | null) => start([...(given ?? [])].map((file) => {
    const film = looksLikeFilm(file), photo = !film && file.type.startsWith("image/");
    if (film || photo) {
      return { name: file.name, icon: film ? "videos" as const : "pictures" as const, work: async (say: Say, stop: AbortSignal) => {
        let item: MediaItem | null = null;
        await addFiles([file], say, true, (m) => { item = m; });
        return withView(item!, say, stop);
      } };
    }
    return { name: file.name, icon: "file" as const, work: async () => {
      if (file.size > MOST_FILE) throw new Error("This file is larger than 10 MB. Add a smaller one, or only the pages that matter.");
      const shown = await api.post<Attached>("/chats/files", form(file, file.name));
      return { send: { kind: "file" as const, id: shown.id }, shown };
    } };
  })), [start]);
  const media = useCallback((items: MediaItem[]) => start(items.map((m) => ({ name: m.name, icon: isFilm(m) ? "videos" as const : "pictures" as const, work: (say: Say, stop: AbortSignal) => withView(m, say, stop) }))), [start]);
  const remove = useCallback((key: number) => {
    running.current.get(key)?.abort();
    const send = now.current.find((a) => a.key === key)?.send;
    if (send) forget(send);
    setList((l) => l.filter((a) => a.key !== key));
  }, []);
  /** From another page, or back again because the message could not be sent. */
  const put = useCallback((things: Added[]) => setList(things.map((a) => ({ ...a, key: ++keys }))), []);
  return { list, waiting: list.some((a) => !a.send && !a.error), ready: list.filter((a) => a.send), files, media, remove, put };
}
export type AddedThings = ReturnType<typeof useAdded>;
/** Taken out before the message was sent. A picture stays on the page Pictures, only its small copy goes. */
function forget(a: Attach): void {
  const id = a.kind === "file" ? a.id : a.view;
  if (id !== null) void api.delete(`/chats/files/${id}`).catch(() => undefined);
}

/** The button + and what it opens. */
export function AddButton({ added, disabled }: { added: AddedThings; disabled?: boolean }) {
  const [picking, setPicking] = useState(false);
  const field = useRef<Record<string, HTMLInputElement | null>>({});
  const input = (key: string, accept: string) => <input ref={(e) => { field.current[key] = e; }} type="file" hidden multiple accept={accept} data-adds={key} onChange={(e) => { added.files(e.target.files); e.target.value = ""; }} />;
  const from = (key: string) => () => field.current[key]?.click();
  if (disabled) return null;
  return (
    <>
      <Menu className="icon-button add-things" label="Add files, pictures or videos" button={<Icon name="plus" />} groups={[
        { items: [
          { key: "files", label: "Files", note: "PDF, Word, Excel, PowerPoint, text", icon: "file", pick: from("files") },
          { key: "pictures", label: "Pictures", note: "From this device", icon: "pictures", pick: from("pictures") },
          { key: "videos", label: "Videos", note: "From this device", icon: "videos", pick: from("videos") },
          { key: "mine", label: "Pictures and videos in the app", note: "Added or made here before", icon: "list", pick: () => setPicking(true) },
        ] },
      ]} />
      {input("files", FILES)}{input("pictures", `${PHOTOS},image/gif`)}{input("videos", FILMS)}
      {picking && <PicturePicker use="chat" without={added.list.flatMap((a) => (a.shown && "media" in a.shown ? [a.shown.id] : []))} most={MOST_ATTACHED - added.list.length} onClose={() => setPicking(false)} onUse={(items) => { setPicking(false); added.media(items); }} />}
    </>
  );
}

function Thing({ shown, icon, name, small, bad, children }: { shown: Attached | null; icon: Added["icon"]; name: string; small: ReactNode; bad?: boolean; children?: ReactNode }) {
  const media = shown && "media" in shown ? shown.media : null;
  return (
    <li className={`thing ${bad ? "bad" : ""}`}>
      <span className="thing-face">{media ? <MediaThumb item={media} /> : <Icon name={icon} />}</span>
      <span className="thing-words"><span className="thing-name" title={name}>{name}</span><span className="thing-small">{small}</span></span>
      {children}
    </li>
  );
}
const KINDS = { pictures: "Picture", videos: "Video", file: "File" } as const;
function about(a: Attached): string {
  if (a.kind === "file") return `${a.pdf ? "PDF, " : ""}${showSize(a.size)}${a.cut ? ", only the first part" : ""}`;
  if (!a.media) return "Deleted";
  return a.kind === "video" ? `Video${a.media.seconds === null ? "" : `, ${showLength(a.media.seconds)}`}` : "Picture";
}

/** Above the words, before the message is sent. */
export function AddedList({ added, model }: { added: AddedThings; model: Connection | null }) {
  const { list } = added;
  if (!list.length) return null;
  const seen = list.some((a) => a.icon === "pictures" || a.icon === "videos"), pdf = list.some((a) => a.shown?.kind === "file" && a.shown.pdf);
  const blind = model && seen && model.capabilities.vision !== true, noPdf = model && pdf && !model.readsPdf;
  return (
    <div className="added">
      <ul className="things" aria-label="Added to this message">
        {list.map((a) => (
          <Thing key={a.key} shown={a.shown} icon={a.icon} name={a.name} bad={!!a.error} small={a.error ? <>Not added. {a.error}</> : a.shown ? about(a.shown) : <span role="status"><span className="spinner" aria-hidden />{a.step}</span>}>
            <button type="button" className="thing-off" aria-label={`Take out: ${KINDS[a.icon]} ${a.name}`} title="Take out" onClick={() => added.remove(a.key)}><Icon name="close" /></button>
          </Thing>
        ))}
      </ul>
      {(blind || noPdf) && (
        <p className="help warn-text">
          {blind && <>{model.model} {model.capabilities.vision === false ? "cannot look at pictures" : "was not tested with pictures yet"}, so it only gets their names. </>}
          {noPdf && <>{blind ? "It" : model.model} cannot open PDF files. </>}
          Choose another model below{noPdf ? ", or add the file as Word or text" : ""}.{blind && <> <Link to="/settings">Test it in Settings</Link></>}
        </p>
      )}
    </div>
  );
}

/** In a message that was sent: what can be seen first, then the names of the rest. */
export function SentList({ list }: { list: Attached[] }) {
  const seen = list.flatMap((a) => ("media" in a && a.media ? [a.media] : [])), rest = list.filter((a) => !("media" in a && a.media));
  return (
    <>
      {seen.length > 0 && (
        <ul className={`things sent ${seen.length > 1 ? "several" : ""}`} aria-label="Pictures and videos of this message">
          {seen.map((m) => (
            <li key={m.id} className="sent-media">
              <a href={mediaUrl(m)} target="_blank" rel="noreferrer" title={isFilm(m) ? `Watch ${m.name}` : m.alt || m.name}>
                <MediaThumb item={m} />
                {isFilm(m) && <span className="sent-play"><Icon name="videos" />{m.seconds !== null && showLength(m.seconds)}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
      {rest.length > 0 && <ul className="things sent" aria-label="Files of this message">{rest.map((a, i) => <Thing key={i} shown={a} icon={a.kind === "picture" ? "pictures" : a.kind === "video" ? "videos" : "file"} name={a.name} small={about(a)} />)}</ul>}
    </>
  );
}

/** Files that are dropped somewhere on this part of the page, or pasted into the text. */
export function useDrop(files: (list: FileList) => void): { over: boolean; drop: object; paste: (e: ClipboardEvent) => void } {
  const [over, setOver] = useState(false);
  const has = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  return {
    over,
    drop: {
      onDragOver: (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(true); },
      onDragLeave: (e: DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
      onDrop: (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); setOver(false); files(e.dataTransfer.files); },
    },
    // Word and Excel put a picture of the text beside the text. There, the text is meant.
    paste: (e) => { if (!e.clipboardData.files.length || e.clipboardData.types.includes("text/plain")) return; e.preventDefault(); files(e.clipboardData.files); },
  };
}
export const DropHere = () => <div className="drop-here" aria-hidden><Icon name="plus" />Drop files, pictures or videos here</div>;

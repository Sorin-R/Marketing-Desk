/** Say what a post should be about, look at the words, and get a draft for every channel. */
import { useState } from "react";
import type { MediaItem, SpokenPost } from "../shared/types.ts";
import { api } from "./api.ts";
import { Icon } from "./icons.tsx";
import { mediaUrl } from "./posts.tsx";
import { go } from "./router.tsx";
import { useSpeech } from "./speech.tsx";
import { Button, Dialog, Field, useAction, useToast } from "./ui.tsx";
import { addFiles, PHOTOS, UploadButton } from "./uploads.tsx";

const MOST_PHOTOS = 10;

export function SpeakDialog({ onClose }: { onClose: () => void }) {
  const [words, setWords] = useState("");
  const [photos, setPhotos] = useState<MediaItem[]>([]);
  const [writing, write] = useAction();
  const [adding, add] = useAction();
  const [step, setStep] = useState("");
  const toast = useToast();
  const speech = useSpeech((said) => setWords((old) => [old.trimEnd(), said].filter(Boolean).join(old.trim() ? "\n" : "")));
  const send = () => void write(async () => {
    const here = location.pathname;
    const done = await api.post<SpokenPost>("/posts/spoken", { words, media: photos.map((p) => p.id) });
    toast(["The draft is ready. Nothing goes online without your yes.", ...done.notes].join("\n"));
    // Whoever went to another page in the meantime stays there.
    if (location.pathname === here) { onClose(); go(`/posts/${done.postId}`); }
  });
  return (
    <Dialog title="Speak a post" icon="mic" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (words.trim().length > 2 && !speech.active && !adding) send(); }}>
        <p className="muted">Say what is new, as you would tell a friend. You can also name a time or a channel, for example “on Friday at six, only on Facebook”.</p>
        <div className="speak-bar">{speech.button}{speech.active ? speech.status : <span className="muted">{words ? "Press to say more" : "Press and speak"}</span>}</div>
        {speech.trouble}
        <Field label="What you said" help="Correct it if a name or a number is wrong. You can also just type." wide>{(p) => <textarea {...p} rows={5} maxLength={8000} value={words} disabled={writing} onChange={(e) => setWords(e.target.value)} />}</Field>
        {photos.length > 0 && <ul className="speak-photos">{photos.map((m) => <li key={m.id}><img src={mediaUrl(m)} alt={m.alt || m.name} /><button type="button" className="thing-off" disabled={writing} aria-label={`Leave out ${m.name}`} onClick={() => setPhotos(photos.filter((x) => x.id !== m.id))}><Icon name="close" /></button></li>)}</ul>}
        <div className="actions">
          <UploadButton busy={adding} step={step} accept={PHOTOS} disabled={writing || photos.length >= MOST_PHOTOS} onFiles={(files) => void add(() => addFiles([...(files ?? [])].slice(0, MOST_PHOTOS - photos.length), setStep, true, (m) => setPhotos((old) => [...old.filter((x) => x.id !== m.id), m])))}>Add photos</UploadButton>
          <Button type="submit" kind="primary" busy={writing} disabled={words.trim().length < 3 || speech.active || adding}>Write the post</Button>
        </div>
        <p className="help" role="status">{writing ? "Your AI writes a version for every channel. This takes up to a minute." : "Your AI writes a version for every channel, and the draft waits for your yes. Instagram needs a photo."}</p>
      </form>
    </Dialog>
  );
}

export function SpeakButton({ chip }: { /** As one of the ideas under the field on Home. */ chip?: boolean }) {
  const [open, setOpen] = useState(false);
  const inside = <><Icon name="mic" />Speak a post</>;
  return <>{chip ? <button type="button" className="idea" onClick={() => setOpen(true)}>{inside}</button> : <Button onClick={() => setOpen(true)}>{inside}</Button>}{open && <SpeakDialog onClose={() => setOpen(false)} />}</>;
}

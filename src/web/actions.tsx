import { useState } from "react";
import type { Post } from "../shared/types.ts";
import { api } from "./api.ts";
import { postName } from "./format.ts";
import { OnlineDialog } from "./online.tsx";
import { forCopy } from "./options.tsx";
import { go, Link } from "./router.tsx";
import { Button, ConfirmButton, useAction, useToast } from "./ui.tsx";

/** Edit, copy and delete, wherever a post is shown. What Edit does depends on how far the post has come. */
export function PostActions({ post, onChange, onDeleted }: { post: Post; onChange: (p: Post) => void; onDeleted: () => void }) {
  const [busy, run] = useAction();
  const toast = useToast();
  const [doing, setDoing] = useState<"edit" | "remove" | null>(null);
  const online = post.targets.some((t) => t.online);
  const open = post.status === "draft" || post.status === "review";
  const waiting = post.status === "approved" && post.targets.some((t) => t.status === "queued" || t.status === "missed" || t.status === "assist");
  const name = postName(post);
  const takeBack = () => run(async () => { onChange(await api.post<Post>(`/posts/${post.id}/withdraw`)); go(`/posts/${post.id}`); });
  const copy = () => go("/posts/new", { state: { copy: { title: post.title, campaign: post.campaign, text: post.text, media: post.media, targets: post.targets.map(({ network, accountId, text, title, options, media }) => ({ network, accountId, text, title, options: forCopy(network, options), media: media && media.map((m) => m.id).join() !== post.media.map((m) => m.id).join() ? media : null })), scheduledLocal: null } } });
  return (
    <div className="actions start" role="group" aria-label={`Actions for ${name}`}>
      {open && <Link to={`/posts/${post.id}`} className="button normal">Edit</Link>}
      {waiting && <ConfirmButton kind="normal" busy={busy} question="This post is approved and waits for its time. If you edit it, the app takes it back. It goes out only after you approve it again." confirm="Take back and edit" tone="primary" onConfirm={() => void takeBack()}>Edit</ConfirmButton>}
      {online && <Button onClick={() => setDoing("edit")}>{open || waiting ? "Edit what is online" : "Edit"}</Button>}
      <Button kind={open || waiting || online ? "quiet" : "normal"} onClick={copy}>Make a copy</Button>
      {online ? <Button kind="quiet" onClick={() => setDoing("remove")}>Delete</Button>
        : <ConfirmButton busy={busy} question={waiting ? `Delete “${name}”? It will not be published.` : `Delete “${name}”${open ? "" : " and its results"} from this app? This cannot be undone.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/posts/${post.id}`); toast("Deleted."); onDeleted(); })}>Delete</ConfirmButton>}
      {doing && <OnlineDialog what={doing} post={post} onChange={onChange} onClose={() => setDoing(null)} onDeleted={onDeleted} />}
    </div>
  );
}

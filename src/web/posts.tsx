import { useState } from "react";
import type { PostCheck } from "../shared/check.ts";
import { hasXLink, textLength, textLimit } from "../shared/limits.ts";
import { filesFor, filesInUse, hasOf } from "../shared/options.ts";
import { composeUrl, type Network } from "../shared/networks.ts";
import { pictureFor } from "../shared/pictures.ts";
import { hasNumbers } from "../shared/results.ts";
import { X_PRICE } from "../shared/signin.ts";
import type { Account, Limits, MediaItem, Post, Target } from "../shared/types.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { postName, showLocal, showMoment } from "./format.ts";
import { apiAddress } from "./here.ts";
import { OptionLines } from "./options.tsx";
import { PostResult } from "./results.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, copyText, Dialog, Field, Notice, StatusBadge, TARGET_STATUS, useAction, useLoad, useToast } from "./ui.tsx";

export const mediaUrl = (m: Pick<MediaItem, "id">) => apiAddress(`/media/${m.id}`);

export function MediaThumb({ item, play }: { item: MediaItem; /** A video can be watched here, with its sound. */ play?: boolean }) {
  return item.mime.startsWith("video/") ? <video src={mediaUrl(item)} {...(play ? { controls: true } : { muted: true })} preload="metadata" aria-label={item.alt || item.name} /> : <img src={mediaUrl(item)} alt={item.alt || item.name} loading="lazy" />;
}

export function Counter({ text, network, account, limits, hasMedia = false }: { text: string; network?: Network; account?: Account; /** Other limits than those of a post. */ limits?: Pick<Limits, "text" | "count">; hasMedia?: boolean }) {
  const limit = limits ? limits.text : account ? textLimit(account.limits, hasMedia) : network?.limit;
  const length = textLength(text, limits ?? account?.limits ?? {});
  return <span className={`counter ${limit !== undefined && length > limit ? "bad-text" : "muted"}`}>{length}{limit !== undefined && ` of ${account || limits ? "" : "about "}${limit}`} characters</span>;
}

/** Most networks have no title. It is shown only where it will really appear. */
export const usesTitle = (t: Pick<Target, "network" | "accountId"> & { assisted?: boolean }, accounts: Account[], networkById: Map<string, Network>) => {
  if (t.assisted ?? t.accountId === null) return !!networkById.get(t.network)?.compose?.includes("{title}");
  const limits = accounts.find((a) => a.id === t.accountId)?.limits;
  return !!(limits?.needsTitle || limits?.title);
};

/** X is the only network that takes money for a post. The owner should know before saying yes. */
const costAtX = (text: string, media: MediaItem[]) => {
  const link = hasXLink(text);
  const cents = 100 * ((link ? X_PRICE.postWithLink : X_PRICE.post) + X_PRICE.altText * media.filter((m) => m.alt && m.mime.startsWith("image/")).length);
  return `X charges about ${Number(cents.toFixed(1))} cents for this post${link ? `, because it has a link. Without the link it would be about ${Number((cents - 100 * (X_PRICE.postWithLink - X_PRICE.post)).toFixed(1))} cents` : ""}.`;
};

/** What the app noticed. It only points something out. */
function Checked({ check, error, onSkip }: { check: PostCheck | null; error: string | null; /** Null when nobody has to wait. */ onSkip: (() => void) | null }) {
  if (!check && !error) {
    return <div className="row between" role="status"><span className="muted"><span className="spinner" aria-hidden /> Looking for mistakes. This can take half a minute.</span>{onSkip && <Button onClick={onSkip}>Do not wait</Button>}</div>;
  }
  const missing = error ?? (check!.facts === "failed" ? (check!.note ?? "Something went wrong.") : null);
  return (
    <div className="stack" role="status">
      {!!check?.warnings.length && (
        <Notice kind="warn" title="Please check this first">
          <ul>{check.warnings.map((w) => <li key={w.say}>{w.say}</li>)}</ul>
          {check.warnings.some((w) => w.kind === "fact") && <p>Is the post right, and your <Link to="/business">Business page</Link> wrong? Then correct it there, so that the next posts are right too.</p>}
        </Notice>
      )}
      {check?.warnings.length === 0 && !missing && <p className="help">{check.facts === "done" ? "Checked. The app found nothing that looks wrong, but it can miss things. Please read the post yourself." : "Links, dates and strong words are checked. Nothing looks wrong."}</p>}
      {missing && <p className="help">The facts were not checked this time. {missing}</p>}
      {check?.facts === "no-ai" && <p className="help">With an AI model, the app also compares opening hours, prices and offers with your Business page. You can add one in <Link to="/settings">Settings</Link>.</p>}
    </div>
  );
}

/** The files as one channel gets them, with its cover, or the PDF that it gets instead. */
export function FilesThere({ post, target: t }: { post: Pick<Post, "media">; target: Target }) {
  if (t.paper) return <p><a href={mediaUrl(t.paper)} target="_blank" rel="noreferrer">{t.paper.name}</a> <span className="muted">goes out as a document{filesFor(post, t).length > 0 && ", without the pictures"}</span></p>;
  const all = filesFor(post, t), files = t.settled.as === "story" ? all.slice(0, 1) : all;
  if (!files.length && !t.cover) return null;
  return (
    <div className="thumbs whole">
      {files.map((m) => <MediaThumb key={m.id} item={pictureFor(t.network, m, t.settled)} play />)}
      {t.cover && <figure><MediaThumb item={t.cover} /><figcaption>Cover</figcaption></figure>}
    </div>
  );
}

/** The last look before something becomes public: every text, every place, the exact time. */
export function ApproveDialog({ post, onClose, onDone }: { post: Post; onClose: () => void; onDone: (post: Post) => void }) {
  const { settings, state, accounts, networkById } = useApp();
  const [busy, run] = useAction();
  const toast = useToast();
  const open = post.targets.filter((t) => t.status === "idle");
  const problems = open.flatMap((t) => t.problems);
  const automatic = open.filter((t) => !t.assisted);
  const byHand = open.length > 0 && !automatic.length;
  const ready = !problems.length && open.length > 0;
  const { data: check, error: unchecked } = useLoad(() => (ready ? api.post<PostCheck>(`/posts/${post.id}/check`) : new Promise<PostCheck>(() => undefined)), [post.id, post.updatedAt, ready]);
  const [impatient, setImpatient] = useState(false);
  const waiting = ready && !check && !unchecked && !impatient;
  const when = post.scheduledLocal ? `on ${showLocal(post.scheduledLocal, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : "now";
  const approve = () =>
    run(async () => {
      const next = await api.post<Post>(`/posts/${post.id}/approve`, { updatedAt: post.updatedAt });
      toast(settings.paused ? "Approved. It waits, because publishing is stopped." : post.scheduledLocal ? "Approved and planned." : byHand ? "Approved. Now publish it on each network." : "Approved. Publishing now.");
      onDone(next);
    });
  return (
    <Dialog title="Approve this post" onClose={onClose} wide>
      <p>{byHand ? "It will be ready for you to publish by hand" : "It will be published"} <strong>{when}</strong>{post.scheduledLocal && <span className="muted"> ({settings.timezone})</span>}, exactly as shown here.</p>
      {settings.paused && <Notice kind="warn">Publishing is stopped at the moment. The post waits until you start it again.</Notice>}
      {problems.length > 0 && <Notice kind="bad" title="Fix this first"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
      {!open.length && <Notice kind="warn">Choose at least one channel first.</Notice>}
      <ul className="approve-list">
        {open.map((t) => (
          <li key={t.id}>
            <div className="row"><strong>{t.networkName}</strong><span className="muted">{t.assisted ? "You press Publish there" : t.accountLabel}</span></div>
            {(t.title ?? post.title) && usesTitle(t, accounts, networkById) && <p className="post-title">{t.title ?? post.title}</p>}
            {t.settled.as !== "story" && <p className="post-text">{t.marked ?? t.text ?? post.text}</p>}
            {t.settled.as !== "story" && t.marked !== null && <p className="help">The link to your website has a mark. Your visitor counter can then show who came from this post.</p>}
            <FilesThere post={post} target={t} />
            <OptionLines target={t} has={hasOf(t.paper ? [] : filesFor(post, t))} />
            {t.hints.filter((h) => !t.problems.some((p) => p.endsWith(h.say))).map((h) => <p key={h.say} className="help">{h.say}</p>)}
            {t.network === "instagram" && !t.assisted && filesFor(post, t).some((m) => m.ai) && <p className="help">The app tells Instagram that something here was made with AI. Instagram may show a label.</p>}
            {["pinterest", "youtube", "tiktok", "x"].includes(t.network) && !t.assisted && filesFor(post, t).some((m) => m.ai) && <p className="help">The app tells {t.networkName} that something here was made with AI.</p>}
            {!t.assisted && accounts.find((a) => a.id === t.accountId)?.limits.approve && <p className="help">{accounts.find((a) => a.id === t.accountId)!.limits.approve}</p>}
            {t.network === "x" && !t.assisted && <p className="help">{costAtX(t.text ?? post.text, filesFor(post, t))}</p>}
          </li>
        ))}
      </ul>
      {state.mode === "computer" && post.scheduledLocal && automatic.length > 0 && <Notice>Keep this computer on and the app open at that time. If it is off, the app asks you what to do when it starts again.</Notice>}
      {ready && <Checked check={check} error={unchecked} onSkip={impatient ? null : () => setImpatient(true)} />}
      <div className="actions">
        <Button onClick={onClose}>Not yet</Button>
        <Button kind="primary" busy={busy} disabled={!ready || waiting} onClick={() => void approve()}>{post.scheduledLocal ? "Approve and plan" : byHand ? "Approve" : "Approve and publish now"}</Button>
      </div>
    </Dialog>
  );
}

/** Helps a person publish on networks that allow no automatic posting. */
export function AssistPanel({ post, target, onChange }: { post: Post; target: Target; onChange: (post: Post) => void }) {
  const { networkById } = useApp();
  const n = networkById.get(target.network);
  const [link, setLink] = useState("");
  const [busy, run] = useAction();
  const toast = useToast();
  const text = target.marked ?? target.text ?? post.text;
  const media = filesFor(post, target).map((m) => pictureFor(target.network, m, target.settled));
  const title = target.title ?? post.title;
  const act = (action: "posted" | "skip") => run(async () => onChange(await api.post<Post>(`/targets/${target.id}`, { action, ...(link.trim() && { url: link.trim() }) })));
  const share = () =>
    run(async () => {
      const files = await Promise.all(media.map(async (m) => new File([await (await fetch(mediaUrl(m))).blob()], m.name, { type: m.mime })));
      const data: ShareData = { text, ...(title && { title }), ...(files.length && navigator.canShare?.({ files }) && { files }) };
      await navigator.share(data).catch((e: Error) => { if (e.name !== "AbortError") throw e; });
    });
  const url = n ? composeUrl(n, { text, title }) : null;
  // The app has brought it to the network already. Only the last step is left, and it happens there.
  const waits = !target.assisted;
  return (
    <div className="assist">
      <ol>
        <li>
          <span>Copy the text.</span>
          <Button onClick={() => void run(async () => { await copyText(text); toast("Text copied."); })}>Copy text</Button>
          {title && <Button kind="quiet" onClick={() => void run(async () => { await copyText(title); toast("Title copied."); })}>Copy title</Button>}
        </li>
        {media.length > 0 && !waits && <li><span>Save the files.</span>{media.map((m) => <a key={m.id} className="button normal" href={`${mediaUrl(m)}?download`} download={m.name}>Save {m.name}</a>)}</li>}
        {waits ? <li><span>Open the {target.networkName} app on your phone. Tap the message about the video in your inbox, paste the text and post it.</span></li> : <li>
          <span>Open {target.networkName}, paste, check and publish.</span>
          {url && <a className="button primary" href={url} target="_blank" rel="noreferrer">Open {target.networkName}</a>}
          {"share" in navigator && <Button onClick={() => void share()}>Share from this device</Button>}
        </li>}
        <li>
          <span>Come back and mark it.</span>
          <input type="url" aria-label={`Link to the post on ${target.networkName} (optional)`} placeholder="Link to the post (optional)" value={link} onChange={(e) => setLink(e.target.value)} />
          <Button busy={busy} onClick={() => void act("posted")}>I posted it</Button>
          <Button kind="quiet" busy={busy} onClick={() => void act("skip")}>Skip this one</Button>
        </li>
      </ol>
    </div>
  );
}

/** One channel after approval: what happened there, and what the person can do about it. */
export function TargetResult({ post, target: t, onChange, open = false }: { post: Post; target: Target; onChange: (post: Post) => void; open?: boolean }) {
  const [busy, run] = useAction();
  const [link, setLink] = useState<string | null>(null);
  const [tone, label] = TARGET_STATUS[t.status];
  const act = (action: "send" | "posted" | "skip", url?: string) => run(async () => onChange(await api.post<Post>(`/targets/${t.id}`, { action, ...(url && { url }) })));
  return (
    <li className="target">
      <div className="row">
        <strong>{t.networkName}</strong>
        {t.accountLabel && <span className="muted">{t.accountLabel}</span>}
        <Badge tone={tone}>{label}</Badge>
        {t.remoteUrl && t.status !== "removed" && <a href={t.remoteUrl} target="_blank" rel="noreferrer">Open the post</a>}
        {t.status === "removed" ? t.removedAt !== null && <span className="muted">{showMoment(t.removedAt)}</span> : t.editedAt !== null && <span className="muted">Changed {showMoment(t.editedAt)}</span>}
      </div>
      {t.error && <p className={tone === "bad" || t.online ? "bad-text" : "muted"}>{t.error}</p>}
      {open && t.status === "removed" && t.result && hasNumbers(t.result.numbers) && <PostResult target={t.id} name={postName(post)} network={t.networkName} automatic={false} result={{ ...t.result, gone: true }} onChange={() => undefined} />}
      {open && (t.status === "sent" || t.status === "done") && <PostResult target={t.id} name={postName(post)} network={t.networkName} automatic={t.automatic} result={t.result} onChange={() => void api.get<Post>(`/posts/${post.id}`).then(onChange)} />}
      {t.status === "assist" && (open ? <AssistPanel post={post} target={t} onChange={onChange} /> : <Link to={`/posts/${post.id}`} className="button primary">Post it now</Link>)}
      {(t.status === "failed" || t.status === "missed") && (
        <div className="actions start">
          <Button busy={busy} onClick={() => void act("send")}>{t.status === "missed" ? "Publish it now" : "Try again"}</Button>
          <Button kind="quiet" busy={busy} onClick={() => void act("skip")}>Skip</Button>
        </div>
      )}
      {t.status === "unknown" && (
        <>
          <p>Look at your {t.networkName} account. Is the post there?</p>
          <div className="actions start">
            <Button busy={busy} onClick={() => setLink("")}>Yes, it is online</Button>
            <ConfirmButton kind="normal" busy={busy} question={`If the post is already on ${t.networkName}, it will appear twice. Have you checked that it is not there?`} confirm="It is not there. Send again" onConfirm={() => void act("send")}>No, send it again</ConfirmButton>
            <Button kind="quiet" busy={busy} onClick={() => void act("skip")}>Skip</Button>
          </div>
          {link !== null && (
            <div className="row">
              <Field label="Link to the post (optional)">{(p) => <input {...p} type="url" value={link} onChange={(e) => setLink(e.target.value)} />}</Field>
              <Button kind="primary" busy={busy} onClick={() => void act("posted", link)}>Mark as posted</Button>
            </div>
          )}
        </>
      )}
    </li>
  );
}

/** Short view of a post, used on Home and in the chat. */
export function PostCard({ post, onChange, onRemoved }: { post: Post; onChange: (post: Post) => void; onRemoved?: () => void }) {
  const [approving, setApproving] = useState(false);
  const [busy, run] = useAction();
  const problems = post.targets.flatMap((t) => (t.status === "idle" ? t.problems : []));
  const waiting = post.status === "review" || post.status === "draft";
  return (
    <article className="post-card">
      <div className="row">
        <StatusBadge status={post.status} />
        <span className="muted">{post.scheduledLocal ? showLocal(post.scheduledLocal) : waiting ? "As soon as you approve" : ""}</span>
        {post.campaign && <span className="muted">{post.campaign}</span>}
      </div>
      <h3><Link to={`/posts/${post.id}`}>{postName(post)}</Link></h3>
      <p className="post-text clamp">{post.text}</p>
      {filesInUse(post).length > 0 && <div className="thumbs small">{filesInUse(post).map((m) => <MediaThumb key={m.id} item={m} />)}</div>}
      <p className="chips">{post.targets.map((t) => <span key={t.id} className="chip">{t.networkName}</span>)}{!post.targets.length && <span className="muted">No channel chosen yet</span>}</p>
      {problems.length > 0 && <p className="bad-text">{problems.join(" ")}</p>}
      {waiting && (
        <div className="actions start">
          <Button kind="primary" onClick={() => setApproving(true)}>Review and approve</Button>
          <Link to={`/posts/${post.id}`} className="button normal">Edit</Link>
          {onRemoved && <ConfirmButton busy={busy} question={`Delete “${postName(post)}”? This cannot be undone.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/posts/${post.id}`); onRemoved(); })}>Delete</ConfirmButton>}
        </div>
      )}
      {approving && <ApproveDialog post={post} onClose={() => setApproving(false)} onDone={(p) => { setApproving(false); onChange(p); }} />}
    </article>
  );
}

import { type ReactNode, useState } from "react";
import { APP_NAME } from "../shared/app.ts";
import { textProblems } from "../shared/limits.ts";
import type { Post, Target } from "../shared/types.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { Connect } from "./pages/Channels.tsx";
import { Counter, usesTitle } from "./posts.tsx";
import { Button, copyText, Dialog, Field, Notice, useAction, useToast } from "./ui.tsx";

const names = (list: Target[]) => new Intl.ListFormat("en").format([...new Set(list.map((t) => t.networkName))]);
const Where = ({ t }: { t: Target }) => <><strong>{t.networkName}</strong> {t.accountLabel && <span className="muted">{t.accountLabel}</span>}</>;

/**
 * Changes or deletes a post that is online. It always asks first in which channels, then shows exactly what
 * will happen. What only a person can do on the network itself comes last, together with what went wrong.
 */
export function OnlineDialog({ what, post, onChange, onClose, onDeleted }: { what: "edit" | "remove"; post: Post; onChange: (p: Post) => void; onClose: () => void; onDeleted: () => void }) {
  const { accounts, connectors, networkById } = useApp();
  const toast = useToast();
  const [busy, run] = useAction();
  const [step, setStep] = useState<"choose" | "look" | "rest">("choose");
  const by = (way: "app" | "hand" | "no") => post.targets.filter((t) => t.online?.[what].by === way);
  const [chosen, setChosen] = useState<number[]>(() => (what === "edit" && by("app").length + by("hand").length === 1 ? [...by("app"), ...by("hand")].map((t) => t.id) : []));
  /** The post in this app counts as a place too. */
  const [here, setHere] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { title: string; text: string }>>({});
  /** What the person still has to do, or what failed. Kept apart, because a deleted post is no longer online. */
  const [rest, setRest] = useState<number[]>([]);
  const [connecting, setConnecting] = useState<Target | null>(null);
  const picked = post.targets.filter((t) => chosen.includes(t.id));
  const isApp = (t: Target) => t.online?.[what].by === "app";
  const automatic = picked.filter(isApp);
  const byHand = picked.filter((t) => !isApp(t));
  const total = picked.length + (here ? 1 : 0);

  const current = (t: Target) => ({ title: t.title ?? post.title, text: t.text ?? post.text });
  const keyOf = (t: Target) => JSON.stringify([current(t).text, usesTitle(t, accounts, networkById) ? current(t).title : null]);
  const next = (t: Target) => drafts[keyOf(t)] ?? current(t);
  const isNew = (t: Target) => next(t).text !== current(t).text || next(t).title !== current(t).title;
  const accountOf = (t: Target) => accounts.find((a) => a.id === t.accountId);
  const problems = picked.filter(isNew).flatMap((t) => (!next(t).text.trim() ? [`${t.networkName}: the text is empty.`] : isApp(t) && accountOf(t) ? textProblems(t.networkName, accountOf(t)!.limits, next(t), t.online!.media ? 1 : 0) : []));

  const deleteHere = async () => {
    await api.delete(`/posts/${post.id}`);
    toast("Deleted.");
    onDeleted();
  };
  const send = (list: Target[], hand: boolean) =>
    what === "remove" ? api.post<Post>(`/posts/${post.id}/online/remove`, { targets: list.map((t) => t.id), byHand: hand })
      : api.post<Post>(`/posts/${post.id}/online/edit`, { changes: list.map((t) => ({ target: t.id, ...next(t) })), byHand: hand });
  const failed = (p: Post, t: Target) => {
    const now = p.targets.find((x) => x.id === t.id)!;
    return what === "remove" ? now.status !== "removed" : now.error !== null;
  };
  /** The new texts of what is still open have to survive that the post changed. */
  const [open, setOpen] = useState<Record<number, { title: string; text: string }>>({});
  const act = () =>
    run(async () => {
      const mine = what === "edit" ? automatic.filter(isNew) : automatic;
      const theirs = what === "edit" ? byHand.filter(isNew) : byHand;
      const after = mine.length ? await send(mine, false) : post;
      const left = [...mine.filter((t) => failed(after, t)), ...theirs];
      if (here && !left.length) return deleteHere();
      setOpen(Object.fromEntries(left.map((t) => [t.id, next(t)])));
      setRest(left.map((t) => t.id));
      onChange(after);
      if (left.length) return setStep("rest");
      toast(what === "edit" ? `Changed on ${names(mine)}.` : `Deleted from ${names(mine)}.`);
      onClose();
    });
  const again = (t: Target, hand: boolean) =>
    run(async () => {
      const after = what === "remove" ? await send([t], hand) : await api.post<Post>(`/posts/${post.id}/online/edit`, { changes: [{ target: t.id, ...open[t.id]! }], byHand: hand });
      const left = failed(after, t) ? rest : rest.filter((id) => id !== t.id);
      if (!left.length && here) return deleteHere();
      setRest(left);
      onChange(after);
      if (left.length) return;
      toast(what === "edit" ? "All changes are done." : "Deleted everywhere you chose.");
      onClose();
    });

  // A new key can be made right here. Afterwards the list of what is left is still open, with Try again.
  const connectorOf = (t: Target) => connectors.find((c) => c.network === t.network);
  if (connecting) return <Connect connector={connectorOf(connecting)!} missing={connecting.error?.match(/\b(?:instagram|pages|threads)_[a-z_]+\b/)?.slice(0, 1)} onClose={() => setConnecting(null)} />;

  if (step === "rest") {
    return (
      <Dialog title={what === "edit" ? "Still to change" : "Still to delete"} onClose={onClose} wide>
        <ul className="targets">
          {post.targets.filter((t) => rest.includes(t.id)).map((t) => {
            const way = t.online?.[what];
            const newKey = way?.by === "app" && !!connectorOf(t) && /connect again/i.test(t.error ?? "");
            return (
              <li key={t.id} className="target">
                <div><Where t={t} /></div>
                {t.error && way?.by !== "hand" ? <p className="bad-text">{t.error}</p> : <p>{way?.note ?? `${what === "edit" ? "Change" : "Delete"} it yourself on ${t.networkName}.`}</p>}
                <div className="actions start">
                  {newKey && <Button kind="primary" onClick={() => setConnecting(t)}>Connect again</Button>}
                  {way?.by === "app" && <Button kind={newKey ? "normal" : "primary"} busy={busy} onClick={() => void again(t, false)}>Try again</Button>}
                  {what === "edit" && <Button onClick={() => void run(async () => { await copyText(open[t.id]!.text); toast("New text copied."); })}>Copy the new text</Button>}
                  {t.remoteUrl && <a className="button normal" href={t.remoteUrl} target="_blank" rel="noreferrer">Open the post</a>}
                  {way && <Button busy={busy} onClick={() => void again(t, true)}>{what === "edit" ? "I changed it there" : "I deleted it there"}</Button>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="actions">
          <Button onClick={onClose}>Close</Button>
          {here && <Button kind="danger" busy={busy} onClick={() => void run(deleteHere)}>Delete it in {APP_NAME} anyway</Button>}
        </div>
      </Dialog>
    );
  }

  if (step === "look" && what === "remove") {
    const stays = post.targets.filter((t) => t.online && t.online.remove.by !== "no" && !chosen.includes(t.id));
    const line = (key: string | number, where: ReactNode, text: string) => <li key={key}><div>{where}</div><p className="help">{text}</p></li>;
    return (
      <Dialog title="Delete this post?" onClose={onClose}>
        <ul className="plain-list">
          {automatic.map((t) => line(t.id, <Where t={t} />, t.online!.remove.note ?? "The app deletes it there, with its likes and comments."))}
          {byHand.map((t) => line(t.id, <Where t={t} />, "You delete it there yourself. The app helps you in the next step."))}
          {here && line("here", <strong>{APP_NAME}</strong>, `The post, its texts and its results are deleted.${post.targets.some((t) => ["queued", "missed", "assist"].includes(t.status)) ? " Channels that are still waiting will not be published." : ""}`)}
        </ul>
        {here && stays.length > 0 && <Notice kind="warn" title={`It stays online on ${names(stays)}`}>After this, you can change or delete it only there, not from this app.</Notice>}
        <p>This cannot be undone.</p>
        <div className="actions">
          <Button disabled={busy} onClick={() => setStep("choose")}>Back</Button>
          <Button kind="danger" busy={busy} onClick={() => void act()}>{busy ? "Deleting" : automatic.length || here ? "Delete now" : "Next"}</Button>
        </div>
      </Dialog>
    );
  }

  if (step === "look") {
    const groups = [...Map.groupBy(picked, keyOf).entries()];
    return (
      <Dialog title="Change the text" onClose={onClose} wide>
        {groups.map(([key, list]) => {
          const value = next(list[0]!);
          const set = (part: Partial<typeof value>) => setDrafts({ ...drafts, [key]: { ...value, ...part } });
          return (
            <section key={key}>
              {usesTitle(list[0]!, accounts, networkById) && <Field label={`Title for ${names(list)}`}>{(p) => <input {...p} value={value.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} />}</Field>}
              <Field label={`Text for ${names(list)}`}>{(p) => <textarea {...p} rows={groups.length > 1 ? 5 : 9} value={value.text} onChange={(e) => set({ text: e.target.value })} />}</Field>
              {list.map((t) => (
                <div key={t.id} className="help">
                  <span className="row between"><span>{t.networkName} {t.accountLabel}</span><Counter text={value.text} network={networkById.get(t.network)} account={accountOf(t)} hasMedia={t.online!.media} /></span>
                  {t.online!.edit.by === "hand" ? "You put this text in there yourself. The app helps you in the next step." : t.online!.edit.note}
                </div>
              ))}
            </section>
          );
        })}
        {problems.length > 0 && <Notice kind="warn" title="Before this can change"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
        <p className="help">Only the text changes. Pictures and videos stay as they are.</p>
        <div className="actions">
          <Button disabled={busy} onClick={() => setStep("choose")}>Back</Button>
          <Button kind="primary" busy={busy} disabled={problems.length > 0 || !picked.some(isNew)} onClick={() => void act()}>{busy ? "Changing" : automatic.some(isNew) || !byHand.length ? "Change it now" : "Next"}</Button>
        </div>
      </Dialog>
    );
  }

  const box = (t: Target) => (
    <label key={t.id} className="choice"><input type="checkbox" checked={chosen.includes(t.id)} onChange={() => setChosen(chosen.includes(t.id) ? chosen.filter((id) => id !== t.id) : [...chosen, t.id])} /> <span>{t.networkName} <span className="muted">{t.accountLabel}</span>{t.online![what].note && <span className="help">{t.online![what].note}</span>}</span></label>
  );
  return (
    <Dialog title="Choose channels" onClose={onClose} wide>
      <p>{what === "edit" ? "Where should the text change?" : "Where should this post be deleted?"}</p>
      <h3>Automatic</h3>
      {by("app").length ? <div className="choices">{by("app").map(box)}</div> : <p className="muted">{what === "edit" ? "The app cannot change this post on any of its channels." : "The app cannot delete this post on any of its channels."}</p>}
      {by("hand").length > 0 && (
        <>
          <h3>By hand</h3>
          <p className="muted">The app opens the post. You {what === "edit" ? "change" : "delete"} it there.</p>
          <div className="choices">{by("hand").map(box)}</div>
        </>
      )}
      {what === "remove" && (
        <>
          <h3>In this app</h3>
          <div className="choices"><label className="choice"><input type="checkbox" checked={here} onChange={() => setHere(!here)} /> <span>{APP_NAME} <span className="muted">the post, its texts and its results</span></span></label></div>
        </>
      )}
      {by("no").length > 0 && (
        <>
          <h3>Not possible</h3>
          <ul className="plain-list">{by("no").map((t) => <li key={t.id}><div><Where t={t} /></div><p className="help">{t.online![what].note}</p></li>)}</ul>
        </>
      )}
      <div className="actions sticky"><span className="muted">{total} chosen</span><Button kind="primary" disabled={!total} onClick={() => setStep("look")}>Next</Button></div>
    </Dialog>
  );
}

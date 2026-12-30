/** People who comment often, and a personal thank-you to them. On the page Contacts. */
import { useState } from "react";
import type { Talk } from "../shared/inbox.ts";
import { type Regular, REGULAR_COMMENTS, REGULAR_DAYS, REGULAR_POSTS, type RegularsView, type ThankYou } from "../shared/regulars.ts";
import { textProblems } from "../shared/limits.ts";
import { api } from "./api.ts";
import { showLocal, showMoney } from "./format.ts";
import { Keep } from "./pages/Inbox.tsx";
import { Counter } from "./posts.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, copyText, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const DAY = { day: "numeric", month: "long" } as const;
const count = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

export function RegularPeople() {
  const { data, error, reload, set } = useLoad(() => api.get<RegularsView>("/regulars"), []);
  const [thanking, setThanking] = useState<Regular | null>(null);
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  const rule = `at least ${REGULAR_COMMENTS} comments under ${REGULAR_POSTS} or more posts in the last ${REGULAR_DAYS} days`;
  return (
    <>
      <p className="muted">People who comment often: {rule}. A personal thank-you keeps them close.</p>
      {!data.channels ? <Notice title="There is no channel with comments yet">Connect one under <Link to="/channels">Channels</Link>. Whoever comments there often then appears here.</Notice>
        : !data.list.length ? <Notice title="Nobody yet">{data.people ? `${data.people === 1 ? "One person" : `${data.people.toLocaleString()} people`} wrote to you in this time, but nobody that often${data.hidden ? ", apart from those you took off the list" : ""}.` : "Nobody has commented in this time."}</Notice>
        : <ul className="ideas-rows">{data.list.map((r) => <Person key={`${r.network} ${r.author}`} r={r} set={set} reload={reload} thank={() => setThanking(r)} />)}</ul>}
      {data.hidden > 0 && <p className="help">{count(data.hidden, "regular")} {data.hidden === 1 ? "is" : "are"} off the list. <button type="button" className="link" disabled={busy} onClick={() => void run(async () => set(await api.post<RegularsView>("/regulars/show")))}>Show everybody again</button></p>}
      {data.list.length > 0 && <p className="help">The app counts by itself, without AI. Reviews and advertising do not count. A network that does not say who wrote cannot be counted.</p>}
      {thanking && <Thank r={thanking} hasAi={data.hasAi} onClose={() => { setThanking(null); void reload(); }} />}
    </>
  );
}

function Person({ r, set, reload, thank }: { r: Regular; set: (v: RegularsView) => void; reload: () => Promise<void>; thank: () => void }) {
  const [busy, run] = useAction();
  const act = (what: "thanked" | "hide") => void run(async () => set(await api.post<RegularsView>(`/regulars/${what}`, { network: r.network, author: r.author })));
  return (
    <li className="card">
      <div className="stack">
        <h3>{r.author}</h3>
        <p className="row"><strong>{r.networkName}</strong> <span className="muted">{count(r.comments, "comment")} under {count(r.posts, "post")}</span>
          {r.thankedLocal && <Badge tone="good">Thanked on {showLocal(r.thankedLocal, DAY)}</Badge>}
          {r.unhappy && <Badge tone="warn">Unhappy the last time</Badge>}
        </p>
        <ul className="quotes"><li>{r.last.text ? `“${r.last.text.length > 220 ? `${r.last.text.slice(0, 220)}…` : r.last.text}”` : "A picture or a sticker, without words"} <span className="muted">{showLocal(r.lastLocal, DAY)}</span></li></ul>
        {!r.sure && <p className="help">{r.networkName} tells only the name. Two people with the same name count as one here.</p>}
        {r.unhappy && <p className="help">Help with the problem first. <Link to="/inbox">Open the Inbox</Link></p>}
        <div className="actions start">
          {r.talk !== null && !r.unhappy ? <Button kind={r.thankedLocal ? "normal" : "primary"} onClick={thank}>{r.thankedLocal ? "Thank them again" : "Say thank you"}</Button>
            : r.last.url && <a className="button normal" href={r.last.url} target="_blank" rel="noreferrer">Open on {r.networkName}</a>}
          {r.talk !== null && <Keep talk={{ id: r.talk, contact: r.contact, networkName: r.networkName }} author={r.author} group="Regulars" reload={reload} />}
          {!r.thankedLocal && <Button kind="quiet" busy={busy} aria-label={`I thanked ${r.author} in another way`} onClick={() => act("thanked")}>I did it already</Button>}
          <Button kind="quiet" busy={busy} aria-label={`Take ${r.author} off the list`} onClick={() => act("hide")}>Take off the list</Button>
        </div>
      </div>
    </li>
  );
}

function Thank({ r, hasAi, onClose }: { r: Regular; hasAi: boolean; onClose: () => void }) {
  const { data: talk, error, set } = useLoad(() => api.get<Talk>(`/inbox/${r.talk}`), [r.talk]);
  const [typed, setText] = useState<string | null>(null);
  const [made, setMade] = useState<ThankYou | null>(null);
  const [busy, run] = useAction();
  const [asking, ask] = useAction();
  const toast = useToast();
  if (!talk) return <Dialog title={`Thank ${r.author}`} onClose={onClose}><Loading error={error} /></Dialog>;
  // Instagram tells a person about an answer only when their name stands in it.
  const text = typed ?? (talk.mention ? `${talk.mention} ` : "");
  const newest = talk.comments.findLast((c) => !c.own);
  const problems = text.trim() ? textProblems(r.networkName, { media: 0, mediaTypes: [], mediaSize: 0, ...talk.limits }, { title: "", text }, 0) : [];
  const unproven = (made?.verify ?? []).filter((v) => text.includes(v));
  const suggest = () => void ask(async () => {
    const next = await api.post<ThankYou>("/regulars/suggest", { network: r.network, author: r.author });
    setMade(next);
    setText([talk.mention, next.text].filter(Boolean).join(" "));
  });
  const send = () => void run(async () => {
    const next = await api.post<Talk>("/regulars/thank", { network: r.network, author: r.author, talk: talk.id, text });
    if (next.failed) return set(next);
    toast(`Your thank-you is on ${r.networkName}.`);
    onClose();
  });
  return (
    <Dialog title={`Thank ${r.author}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <p className="muted">It goes out as an answer to their comment. Everybody can read it on {r.networkName}.</p>
        {newest && <ul className="quotes"><li>{newest.text ? `“${newest.text}”` : "A picture or a sticker, without words"} <span className="muted">{showLocal(newest.local, DAY)}</span></li></ul>}
        <Field label="Your thank-you" wide>{(p) => <textarea {...p} rows={4} value={text} autoFocus onChange={(e) => setText(e.target.value)} />}</Field>
        <Counter text={text} limits={talk.limits} />
        {talk.failed && <Notice kind={talk.failed.unsure ? "warn" : "bad"} title={talk.failed.unsure ? "The app does not know whether it arrived" : "It was not sent"}>{talk.failed.error}{talk.failed.unsure && " If you send it again, the app first looks whether it is there already."}</Notice>}
        {unproven.length > 0 && <Notice kind="warn" title={`Check this first: ${unproven.join(", ")}`}>Your AI wrote it, but it stands neither in your business profile nor in the comments.</Notice>}
        {problems.map((p) => <p key={p} className="bad-text">{p}</p>)}
        <div className="actions start">
          <Button kind="primary" type="submit" busy={busy} disabled={asking || !text.trim() || text.trim() === talk.mention || problems.length > 0}>{talk.failed ? "Send again" : "Send it"}</Button>
          {hasAi && <Button type="button" busy={asking} disabled={busy} onClick={suggest}>{made ? "Suggest another one" : "Suggest one"}</Button>}
          <Button type="button" kind="quiet" disabled={!text.trim()} onClick={() => void run(async () => { await copyText(text); toast("Copied."); })}>Copy</Button>
        </div>
        <p className="help">{hasAi ? `Your AI reads their last comments, without the name.${made?.cost ? ` This one cost about ${showMoney(made.cost)}.` : " A suggestion costs a little."} ` : ""}Nothing goes out before you press Send it.</p>
      </form>
    </Dialog>
  );
}

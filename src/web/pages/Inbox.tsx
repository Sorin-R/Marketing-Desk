import { type ReactNode, useEffect, useState } from "react";
import { type InboxChannel, type InboxComment, type InboxPage, type Show, SHOWS, type Talk, TALK_KIND_KEYS, TALK_KINDS, type TalkKind } from "../../shared/inbox.ts";
import type { Contact } from "../../shared/contacts.ts";
import { textProblems } from "../../shared/limits.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { showLocal, showMoney } from "../format.ts";
import { Copy } from "../guide.tsx";
import { Counter } from "../posts.tsx";
import { go, Link, usePath } from "../router.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, copyText, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { Connect } from "./Channels.tsx";

const PAGE = 20;
/** Of a long conversation, the first comment and the last few are enough to answer. */
const TAIL = 4;
const TABS: Record<Show, string> = { waiting: "Waiting for you", done: "Done", all: "All" };
const NONE: Record<Show, string> = { waiting: "Nobody is waiting for an answer.", done: "Nothing is done yet.", all: "Nobody has commented yet." };
const TONE: Record<TalkKind, "good" | "warn" | "bad" | "info" | "plain"> = { buyer: "good", question: "info", problem: "bad", praise: "plain", spam: "warn", other: "plain" };
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What people write under the posts, with an answer that the AI suggests. Only the owner sends it. */
export function Inbox() {
  const { countInbox, connectors } = useApp();
  const { query } = usePath();
  const [limit, setLimit] = useState(PAGE);
  const [busy, run] = useAction();
  const [connecting, setConnecting] = useState<{ network: string; missing: string[] } | null>(null);
  const show = SHOWS.find((s) => s === query.get("show")) ?? "waiting";
  const wanted = new URLSearchParams({ show, channel: query.get("channel") ?? "", kind: query.get("kind") ?? "", limit: String(limit) }).toString();
  const { data, error, reload } = useLoad(() => api.get<InboxPage>(`/inbox?${wanted}`), [wanted]);
  const moving = !!data && (data.checking || data.sorting > 0 || data.talks.some((t) => t.sending));
  useEffect(() => {
    const timer = setInterval(() => void reload(), moving ? 2_000 : 60_000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  const waiting = data?.counts.waiting;
  useEffect(() => void countInbox(), [waiting, countInbox]);
  if (!data) return <Loading error={error} />;

  const change = (next: Record<string, string>) => {
    const all = new URLSearchParams(query);
    for (const [k, v] of Object.entries(next)) if (v) all.set(k, v); else all.delete(k);
    setLimit(PAGE);
    const text = all.toString();
    go(`/inbox${text ? `?${text}` : ""}`, { replace: true });
  };
  const filtered = query.has("channel") || query.has("kind");
  const clear = () => change({ channel: "", kind: "" });
  const act = (work: () => Promise<unknown>) => void run(async () => { await work(); await reload(); });
  const several = data.channels.length > 1;

  if (!data.channels.length) {
    return (
      <>
        <Title help="inbox">Inbox</Title>
        <Notice title="There is no channel with comments yet">Connect {new Intl.ListFormat("en", { type: "disjunction" }).format(data.possible)} under <Link to="/channels">Channels</Link>. The comments under your posts then appear here, also under posts that you made elsewhere, and so do your reviews on Google.</Notice>
      </>
    );
  }
  return (
    <>
      <div className="page-head"><Title help="inbox">Inbox</Title><Button busy={busy || data.checking} onClick={() => act(() => api.post("/inbox/check"))}>{data.checking ? "Checking" : "Check now"}</Button></div>
      <Keys channels={data.channels} connect={(network, missing) => setConnecting({ network, missing })} />
      <Helper data={data} busy={busy} act={act} />
      <nav className="tabs" aria-label="Where the comments stand">
        {SHOWS.map((s) => <button key={s} type="button" aria-current={show === s ? "page" : undefined} onClick={() => change({ show: s === "waiting" ? "" : s })}>{TABS[s]} <span className="muted">{data.counts[s]}</span></button>)}
      </nav>
      {(several || Object.keys(data.kinds).length > 0 || filtered) && (
        <div className="row">
          {several && <Field label="Channel">{(p) => <select {...p} value={query.get("channel") ?? ""} onChange={(e) => change({ channel: e.target.value })}><option value="">All channels</option>{data.channels.map((c) => <option key={c.key} value={c.key}>{c.networkName}: {c.label}</option>)}</select>}</Field>}
          <Field label="What it is about">{(p) => <select {...p} value={query.get("kind") ?? ""} onChange={(e) => change({ kind: e.target.value })}><option value="">Everything</option>{TALK_KIND_KEYS.filter((k) => data.kinds[k] || k === query.get("kind")).map((k) => <option key={k} value={k}>{TALK_KINDS[k]} ({data.kinds[k] ?? 0})</option>)}</select>}</Field>
        </div>
      )}
      {!data.talks.length ? <p className="muted">{filtered ? <>Nothing fits these filters. <button type="button" className="link" onClick={clear}>Clear the filters</button></> : NONE[show]}</p> : (
        <ul className="post-list">{data.talks.map((t) => <TalkCard key={t.id} talk={t} channel={data.channels.find((c) => c.key === t.channel)} several={several} hasAi={data.hasAi} sorting={data.sorting > 0} reload={reload} connect={(network, missing) => setConnecting({ network, missing })} />)}</ul>
      )}
      {data.total > data.talks.length && <div className="actions start"><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button><span className="muted">{data.talks.length} of {data.total.toLocaleString()}</span></div>}
      <p className="help">The app looks for new comments and reviews every 15 minutes while it is running. It keeps comments for 90 days, and shows the reviews of the last 12 months, at most 200. Private messages are not part of the Inbox yet.</p>
      {connecting && <Connect connector={connectors.find((c) => c.network === connecting.network)!} missing={connecting.missing} onClose={() => { setConnecting(null); act(() => api.post("/inbox/check")); }} />}
    </>
  );
}

const isMeta = (network: string) => network === "facebook" || network === "instagram";

/** One line for each key that cannot do everything. Facebook and Instagram share a key. */
function Keys({ channels, connect }: { channels: InboxChannel[]; connect: (network: string, missing: string[]) => void }) {
  const groups = [...Map.groupBy(channels, (c) => (isMeta(c.network) ? "meta" : c.key)).values()];
  return (
    <>
      {groups.map((list) => {
        const names = new Intl.ListFormat("en").format([...new Set(list.map((c) => c.networkName))]);
        const missing = [...new Set(list.flatMap((c) => [c.cannotRead, c.cannotAnswer].filter((p) => p !== null)))];
        const unsure = [...new Set(list.flatMap((c) => c.unsure))].filter((p) => !missing.includes(p));
        const lacks = missing.length > 0;
        if (!lacks && !unsure.length) return null;
        const reading = list.filter((c) => c.cannotRead).map((c) => c.networkName);
        return (
          <Notice key={list[0]!.key} kind={lacks ? "warn" : "info"} title={lacks ? `${names}: the key needs more permissions` : `${names}: the key may need more permissions`}>
            <p>{lacks
              ? reading.length ? `The app cannot read the comments on ${new Intl.ListFormat("en").format([...new Set(reading)])} yet. This is missing:` : "The app can read the comments, but it cannot send your answers. This is missing:"
              : "It was made before this app had an Inbox. If something does not work, make a new one that has these permissions:"} {[...missing, ...(lacks ? [] : unsure)].map((p) => <Copy key={p} text={p} />)}</p>
            <button type="button" className="link" onClick={() => connect(list[0]!.network, [...missing, ...unsure])}>Show me how to make a new key</button>
          </Notice>
        );
      })}
      {channels.filter((c) => c.note).map((c) => <Notice key={c.key} kind="bad" title={`${c.networkName}: ${c.label}`}>{c.note} <Link to="/channels">Open Channels</Link></Notice>)}
    </>
  );
}

/** What the AI does here, and what it costs. */
function Helper({ data, busy, act }: { data: InboxPage; busy: boolean; act: (work: () => Promise<unknown>) => void }) {
  if (!data.hasAi) return <p className="muted">An AI can suggest answers and mark people who may want to buy. <Link to="/settings">Add an AI model</Link></p>;
  return (
    <section className="card" aria-label="Help from your AI">
      {data.sorting > 0 ? <p role="status"><span className="spinner" aria-hidden /> Your AI is reading {count(data.sorting, "conversation", "conversations")}.</p> : (
        <div className="row between">
          <p>{data.unsorted > 0 ? <><strong>{count(data.unsorted, "conversation is", "conversations are")} new to your AI.</strong> It can mark who may want to buy, and suggest answers.</> : "There is nothing new for your AI. It can mark who may want to buy, and suggest answers."}</p>
          {data.unsorted > 0 && <Button kind="primary" busy={busy} onClick={() => act(() => api.post("/inbox/sort", {}))}>Suggest answers</Button>}
        </div>
      )}
      {data.problem && <Notice kind="bad" title="Your AI could not read the comments">{data.problem}</Notice>}
      <label className="choice"><input type="checkbox" checked={data.auto} disabled={busy} onChange={(e) => { const on = e.target.checked; act(() => api.put("/inbox/auto", { on })); }} /> <span>Do this by itself when somebody comments<span className="help">It costs a little at your AI provider{data.cost?.dollars ? `. The last time it was ${showMoney(data.cost.dollars)} for ${count(data.cost.talks, "conversation", "conversations")}` : ""}. By itself it reads at most 100 conversations a day. It never sends an answer.</span></span></label>
    </section>
  );
}

/** What the owner typed but has not sent, so that a look at another page does not lose it. */
const drafts = new Map<number, string>();

const Said = ({ c }: { c: InboxComment }) => (
  <li className={c.own ? "said mine" : "said"}>
    <p><strong>{c.own ? "You" : c.author || "Somebody"}</strong> <span className="muted">{c.url ? <a href={c.url} target="_blank" rel="noreferrer" aria-label={`Open this comment from ${showLocal(c.local)} on the network`}>{showLocal(c.local)}</a> : showLocal(c.local)}</span></p>
    {c.text && <p className="post-text">{c.text}</p>}
    {c.refused && <p className="bad-text">{c.refused}</p>}
    {c.media && <p className="muted">With a picture, a video or a sticker, which you see only on the network.</p>}
  </li>
);

/** Puts the person who wrote into the contacts, or leads to them there. */
export function Keep({ talk: t, author, group, reload }: { talk: Pick<Talk, "id" | "contact" | "networkName">; author: string; /** The contact goes into this group too. */ group?: string; reload: () => Promise<void> }) {
  const [busy, run] = useAction();
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  if (t.contact?.sure) return <Link to={`/contacts?person=${t.contact.id}`} aria-label={`${author} in your contacts`}>In your contacts</Link>;
  const save = (same: number | null) => {
    setAsking(false);
    void run(async () => {
      const c = await api.post<Contact>(`/inbox/${t.id}/contact`, { same, group });
      toast(same ? `Linked with ${c.name}.` : `${c.name} is in your contacts now.`);
      await reload();
    });
  };
  return (
    <>
      <Button kind="quiet" className="small" busy={busy} aria-label={`Save ${author} as a contact`} onClick={() => (t.contact ? setAsking(true) : save(null))}>Save as contact</Button>
      {asking && t.contact && (
        <Dialog title="Is this the same person?" onClose={() => setAsking(false)}>
          <p>There is a <strong>{t.contact.name}</strong> from {t.networkName} in your contacts already. Two people can have the same name. <Link to={`/contacts?person=${t.contact.id}`}>Look at this contact</Link></p>
          <div className="actions"><Button onClick={() => save(null)}>No, somebody else</Button><Button kind="primary" onClick={() => save(t.contact!.id)}>Yes, the same person</Button></div>
        </Dialog>
      )}
    </>
  );
}

function TalkCard({ talk: t, channel, several, hasAi, sorting, reload, connect }: { talk: Talk; channel?: InboxChannel; several: boolean; hasAi: boolean; sorting: boolean; reload: () => Promise<void>; connect: (network: string, missing: string[]) => void }) {
  const toast = useToast();
  const [busy, run] = useAction();
  const [whole, setWhole] = useState(false);
  const [open, setOpen] = useState(false);
  /** null as long as the box shows what the app put there. */
  const [typed, setText] = useState<string | null>(() => drafts.get(t.id) ?? null);
  const setTyped = (value: string | null) => {
    setText(value);
    if (value === null) drafts.delete(t.id); else drafts.set(t.id, value);
  };
  const what = t.review ? "review" : "comment";
  const mine = t.review ? t.comments.findLast((c) => c.own) : undefined;
  // What the network refused needs only a few other words.
  const start = t.failed?.text ?? ([t.mention, t.suggestion].filter(Boolean).join(" ") || (mine?.refused ? mine.text : ""));
  const text = typed ?? (start && start === t.mention ? `${start} ` : start);
  const last = t.comments.at(-1)!;
  const other = t.comments.findLast((c) => !c.own);
  const hidden = whole ? 0 : Math.max(0, t.comments.length - 1 - TAIL);
  const shown = hidden ? [t.comments[0]!, ...t.comments.slice(-TAIL)] : t.comments;
  const problems = text.trim() ? textProblems(t.networkName, { media: 0, mediaTypes: [], mediaSize: 0, ...t.limits }, { title: "", text }, 0) : [];
  const unproven = t.verify.filter((v) => text.includes(v));
  const cannot = channel?.cannotAnswer ?? null;
  const outside = other?.url ?? t.post.url;

  const answer = () => void run(async () => {
    const next = await api.post<Talk>(`/inbox/${t.id}/answer`, { text });
    if (!next.failed) {
      toast(`Your answer is on ${t.networkName}.`);
      setTyped(null);
      setOpen(false);
    } else setTyped(text);
  }).finally(() => void reload());
  const tick = (done: boolean) => void run(async () => {
    await api.post(`/inbox/${t.id}/done`, { done });
    toast(done ? "Done. If somebody writes again, it comes back." : "It is waiting for you again.");
    await reload();
  });
  const suggest = () => {
    setTyped(null);
    void run(async () => { await api.post("/inbox/sort", { talks: [t.id] }); await reload(); });
  };
  const post: ReactNode = t.post.text || "a post without text";

  return (
    <li className="post-card">
      <div className="stack talk">
        <div className="row">
          {t.kind && <Badge tone={TONE[t.kind]}>{TALK_KINDS[t.kind]}</Badge>}
          <strong>{t.networkName}</strong>
          {several && <span className="muted">{t.accountLabel}</span>}
          <span className="muted">{showLocal(last.local)}</span>
          {t.regular !== null && <Link to="/contacts?show=regulars" title={`${other?.author} wrote ${t.regular} comments in the last 90 days`}><Badge tone="good">Regular</Badge></Link>}
          {other?.author && <span className="keep"><Keep talk={t} author={other.author} reload={reload} /></span>}
        </div>
        <p className="muted under">{t.review ? "Review of" : "Under"}: {t.post.id !== null ? <Link to={`/posts/${t.post.id}`}>{post}</Link> : t.post.url ? <a href={t.post.url} target="_blank" rel="noreferrer">{post}</a> : post}</p>
        <ul className="talk-list">
          {shown.map((c, i) => [
            <Said key={c.id} c={c} />,
            i === 0 && hidden > 0 && <li key="more"><button type="button" className="link" onClick={() => setWhole(true)}>Show {count(hidden, "more comment", "more comments")}</button></li>,
          ])}
        </ul>
        {t.why && t.waiting && <p className="muted">Your AI thinks: {t.why}</p>}
        {t.failed && <Notice kind={t.failed.unsure ? "warn" : "bad"} title={t.failed.unsure ? "The app does not know whether your answer arrived" : "Your answer was not sent"}>{t.failed.error}{t.failed.unsure && " If you send it again, the app first looks whether it is there already."}</Notice>}
        {t.waiting || open || t.failed ? (
          <form onSubmit={(e) => { e.preventDefault(); answer(); }}>
            <Field label={`Your answer to ${other?.author || `this ${what}`}`} help={mine ? `${t.networkName} shows one answer for each review. This one takes the place of the old one.` : undefined}>{(p) => <textarea {...p} rows={text.length > 160 ? 4 : 2} value={text} disabled={t.sending} onChange={(e) => setTyped(e.target.value)} />}</Field>
            <div className="row between"><Counter text={text} limits={t.limits} />{t.reading && <span className="muted" role="status"><span className="spinner" aria-hidden /> Your AI is reading it</span>}</div>
            {unproven.length > 0 && <Notice kind="warn" title={`Check this first: ${unproven.join(", ")}`}>Your AI wrote it, but it stands neither in your business profile nor in the post, the comments or the review.</Notice>}
            {problems.map((p) => <p key={p} className="bad-text">{p}</p>)}
            <div className="actions start">
              {cannot ? <Button kind="primary" onClick={() => connect(channel!.network, [cannot])}>Get a key that can answer</Button> : <Button kind="primary" type="submit" busy={busy || t.sending} disabled={!text.trim() || problems.length > 0}>{t.sending ? "Sending" : t.failed ? "Send again" : "Send this answer"}</Button>}
              {cannot && text.trim() && <Button onClick={() => void run(async () => { await copyText(text); toast("Answer copied. Paste it on the network."); })}>Copy the answer</Button>}
              {hasAi && !t.reading && <Button disabled={busy || sorting} onClick={suggest}>{t.suggestion ? "Suggest another one" : "Suggest an answer"}</Button>}
              {t.waiting && <Button disabled={busy} onClick={() => tick(true)}>No answer needed</Button>}
              {outside && <a className="button quiet" href={outside} target="_blank" rel="noreferrer">Open on {t.networkName}</a>}
            </div>
          </form>
        ) : (
          <div className="actions start">
            <Button onClick={() => { if (mine && typed === null) setTyped(mine.text); setOpen(true); }}>{mine ? "Change your answer" : last.own ? "Write more" : "Answer after all"}</Button>
            {!last.own && <Button kind="quiet" busy={busy} onClick={() => tick(false)}>Put it back</Button>}
            {outside && <a className="button quiet" href={outside} target="_blank" rel="noreferrer">Open on {t.networkName}</a>}
          </div>
        )}
      </div>
    </li>
  );
}

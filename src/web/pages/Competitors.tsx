import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
  adLinks, type Comparison, type CompetitorPage, type CompetitorsPage, type CompetitorView, FORMS, type FoundCompetitor, type Gap, isCompared, isRead, MOST_COMPETITORS, MOST_PLACES, NEEDS_OWN, type PlaceKind, type PlaceView,
  PLACE_NAMES, type Side, type Summary, type SummaryNeed, type TheirChange, type TheirPost,
} from "../../shared/competitors.ts";
import { WEEKDAYS } from "../../shared/plan.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { FindCompetitors } from "../find-competitors.tsx";
import { showLocal, showMoment, showMoney, showNumber } from "../format.ts";
import { Icon } from "../icons.tsx";
import { type Column, Ranking } from "../ranking.tsx";
import { go, Link } from "../router.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Menu, Notice, Segments, useAction, useLoad, useToast } from "../ui.tsx";

const FULL = { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" } as const;
const lang = navigator.language;
const showDay = (at: number) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", ...(at < Date.now() - 300 * 86_400_000 && { year: "numeric" }) }).format(at);
const count = (n: number, one: string, many = `${one}s`) => `${showNumber(n)} ${n === 1 ? one : many}`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${showNumber(Math.abs(n))}`;
const short = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 1 });
const hostOf = (site: string) => (URL.canParse(site) ? new URL(site).hostname.replace(/^www\./, "") : site);
/** Opens in the browser, and the other side does not learn where from. */
const Out = ({ to, children, label }: { to: string; children: ReactNode; label?: string }) => <a href={to} target="_blank" rel="noreferrer noopener" aria-label={label}>{children}</a>;

/** The writer gets the idea as the order, and the owner can still change it before anything is written. */
function useIdea() {
  const toast = useToast();
  return (brief: string) => {
    go("/posts/new", { state: { brief } });
    toast("The idea stands in the field “What is the post about?”. Choose your channels, then press Write.");
  };
}

/** All of them, or one. The same menu as on the page Metrics. */
function Which({ list, now }: { list: { id: number; name: string }[]; now: number | null }) {
  const shown = list.find((c) => c.id === now)?.name ?? "All competitors";
  return (
    <Menu label={`Show: ${shown}. Change`} button={<><span className="grow">{shown}</span><Icon name="down" /></>} className="button normal choose" groups={[
      { items: [{ key: "all", label: "All competitors", on: now === null, pick: () => go("/competitors") }] },
      ...(list.length ? [{ title: "One competitor", items: list.map((c) => ({ key: String(c.id), label: c.name, on: c.id === now, pick: () => go(`/competitors/${c.id}`) })) }] : []),
    ]} />
  );
}

/** What other businesses show to everybody: their posts, how these did, and what changed on their websites. */
export function Competitors() {
  const { data, error, reload, set } = useLoad(() => api.get<CompetitorsPage>("/competitors"), []);
  const [adding, setAdding] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [busy, run] = useAction();
  const moving = !!data && (data.reading || data.writing !== null || data.finder.working !== null);
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void reload(), 2_000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  if (!data) return <Loading error={error} />;
  const { competitors, comparisons, best, newest, changes, finder } = data;
  const full = competitors.length >= MOST_COMPETITORS;
  // What was found and paid for stays on the screen until the owner has decided.
  const open = finding || finder.working !== null || finder.problem !== null || !!finder.found?.list.length;
  return (
    <>
      <div className="page-head">
        <h1>Competitors</h1>
        {competitors.length > 0 && (
          <div className={open ? "toolbar" : "toolbar with-finder"}>
            <Which list={competitors} now={null} />
            <Button busy={busy || data.reading} onClick={() => void run(async () => set(await api.post<CompetitorsPage>("/competitors/check")))}>{!busy && !data.reading && <Icon name="refresh" />}{data.reading ? "Looking" : "Look now"}</Button>
            {!open && <Button disabled={full} title={full ? `${MOST_COMPETITORS} competitors are the most` : undefined} onClick={() => setFinding(true)}><Icon name="search" />Find competitors for me</Button>}
            <Button kind="primary" disabled={full} title={full ? `${MOST_COMPETITORS} competitors are the most` : undefined} onClick={() => setAdding("")}><Icon name="plus" />Add a competitor</Button>
          </div>
        )}
      </div>
      {!competitors.length ? <><FindCompetitors finder={finder} set={set} title="Who are your competitors?" /><First add={setAdding} /></> : (
        <>
          {open && <FindCompetitors finder={finder} set={set} title="Find competitors for me" onClose={finding && !finder.found?.list.length ? () => setFinding(false) : undefined} />}
          <SummaryPart data={data} set={set} />
          {comparisons.length > 0 && <Compare list={comparisons} />}
          {best.length > 0 && (
            <section aria-labelledby="best">
              <h2 id="best">Did much better than usual</h2>
              <p className="muted">At least twice the responses that this channel usually gets, in the last four weeks. Look at the topic and at how the post begins.</p>
              <Posts list={best} who />
            </section>
          )}
          {changes.length > 0 && <section aria-labelledby="changes"><h2 id="changes">Changed on their websites</h2><Changes list={changes} who /></section>}
          <section aria-labelledby="who">
            <h2 id="who">Who you follow here</h2>
            <ul className="list rivals">{competitors.map((c) => <Row key={c.id} c={c} />)}</ul>
            <p className="help">The app looks once a day, and only at what everybody can see. They are not told.</p>
          </section>
          {newest.length > 0 && <section aria-labelledby="newest"><h2 id="newest">Newest posts</h2><Posts list={newest} who /></section>}
          <Weekly key={JSON.stringify(data.weekly)} weekly={data.weekly} set={set} />
        </>
      )}
      {adding !== null && <AddDialog address={adding} onClose={() => setAdding(null)} />}
    </>
  );
}

function First({ add }: { add: (address: string) => void }) {
  const [address, setAddress] = useState("");
  return (
    <section className="card" aria-labelledby="first">
      <h2 id="first">You know one already</h2>
      <ol className="plain-steps">
        <li>Type the website of the competitor. The app looks for its channels there, and you say which are right.</li>
        <li>Once a day the app reads their public posts, and the pages with prices or offers that you choose.</li>
        <li>You see what works for them, what they change, and what nobody talks about yet.</li>
      </ol>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (address.trim()) add(address.trim()); }}>
        <Field label="Website of a competitor">{(p) => <input {...p} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="their-shop.com" />}</Field>
        <Button kind="primary" type="submit" disabled={address.trim().length < 3}>Find their channels</Button>
      </form>
      <p className="help">The app only reads. It cannot like, follow or write anything there, and it keeps to what each website allows.</p>
    </section>
  );
}

const NEED: Record<SummaryNeed, ReactNode> = {
  ai: <><Link to="/settings">Add an AI model</Link> <span className="muted">It writes the summary.</span></>,
  business: <><Link to="/business">Describe your business</Link> <span className="muted">So that it knows what matters to you.</span></>,
  posts: <>Wait for the first posts <span className="muted">The app has not read any from your competitors yet.</span></>,
};

function SummaryPart({ data, set }: { data: CompetitorsPage; set: (p: CompetitorsPage) => void }) {
  const { summary, writing, problem, needs } = data;
  const [busy, run] = useAction();
  const write = () => void run(async () => set(await api.post<CompetitorsPage>("/competitors/summary")));
  return (
    <section className="card" aria-labelledby="summary">
      <div className="row between">
        <h2 id="summary">{summary ? "What they did" : "A summary in plain words"}</h2>
        {summary && !writing && !needs.length && (
          <ConfirmButton kind="normal" tone="primary" busy={busy} confirm="Write a new one" onConfirm={write} question={`Your AI reads the newest posts and writes a new summary. That costs ${summary.cost ? `about as much as the last one, ${showMoney(summary.cost)}` : "a little at your AI provider"}.`}>Write a new one</ConfirmButton>
        )}
      </div>
      {writing && <div className="row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{writing}</strong></span><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<CompetitorsPage>("/competitors/summary/stop")))}>Cancel</Button></div>}
      {problem && <Notice kind="bad" title="The summary could not be written"><p>{problem}</p>{!needs.length && <button type="button" className="link" disabled={busy} onClick={write}>Try again now</button>}</Notice>}
      {summary ? <Told summary={summary} there={data.competitors} /> : !writing && (
        <>
          <p>Your AI reads what the app has collected and tells you in a few sentences what your competitors did, what worked for them, and what none of them talks about.</p>
          {needs.length ? <ul className="plain-list">{needs.map((n) => <li key={n}>{NEED[n]}</li>)}</ul> : (
            <>
              <div className="actions start"><Button kind="primary" busy={busy} onClick={write}>Write the first summary</Button></div>
              <p className="help">A paid AI provider charges a little for it, and this page then shows how much. At the bottom of this page you can have one every week.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Told({ summary, there }: { summary: Summary; there: CompetitorView[] }) {
  return (
    <>
      <p className="muted">Written on {showLocal(summary.local, FULL)}{summary.cost ? `, for ${showMoney(summary.cost)}` : ""}</p>
      {summary.summary && <p className="lead">{summary.summary}</p>}
      {summary.competitors.length > 0 && (
        <dl className="told">
          {summary.competitors.map((c) => (
            <div key={c.id}>
              <dt>{there.some((x) => x.id === c.id) ? <Link to={`/competitors/${c.id}`}>{c.name}</Link> : c.name}</dt>
              <dd>{c.did && <p>{c.did}</p>}{c.worked && <p><strong>What worked:</strong> {c.worked}</p>}</dd>
            </div>
          ))}
        </dl>
      )}
      {summary.gaps.length > 0 && (
        <div className="stack">
          <h3>What none of them talks about</h3>
          <ul className="gaps">{summary.gaps.map((g) => <GapCard key={g.topic} gap={g} />)}</ul>
        </div>
      )}
      <p className="help">Written by your AI from their public posts and pages. YouTube is not part of it, because YouTube does not allow that.</p>
    </>
  );
}

function GapCard({ gap }: { gap: Gap }) {
  const start = useIdea();
  return (
    <li>
      <strong>{gap.topic}</strong>
      {gap.why && <p className="muted">{gap.why}</p>}
      <div className="actions start"><Button onClick={() => start(gap.brief)}>Make a post about this</Button></div>
    </li>
  );
}

const COLUMNS: Column<Side>[] = [
  { key: "followers", name: "Followers", value: (s) => s.followers },
  { key: "gained", name: "Lately", help: "Followers won or lost since the app began to look, in the last four weeks at most", value: (s) => s.gained, show: signed },
  { key: "perWeek", name: "Posts a week", help: "In the last four weeks", value: (s) => s.perWeek, show: short },
  { key: "usual", name: "Usual responses", help: "Likes, comments and shares of a typical post: half of the posts get more", value: (s) => s.usual },
];

/** Only the same network is compared, because a like is worth more in one than in another. */
function Compare({ list }: { list: Comparison[] }) {
  const [kind, setKind] = useState<PlaceKind>((list.find((c) => c.sides.some((s) => s.competitorId === null)) ?? list[0]!).kind);
  const now = list.find((c) => c.kind === kind) ?? list[0]!;
  const own = now.sides.filter((s) => s.competitorId === null);
  return (
    <section aria-labelledby="compare">
      <div className="row between">
        <h2 id="compare">You and them{list.length === 1 && ` on ${now.name}`}</h2>
        {list.length > 1 && <Segments label="Network" value={now.kind} options={list.map((c) => [c.kind, c.name] as const)} onChange={setKind} />}
      </div>
      <Ranking key={now.kind} label={`You and your competitors on ${now.name}`} first="Channel" start="followers" unknown="Not known yet" columns={COLUMNS} rows={now.sides.map((s, i) => ({
        id: `${s.competitorId ?? "own"}-${i}`, item: s, head: s.competitorId === null ? <>{s.name} <Badge tone="info">You</Badge></> : <Link to={`/competitors/${s.competitorId}`}>{s.name}</Link>,
      }))} />
      <p className="help">{!own.length ? `You have not connected ${now.name} yourself. ` : "For you, the app counts only the posts that went out with it. "}Usual responses need five posts that were online for two days.</p>
    </section>
  );
}

const LONG = 260;
function Posts({ list, who }: { list: TheirPost[]; who?: boolean }) {
  return <ul className="their-posts">{list.map((p) => <Post key={p.id} post={p} who={who} />)}</ul>;
}
function Post({ post, who }: { post: TheirPost; who?: boolean }) {
  const { connections } = useApp();
  const [busy, run] = useAction();
  const [open, setOpen] = useState(false);
  const start = useIdea();
  const n = post.numbers;
  const numbers = [n.views !== undefined && count(n.views, "view"), n.likes !== undefined && count(n.likes, "like"), n.comments !== undefined && count(n.comments, "comment"), n.shares !== undefined && count(n.shares, "share")].filter(Boolean).join(" · ");
  const long = post.text.length > LONG;
  return (
    <li className="card">
      <p className="muted">{who && <><Link to={`/competitors/${post.competitorId}`}>{post.competitor}</Link> · </>}{PLACE_NAMES[post.kind]} · {showDay(post.at)}{post.form !== "text" && post.form !== "article" && ` · ${FORMS[post.form]}`}</p>
      {post.text ? <p className="post-text">{long && !open ? `${post.text.slice(0, LONG).replace(/\s+\S*$/, "")}… ` : post.text}{long && !open && <button type="button" className="link" onClick={() => setOpen(true)}>Show all</button>}</p> : <p className="muted">Without words</p>}
      {numbers && <p className="numbers">{post.times !== null && post.times >= 1.5 && <Badge tone={post.best ? "good" : "plain"}>{short(post.times)} × their usual</Badge>}<span className="muted">{numbers}</span></p>}
      <div className="actions start">
        {post.text.trim() && post.kind !== "youtube" && connections.length > 0 && <Button busy={busy} onClick={() => void run(async () => start((await api.post<{ brief: string }>(`/competitors/posts/${post.id}/idea`)).brief))}>{busy ? "Looking for your angle" : "Make my own post about this"}</Button>}
        {post.url && <Out to={post.url} label={`Open this post on ${PLACE_NAMES[post.kind]}`}>Open it</Out>}
      </div>
    </li>
  );
}

const FEW = 6;
function Changes({ list, who }: { list: TheirChange[]; who?: boolean }) {
  return <ul className="their-changes">{list.map((c) => <OneChange key={c.id} change={c} who={who} />)}</ul>;
}
function OneChange({ change: c, who }: { change: TheirChange; who?: boolean }) {
  const [all, setAll] = useState(false);
  // Lines with a price or a percentage say the most.
  const first = (l: string[]) => l.toSorted((a, b) => Number(/[\d][\d.,]*\s*[%€$£]|[€$£]\s*\d/.test(b)) - Number(/[\d][\d.,]*\s*[%€$£]|[€$£]\s*\d/.test(a)));
  const more = Math.max(c.added.length, c.gone.length) > FEW;
  const part = (title: string, lines: string[], kind: "ins" | "del") => lines.length > 0 && <div><h4>{title}</h4><ul>{(all ? lines : first(lines).slice(0, FEW)).map((l, i) => <li key={i}>{kind === "ins" ? <ins>{l}</ins> : <del>{l}</del>}</li>)}</ul></div>;
  const address = URL.canParse(c.url) ? new URL(c.url) : null;
  return (
    <li className="card">
      <p className="muted">{who && <><Link to={`/competitors/${c.competitorId}`}>{c.competitor}</Link> · </>}<Out to={c.url}>{address ? `${address.hostname.replace(/^www\./, "")}${address.pathname === "/" ? "" : address.pathname}` : c.url}</Out> · seen on {showDay(c.at)}</p>
      <div className="diff">{part("New", c.added, "ins")}{part("Gone", c.gone, "del")}</div>
      {more && !all && <div className="actions start"><Button kind="quiet" onClick={() => setAll(true)}>Show all lines</Button></div>}
    </li>
  );
}

function Row({ c }: { c: CompetitorView }) {
  const notes = c.places.filter((p) => p.note).length;
  const read = [...new Set(c.places.filter((p) => isRead(p.kind)).map((p) => p.name))];
  return (
    <li>
      <Link to={`/competitors/${c.id}`}>
        <span className="grow"><strong>{c.name}</strong><span className="of muted">{read.length ? read.join(", ") : "Only links so far"}</span></span>
        {notes > 0 && <Badge tone="warn">{notes === 1 ? "1 note" : `${notes} notes`}</Badge>}
        <span className="muted">{c.lastPost ? `Last post ${showDay(c.lastPost)}` : "No post seen yet"}</span>
      </Link>
    </li>
  );
}

function Weekly({ weekly, set }: { weekly: CompetitorsPage["weekly"]; set: (p: CompetitorsPage) => void }) {
  const { settings, state } = useApp();
  const [at, setAt] = useState(weekly.at);
  const [busy, run] = useAction();
  const save = (change: Partial<CompetitorsPage["weekly"]>) => void run(async () => {
    const { on, weekday } = { ...weekly, ...change };
    set(await api.put<CompetitorsPage>("/competitors/weekly", { on, weekday, at: change.at ?? at }));
  });
  return (
    <section className="card" aria-labelledby="weekly">
      <h2 id="weekly">Every week</h2>
      <label className="choice"><input type="checkbox" checked={weekly.on} disabled={busy} onChange={(e) => save({ on: e.target.checked })} /> <span>Write a summary every week<span className="help">Each one costs a little at your AI provider. Reading their posts costs nothing.</span></span></label>
      {weekly.on && (
        <>
          <div className="row">
            <Field label="Day">{(p) => <select {...p} value={weekly.weekday} disabled={busy} onChange={(e) => save({ weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select>}</Field>
            <Field label="Time">{(p) => <input {...p} type="time" value={at} disabled={busy} onChange={(e) => setAt(e.target.value)} onBlur={() => at && at !== weekly.at && save({ at })} />}</Field>
          </div>
          {weekly.next && <p className="muted">Next summary: {showLocal(weekly.next, FULL)} ({settings.timezone.replaceAll("_", " ")}).{state.mode === "computer" && " If the app is closed then, it writes it when you open it again."}</p>}
        </>
      )}
    </section>
  );
}

/** First the address, then what the app found there. Only what the owner ticks is added. */
function AddDialog({ address: given, onClose }: { address: string; onClose: () => void }) {
  const { accounts } = useApp();
  const [address, setAddress] = useState(given);
  const [found, setFound] = useState<FoundCompetitor | null>(null);
  const [name, setName] = useState("");
  const [on, setOn] = useState<Set<string>>(new Set());
  const [more, setMore] = useState("");
  const [busy, run] = useAction();
  const find = (a: string) => void run(async () => {
    const f = await api.post<FoundCompetitor>("/competitors/find", { address: a });
    setFound(f);
    setName(f.name);
    // One or two pages are enough to begin with. Every page is one more visit a day.
    setOn(new Set([...f.spots.map((s) => s.url), ...f.pages.slice(0, 2).map((p) => p.url)]));
  });
  useEffect(() => { if (given) find(given); }, []);
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const places = [
        ...found!.spots.filter((s) => on.has(s.url)).map((s) => ({ address: s.url, ...((s.kind === "feed" || s.kind === "mastodon") && { as: s.kind }) })),
        ...found!.pages.filter((p) => on.has(p.url)).map((p) => ({ address: p.url, as: "page" })), ...(more.trim() ? [{ address: more.trim() }] : []),
      ];
      const { id } = await api.post<{ id: number }>("/competitors", { name, site: found!.site, about: found!.about, places });
      go(`/competitors/${id}`);
    });
  };
  const tick = (url: string) => setOn((s) => { const n = new Set(s); if (!n.delete(url)) n.add(url); return n; });
  const own = (kind: PlaceKind) => accounts.some((a) => a.network === kind);
  const line = (url: string, title: ReactNode, note: ReactNode) => <label key={url} className="choice"><input type="checkbox" checked={on.has(url)} onChange={() => tick(url)} /> <span>{title}<span className="help long">{note}</span></span></label>;
  const reads = found?.spots.filter((s) => isRead(s.kind)) ?? [], links = found?.spots.filter((s) => !isRead(s.kind)) ?? [];
  const chosen = on.size + (more.trim() ? 1 : 0);
  return (
    <Dialog title="Add a competitor" onClose={onClose}>
      {!found ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (address.trim().length > 2) find(address.trim()); }}>
          <Field label="Website, or the address of a profile" help="For example their-shop.com or instagram.com/theirshop">{(p) => <input {...p} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} autoFocus value={address} disabled={busy} onChange={(e) => setAddress(e.target.value)} placeholder="their-shop.com" />}</Field>
          {busy && <p className="muted" role="status">Reading the website and looking for their channels. This takes up to half a minute.</p>}
          <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={address.trim().length < 3}>{busy ? "Looking" : "Find their channels"}</Button></div>
        </form>
      ) : (
        <form className="stack" onSubmit={add}>
          {found.note && <Notice kind="warn" title="The website could not be read">{found.note} You can still add their channels below.</Notice>}
          <Field label="Name">{(p) => <input {...p} value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />}</Field>
          {reads.length > 0 && <fieldset><legend>The app reads these once a day</legend>{reads.map((s) => line(s.url, <>{PLACE_NAMES[s.kind]} <span className="muted">{s.kind === "feed" ? "" : s.handle}</span></>, NEEDS_OWN.includes(s.kind) && !own(s.kind) ? `The app needs your own ${PLACE_NAMES[s.kind]} for this. Connect it on the page Channels.` : s.url))}</fieldset>}
          {found.pages.length > 0 && <fieldset><legend>Tell me when these pages change</legend>{found.pages.map((p) => line(p.url, p.label, p.url))}</fieldset>}
          {links.length > 0 && <fieldset><legend>Only as links, to look yourself</legend>{links.map((s) => line(s.url, <>{PLACE_NAMES[s.kind]} <span className="muted">{s.handle}</span></>, s.url))}</fieldset>}
          {!reads.length && !found.pages.length && !links.length && !found.note && <Notice>No channels are linked on this website. Look for their Instagram or YouTube yourself and enter the address below.</Notice>}
          <Field label="Another profile or page" help="You can leave this empty and add more later.">{(p) => <input {...p} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} value={more} onChange={(e) => setMore(e.target.value)} placeholder="instagram.com/theirshop" />}</Field>
          {chosen > MOST_PLACES && <Notice kind="warn">{MOST_PLACES} are the most for one competitor.</Notice>}
          <div className="actions"><Button onClick={() => { setFound(null); }}>Back</Button><Button kind="primary" type="submit" busy={busy} disabled={!name.trim() || chosen > MOST_PLACES || (!chosen && !found.site)}>Add</Button></div>
        </form>
      )}
    </Dialog>
  );
}

const SHOW = [["newest", "Newest"], ["best", "Best for them"]] as const;

/** Everything about one of them. */
export function OneCompetitor({ id }: { id: number }) {
  const { data, error, reload, set } = useLoad(() => api.get<CompetitorPage>(`/competitors/${id}`), [id]);
  const { data: all } = useLoad(() => api.get<CompetitorsPage>("/competitors"), []);
  const [show, setShow] = useState<"newest" | "best">("newest");
  const [most, setMost] = useState(12);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, run] = useAction();
  const toast = useToast();
  // A new one is read a moment after it was added.
  const waiting = !!data && (data.reading || data.competitor.places.some((p) => isRead(p.kind) && p.readAt === null && !p.note));
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void reload(), 2_000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  if (!data) return <Loading error={error} />;
  const { competitor: c, posts, changes } = data;
  const compared = posts.filter((p) => isCompared(p.kind) && p.times !== null);
  const shown = show === "best" ? compared.toSorted((a, b) => b.times! - a.times!) : posts;
  const reads = c.places.filter((p) => isRead(p.kind)), links = c.places.filter((p) => !isRead(p.kind));
  const drop = (p: PlaceView) => void run(async () => set(await api.delete<CompetitorPage>(`/competitors/places/${p.id}`)));
  return (
    <>
      <div className="page-head">
        <h1>{c.name}</h1>
        <div className="toolbar">
          <Which list={all?.competitors.map((x) => (x.id === id ? c : x)) ?? [c]} now={id} />
          <Button busy={busy || waiting} onClick={() => void run(async () => { await api.post("/competitors/check"); await reload(); })}>{!busy && !waiting && <Icon name="refresh" />}{waiting ? "Looking" : "Look now"}</Button>
        </div>
      </div>
      {(c.site || c.about) && <p className="muted">{c.site && <Out to={c.site}>{hostOf(c.site)}</Out>}{c.site && c.about && " · "}{c.about}</p>}
      <section aria-labelledby="places">
        <h2 id="places">Channels and pages</h2>
        <ul className="list places">{reads.map((p) => <Place key={p.id} p={p} busy={busy} drop={() => drop(p)} />)}</ul>
        {!reads.length && <p className="muted">The app reads nothing of this competitor yet. Add a channel below.</p>}
        <AddPlace id={id} set={set} full={c.places.length >= MOST_PLACES} />
      </section>
      <section aria-labelledby="look">
        <h2 id="look">Look yourself</h2>
        <p className="muted">These networks do not let an app read the posts of others, but you can.</p>
        <ul className="look-links">
          {links.map((p) => <li key={p.id}><Out to={p.url}>{p.name}</Out><button type="button" className="plain" aria-label={`Remove the link to ${p.name}`} disabled={busy} onClick={() => drop(p)}>×</button></li>)}
          {adLinks(c).map((l) => <li key={l.name}><Out to={l.url}>{l.name}</Out></li>)}
        </ul>
        <p className="help">Meta and Google show everybody which ads a business runs. An ad that runs for weeks probably works.</p>
      </section>
      {changes.length > 0 && <section aria-labelledby="changes"><h2 id="changes">Changed on the website</h2><Changes list={changes.slice(0, 10)} /></section>}
      <section aria-labelledby="posts">
        <div className="row between">
          <h2 id="posts">Posts</h2>
          {compared.length > 0 && <Segments label="Order" value={show} options={SHOW} onChange={(v) => { setShow(v); setMost(12); }} />}
        </div>
        {shown.length ? <Posts list={shown.slice(0, most)} /> : waiting ? <p className="muted" role="status"><span className="spinner" aria-hidden /> Reading their posts</p> : <p className="muted">The app has not read any posts yet.</p>}
        {shown.length > most && <div className="actions start"><Button onClick={() => setMost(most + 24)}>Show more</Button></div>}
        {posts.some((p) => p.kind === "youtube") && <p className="help">YouTube allows apps to show its numbers, but not to compare them or to give them to an AI.</p>}
      </section>
      <div className="actions start">
        <Button onClick={() => setRenaming(c.name)}>Change the name</Button>
        <ConfirmButton question={`Remove ${c.name}? Everything the app collected about it is deleted here. Nothing happens on their side.`} confirm="Remove" busy={busy} onConfirm={() => void run(async () => { await api.delete(`/competitors/${id}`); toast(`${c.name} is no longer on the list.`); go("/competitors"); })}>Remove this competitor</ConfirmButton>
      </div>
      {renaming !== null && (
        <Dialog title="Change the name" onClose={() => setRenaming(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { set(await api.put<CompetitorPage>(`/competitors/${id}`, { name: renaming })); setRenaming(null); }); }}>
            <Field label="Name">{(p) => <input {...p} value={renaming} maxLength={80} autoFocus onChange={(e) => setRenaming(e.target.value)} />}</Field>
            <div className="actions"><Button onClick={() => setRenaming(null)}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={!renaming.trim()}>Save</Button></div>
          </form>
        </Dialog>
      )}
    </>
  );
}

function Place({ p, busy, drop }: { p: PlaceView; busy: boolean; drop: () => void }) {
  const page = p.kind === "page" || p.kind === "feed";
  const facts = [
    p.followers !== null && count(p.followers, p.kind === "youtube" ? "subscriber" : "follower"), p.gained !== null && p.gained !== 0 && `${signed(p.gained)} lately`, p.perWeek !== null && `${short(p.perWeek)} ${p.perWeek === 1 ? "post" : "posts"} a week`,
    p.usual !== null && `usually ${count(p.usual, "response")}`, p.total !== null && `${showNumber(p.total)} ${p.kind === "youtube" ? "videos" : "posts"} in all`,
  ].filter(Boolean).join(" · ");
  return (
    <li className="row">
      <div className="grow">
        <strong>{p.name}</strong> <Out to={p.url}>{page && URL.canParse(p.url) ? `${hostOf(p.url)}${new URL(p.url).pathname}` : p.handle}</Out>
        {facts && <span className="of">{facts}</span>}
        {p.note ? <span className="of warn-text">{p.note}</span> : <span className="of muted">{p.readAt ? `Last looked ${showMoment(p.readAt)}${p.kind === "page" ? ". You see here what changes from now on." : ""}` : "The app is about to look"}</span>}
      </div>
      <ConfirmButton busy={busy} question={`Stop reading ${p.name} of this competitor? What the app collected from it is deleted.`} confirm="Stop" onConfirm={drop}>Remove</ConfirmButton>
    </li>
  );
}

function AddPlace({ id, set, full }: { id: number; set: (p: CompetitorPage) => void; full: boolean }) {
  const [address, setAddress] = useState("");
  const [busy, run] = useAction();
  if (full) return <p className="help">{MOST_PLACES} channels and pages are the most for one competitor.</p>;
  return (
    <form className="row bottom add-place" onSubmit={(e) => { e.preventDefault(); void run(async () => { set(await api.post<CompetitorPage>(`/competitors/${id}/places`, { address })); setAddress(""); }); }}>
      <Field label="Add a channel or a page" help="A profile on a network, or a page of their website such as their prices">{(p) => <input {...p} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} value={address} disabled={busy} onChange={(e) => setAddress(e.target.value)} placeholder="their-shop.com/prices" />}</Field>
      <Button type="submit" busy={busy} disabled={address.trim().length < 3}>Add</Button>
    </form>
  );
}

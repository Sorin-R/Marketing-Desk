import { useEffect, useState } from "react";
import { type FoundPosts, KINDS, NEEDS_YOU, type PostState, SORTS, STATE_NAME, STATES, statesOf } from "../../shared/find.ts";
import { filesInUse } from "../../shared/options.ts";
import { hasNumbers } from "../../shared/results.ts";
import { utcToLocal } from "../../shared/time.ts";
import type { Post, Target } from "../../shared/types.ts";
import { PostActions } from "../actions.tsx";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { postName, showLocal } from "../format.ts";
import { MediaThumb, TargetResult } from "../posts.tsx";
import { PostResult } from "../results.tsx";
import { go, Link, usePath, useTyped } from "../router.tsx";
import { SpeakButton } from "../spoken.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, Field, Loading, Notice, TARGET_STATUS, useLoad } from "../ui.tsx";

const DAY = 86_400_000;
const PAGE = 20;
/** The first and the last day, counted from today. */
const DATES = {
  today: ["Today", 0, 0], last7: ["Last 7 days", -6, 0], last30: ["Last 30 days", -29, 0], last90: ["Last 90 days", -89, 0], next7: ["Next 7 days", 0, 6], next30: ["Next 30 days", 0, 29],
} as const;
const isDate = (v: string | null): v is keyof typeof DATES => v !== null && Object.hasOwn(DATES, v);
const isDay = (v: string | null) => v !== null && /^\d{4}-\d\d-\d\d$/.test(v);
const TONE: Record<PostState, "good" | "warn" | "bad" | "info" | "plain"> = { needs: "bad", draft: "plain", review: "warn", planned: "info", online: "good", deleted: "plain" };

/** Everything that was ever written here. The filters are part of the address, so that Back and bookmarks keep them. */
export function Posts() {
  const { settings } = useApp();
  const { query } = usePath();
  const today = utcToLocal(Date.now(), settings.timezone).slice(0, 10);
  const [limit, setLimit] = useState(PAGE);
  const [more, setMore] = useState(() => ["kind", "campaign"].some((k) => query.has(k)));
  const q = query.get("q") ?? "";

  const date = query.get("date");
  const own = date === "own";
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00Z`) + offset * DAY).toISOString().slice(0, 10);
  const [from, to] = isDate(date) ? [day(DATES[date][1]), day(DATES[date][2])] : own ? [query.get("from"), query.get("to")].map((d) => (isDay(d) ? d! : "")) : ["", ""];

  const change = (next: Record<string, string>) => {
    const all = new URLSearchParams(query);
    for (const [k, v] of Object.entries(next)) if (v) all.set(k, v); else all.delete(k);
    setLimit(PAGE);
    const text = all.toString();
    if (text !== query.toString()) go(`/posts${text ? `?${text}` : ""}`, { replace: true });
  };
  const [typed, setTyped] = useTyped(q, (text) => change({ q: text }));

  const wanted = new URLSearchParams([...["q", "channel", "state", "kind", "campaign", "sort"].flatMap((k) => (query.get(k) ? [[k, query.get(k)!]] : [])), ...(from ? [["from", from]] : []), ...(to ? [["to", to]] : []), ["limit", String(limit)]]).toString();
  const { data, error, reload } = useLoad(() => api.get<FoundPosts>(`/posts/find?${wanted}`), [wanted]);
  const moving = !!data?.posts.some((p) => p.status === "approved" && p.targets.some((t) => t.status === "sending" || (t.status === "queued" && (p.scheduledAt ?? 0) <= Date.now())));
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void reload(), 4000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  if (!data) return <Loading error={error} />;

  const state = STATES.find((s) => s === query.get("state")) ?? null;
  const filtered = ["q", "channel", "date", "kind", "campaign"].some((k) => query.has(k));
  const hidden = ["kind", "campaign"].filter((k) => query.has(k)).length;
  const clear = () => { setTyped(""); change({ q: "", channel: "", date: "", from: "", to: "", kind: "", campaign: "" }); };
  const nothingYet = !data.states.all && !filtered;
  const select = (key: string, label: string, first: string, options: [string, string][], className = "") => (
    <div className={className}>
      <Field label={label}>{(p) => <select {...p} value={query.get(key) ?? ""} onChange={(e) => change({ [key]: e.target.value })}><option value="">{first}</option>{options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>}</Field>
    </div>
  );

  return (
    <>
      <div className="page-head"><Title help="write">Posts</Title><div className="row"><SpeakButton /><Link to="/calendar" className="button quiet">Calendar</Link></div></div>
      {nothingYet ? <Notice title="There are no posts yet">Ask for one in the <Link to="/chat">chat</Link>, or <Link to="/posts/new">write it yourself</Link>.</Notice> : (
        <>
          <nav className="tabs" aria-label="Where the posts stand">
            {(["all", ...STATES] as const).filter((s) => s === "all" || data.states[s] > 0 || s === state).map((s) => (
              <button key={s} type="button" aria-current={(state ?? "all") === s ? "page" : undefined} onClick={() => change({ state: s === "all" ? "" : s })}>{s === "all" ? "All" : STATE_NAME[s]} <span className="muted">{data.states[s]}</span></button>
            ))}
          </nav>
          <form role="search" className={`card filters ${more ? "open" : ""}`} onSubmit={(e) => { e.preventDefault(); change({ q: typed.trim() }); }}>
            <div className="search"><Field label="Search">{(p) => <input {...p} type="search" placeholder="Words in the post" value={typed} onChange={(e) => setTyped(e.target.value)} />}</Field></div>
            {select("channel", "Channel", "All channels", data.channels.map((c) => [c.key, c.label ? `${c.name}: ${c.label}` : data.channels.some((x) => x.name === c.name && x.label) ? `${c.name}, without an account` : c.name]))}
            <div>
              <Field label="Date">{(p) => (
                <select {...p} value={own || isDate(date) ? date : ""} onChange={(e) => change(e.target.value === "own" ? { date: "own", from: from || day(-29), to: to || today } : { date: e.target.value, from: "", to: "" })}>
                  <option value="">Any date</option>
                  {Object.entries(DATES).map(([value, [name]]) => <option key={value} value={value}>{name}</option>)}
                  <option value="own">Choose days</option>
                </select>
              )}</Field>
            </div>
            {own && (
              <>
                <div><Field label="From">{(p) => <input {...p} type="date" value={from} max={to || undefined} onChange={(e) => change({ from: e.target.value })} />}</Field></div>
                <div><Field label="To">{(p) => <input {...p} type="date" value={to} min={from || undefined} onChange={(e) => change({ to: e.target.value })} />}</Field></div>
              </>
            )}
            {select("kind", "Kind of post", "All kinds", Object.entries(KINDS), "extra")}
            {data.campaigns.length > 0 && select("campaign", "Campaign", "All campaigns", data.campaigns.map((c) => [c, c]), "extra")}
            <button type="button" className="link more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer filters" : `More filters${hidden ? ` (${hidden} in use)` : ""}`}</button>
          </form>
          <div className="row between">
            <div className="row"><p className="muted" role="status">{data.total === 1 ? "1 post" : `${data.total.toLocaleString()} posts`}{state && `, ${STATE_NAME[state].toLowerCase()}`}</p>{filtered && <button type="button" className="link" onClick={clear}>Clear the filters</button>}</div>
            <select className="order" aria-label="Order" value={query.get("sort") ?? "new"} onChange={(e) => change({ sort: e.target.value === "new" ? "" : e.target.value })}>{Object.entries(SORTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>
          </div>
          {!data.total ? <Notice title="No post fits">{filtered ? <>Change a filter, or <button type="button" className="link" onClick={clear}>clear them all</button>.</> : "There is nothing here right now."}</Notice> : (
            <ul className="post-list">{data.posts.map((p) => <PostRow key={p.id} post={p} channel={query.get("channel")} onChange={() => void reload()} />)}</ul>
          )}
          {data.total > data.posts.length && <div className="actions start"><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button><span className="muted">{data.posts.length} of {data.total.toLocaleString()}</span></div>}
        </>
      )}
    </>
  );
}

const keyOf = (t: Target) => `${t.network}/${t.accountId ?? ""}`;

function PostRow({ post, channel, onChange }: { post: Post; channel: string | null; onChange: () => void }) {
  const { settings } = useApp();
  // Everything about the chosen channel comes first, because the row is about it.
  const targets = channel ? post.targets.toSorted((a, b) => Number(keyOf(b) === channel) - Number(keyOf(a) === channel)) : post.targets;
  const files = filesInUse(channel ? { media: post.media, targets: targets.filter((t) => keyOf(t) === channel) } : post);
  const about = channel ? targets.filter((t) => keyOf(t) === channel) : targets;
  const states = statesOf(post.status, about.map((t) => ({ status: t.status, gone: !!t.result?.gone })));
  const sent = about.flatMap((t) => t.sentAt ?? []);
  const when = sent.length ? showLocal(utcToLocal(Math.min(...sent), settings.timezone)) : post.scheduledLocal ? showLocal(post.scheduledLocal) : null;
  const name = postName(post);
  const stuck = targets.filter((t) => NEEDS_YOU.includes(t.status));
  const problems = targets.flatMap((t) => (t.status === "idle" ? t.problems : []));
  return (
    <li className="post-card">
      <div className="post-row">
        {files[0] && <div className="thumbs small"><MediaThumb item={files[0]} />{files.length > 1 && <span className="muted">+{files.length - 1}</span>}</div>}
        <div className="stack">
          <div className="row">
            {states.map((s) => <Badge key={s} tone={TONE[s]}>{s === "draft" ? "Draft" : s === "review" ? "Waiting for approval" : STATE_NAME[s]}</Badge>)}
            <span className="muted">{when ?? "No date yet"}</span>
            {post.campaign && <span className="chip">{post.campaign}</span>}
          </div>
          <h2><Link to={`/posts/${post.id}`}>{name}</Link></h2>
          {post.title && post.text.trim() !== name && <p className="post-text clamp">{post.text}</p>}
          {targets.length > stuck.length && <ul className="by-channel">{targets.filter((t) => !stuck.includes(t)).map((t) => <ChannelLine key={t.id} post={post} target={t} onChange={onChange} />)}</ul>}
          {!targets.length && <p className="muted">No channel chosen yet</p>}
          {problems.length > 0 && <p className="bad-text">{problems.join(" ")}</p>}
        </div>
      </div>
      {stuck.length > 0 && <ul className="targets">{stuck.map((t) => <TargetResult key={t.id} post={post} target={t} onChange={onChange} />)}</ul>}
      <PostActions post={post} onChange={onChange} onDeleted={onChange} />
    </li>
  );
}

/** One channel of a post, with its numbers as soon as it is online. */
function ChannelLine({ post, target: t, onChange }: { post: Post; target: Target; onChange: () => void }) {
  const { accounts } = useApp();
  const online = t.status === "sent" || t.status === "done";
  const label = t.accountLabel && accounts.filter((a) => a.network === t.network).length > 1 ? t.accountLabel : null;
  return (
    <li>
      <span>{online && t.remoteUrl && !t.result?.gone ? <a href={t.remoteUrl} target="_blank" rel="noreferrer" aria-label={`Open ${postName(post)} on ${t.networkName}`}>{t.networkName}</a> : t.networkName}{label && <span className="muted"> {label}</span>}</span>
      {online ? <PostResult target={t.id} name={postName(post)} network={t.networkName} automatic={t.automatic} result={t.result} onChange={onChange} />
        : t.status === "removed" && t.result && hasNumbers(t.result.numbers) ? <PostResult target={t.id} name={postName(post)} network={t.networkName} automatic={false} result={{ ...t.result, gone: true }} onChange={onChange} />
        : <span className="muted">{TARGET_STATUS[t.status][1]}</span>}
    </li>
  );
}

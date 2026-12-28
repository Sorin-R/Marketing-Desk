import { type ReactNode, useState } from "react";
import type { PlaceKind } from "../shared/competitors.ts";
import { type ChannelRow, type HistoryLine, LONGEST_TOPIC, type TagRow, type TopicRow, TRADE_PERIODS, type TradeView, type UsualRow, worthTrying } from "../shared/trade.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { useWaiting } from "./cards.tsx";
import { Chart, ChartCard, type TableOf, Times, timesTable, Works } from "./charts.tsx";
import { showLocal, showMoney, showNumber } from "./format.ts";
import { apiAddress } from "./here.ts";
import { Icon } from "./icons.tsx";
import { type Column, Ranking } from "./ranking.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Menu, Notice, Segments, useAction, useLoad, useToast } from "./ui.tsx";
import { Out, showDay, useIdea } from "./watching.tsx";

/** What works in the trade: topics, hashtags, forms and times of all competitors together, beside the own posts. */

const lang = navigator.language;
const short = (n: number, digits = 1) => n.toLocaleString(lang, { maximumFractionDigits: digits });
const times = (n: number) => `${n.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ×`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${showNumber(Math.abs(n))}`;
const percent = (n: number) => `${short(n)}%`;
const PERIOD: Record<(typeof TRADE_PERIODS)[number], string> = { 28: "28 days", 90: "90 days", 365: "1 year" };
const You = () => <Badge tone="info">You</Badge>;

const remembered = () => TRADE_PERIODS.find((d) => String(d) === localStorage.getItem("trade-days")) ?? 90;

export function Trade() {
  const [days, setDays] = useState(remembered);
  const [kind, setKind] = useState<PlaceKind | null>(null);
  const asked = `days=${days}${kind ? `&kind=${kind}` : ""}`;
  const { data, error, set, reload } = useLoad(() => api.get<TradeView>(`/competitors/trade?${asked}`), [asked]);
  useWaiting(!!data?.topics.working, reload);
  if (!data) return <Loading error={error} />;
  if (!data.kinds.length) return <p className="muted">The app has no posts to compare yet. It reads Instagram, Bluesky and Mastodon. Add one of these channels to a competitor.</p>;
  const shown = data.kinds.find((k) => k.kind === kind)?.name ?? "All networks";
  const save = () => { const a = document.createElement("a"); a.href = apiAddress(`/competitors/trade/download?${asked}`); a.download = ""; a.click(); };
  return (
    <div className={`trade ${data.days !== days || data.kind !== kind ? "stale" : ""}`}>
      <div className="row between">
        <p className="muted">{posts(data.posts.theirs)} of your competitors, {data.posts.mine} of yours{data.since && data.since > Date.now() - days * 86_400_000 ? `. The app has theirs since ${showDay(data.since)}` : ""}</p>
        <div className="toolbar no-print">
          {data.kinds.length > 1 && <Menu label={`Network: ${shown}. Change`} button={<><span className="grow">{shown}</span><Icon name="down" /></>} className="button normal choose" groups={[
            { items: [{ key: "all", label: "All networks", on: kind === null, pick: () => setKind(null) }] },
            { title: "One network", items: data.kinds.map((k) => ({ key: k.kind, label: k.name, on: k.kind === kind, pick: () => setKind(k.kind) })) },
          ]} />}
          <Segments label="Period" value={days} options={TRADE_PERIODS.map((d) => [d, PERIOD[d]] as const)} onChange={(d) => { setDays(d); localStorage.setItem("trade-days", String(d)); }} />
          <Button onClick={save}><Icon name="sheet" />Excel</Button>
        </div>
      </div>
      <Usual rows={data.usual} />
      <Topics data={data} set={set} asked={asked} />
      <div className="board two even">
        <ChartCard title="How their posts are made" help={data.groups.length ? "Next to what is usual in the same channel. With few posts, see it as a hint." : undefined}>
          {data.groups.length ? <Works groups={data.groups} /> : <p className="muted">It is too early to say. This needs five posts in one channel that have been online for two days, and posts that differ from each other.</p>}
        </ChartCard>
        <ChartCard title="When their posts do best" help="Weekdays and hours on the clock of your business, next to what is usual." table={timesTable(data.times)}>
          {data.times.some((t) => t.change !== null) ? <Times cells={data.times} /> : <p className="muted">It is too early to say.</p>}
        </ChartCard>
      </div>
      {data.tags.length > 0 && <Tags rows={data.tags} />}
      <Channels rows={data.rows} />
      <History view={data} />
      {data.paid.length > 0 && (
        <section aria-labelledby="paid">
          <h2 id="paid">Maybe paid for</h2>
          <p className="help">Far more views than usual, but hardly more likes and comments. That happens when somebody pays to show a post. It is a guess: a post can also be passed around elsewhere.</p>
          <ul className="list">{data.paid.map((p) => (
            <li key={p.id} className="row"><span className="grow"><strong><Link to={`/competitors/${p.who}`}>{p.name}</Link></strong> <span className="muted">{p.channel}, {showDay(p.at)}</span><span className="of">{p.text || "Without words"}</span></span>
              <span className="muted">{showNumber(p.views)} views, usual {showNumber(p.usual)}</span>{p.url && <Out to={p.url}>Open it</Out>}</li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
const posts = (n: number) => `${showNumber(n)} ${n === 1 ? "post" : "posts"}`;

/** The one in the middle of all competitors, beside the own channel. */
function Usual({ rows }: { rows: UsualRow[] }) {
  const line = (name: string, them: number | null, you: number | null | undefined, show: (n: number) => string) => (them === null && you == null ? null : (
    <tr key={name}><th scope="row">{name}</th><td className="number">{them === null ? "–" : show(them)}</td><td className="number">{you == null ? "–" : show(you)}</td></tr>
  ));
  return (
    <section aria-labelledby="usual">
      <h2 id="usual">Usual in your trade</h2>
      <div className="usual-list">
        {rows.map((r) => (
          <div key={r.kind} className="card">
            <div className="row between"><h3>{r.channel}</h3>{r.share !== null && <span className="share"><strong>{percent(r.share)}</strong> <span className="muted">of all responses are yours</span></span>}</div>
            <table>
              <thead><tr><td /><th scope="col">{r.of === 1 ? "The other one" : `Middle of ${r.of}`}</th><th scope="col">You</th></tr></thead>
              <tbody>
                {line("Posts a week", r.theirs.perWeek, r.mine?.perWeek, (n) => short(n))}
                {line("Responses to a usual post", r.theirs.usual, r.mine?.usual, (n) => showNumber(Math.round(n)))}
                {line("For every 100 followers", r.theirs.rate, r.mine?.rate, (n) => short(n, 2))}
                {line("Followers", r.theirs.followers, r.mine?.followers, (n) => showNumber(Math.round(n)))}
                {line("New followers in 28 days", r.theirs.growth, r.mine?.growth, (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${percent(Math.abs(n))}`)}
              </tbody>
            </table>
            {!r.mine && <p className="help">You have not connected {r.channel} yourself.</p>}
          </div>
        ))}
      </div>
      <p className="help">“Middle” means that half of your competitors are above it. For you, the app counts only posts that went out with it.</p>
    </section>
  );
}

const TOPIC_COLUMNS: Column<TopicRow>[] = [
  { key: "times", name: "Times their usual", help: "The post in the middle, next to what is usual in the same channel", value: (t) => t.theirs.times, show: times },
  { key: "posts", name: "Their posts", value: (t) => t.theirs.posts },
  { key: "lately", name: "Yours in 28 days", value: (t) => t.lately.mine },
  { key: "mine", name: "Times your usual", value: (t) => t.mine.times, show: times },
];

function Topics({ data, set, asked }: { data: TradeView; set: (v: TradeView) => void; asked: string }) {
  const { topics } = data, { list, working, problem, unsorted, rough } = topics;
  const { connections } = useApp();
  const [busy, run] = useAction();
  const [naming, setNaming] = useState<TopicRow | "new" | null>(null);
  const toast = useToast(), start = useIdea();
  const at = (path: string) => `/competitors/trade/${path}?${asked}`;
  const sort = (anew = false) => void run(async () => set(await api.post<TradeView>(at("sort"), { anew })));
  const plan = (t: TopicRow) => void run(async () => { set(await api.post<TradeView>(at(`topics/${t.id}/plan`))); toast("It is in the next weekly plan."); });
  const write = (t: TopicRow) => void run(async () => start((await api.get<{ brief: string }>(`/competitors/trade/topics/${t.id}/idea`)).brief));
  const cost = rough ? `Our rough guess is ${showMoney(rough[0])} to ${showMoney(rough[1])} at your AI provider.` : "Your AI provider may charge a little for it.";
  const next = list.filter(worthTrying).slice(0, 3);
  return (
    <section aria-labelledby="topics">
      <div className="row between">
        <h2 id="topics">Topics</h2>
        {list.length > 0 && !working && (
          <div className="actions no-print">
            <Button kind="quiet" onClick={() => setNaming("new")}><Icon name="plus" />Add a topic</Button>
            {unsorted > 0 && topics.hasAi && <Button busy={busy} title={cost} onClick={() => sort()}>Sort {unsorted} new {unsorted === 1 ? "post" : "posts"}</Button>}
          </div>
        )}
      </div>
      {working && <div className="card row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{working}</strong></span><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<TradeView>(at("stop"))))}>Cancel</Button></div>}
      {problem && <Notice kind="bad" title="The posts could not be sorted"><p>{problem}</p>{topics.hasAi && <button type="button" className="link" disabled={busy} onClick={() => sort()}>Try again</button>}</Notice>}
      {!list.length && !working && (
        <div className="card stack">
          <p>Your AI reads the posts and sorts them by what they are about. Then you see which topics people like, and which of them you have not talked about yet.</p>
          {topics.hasAi ? unsorted > 0 ? <div className="actions start"><Button kind="primary" busy={busy} onClick={() => sort()}>Sort {unsorted} {unsorted === 1 ? "post" : "posts"} by topic</Button><span className="muted">{cost}</span></div> : <p className="muted">There are no posts with words yet.</p> : <p><Link to="/settings">Add an AI model</Link> <span className="muted">It sorts the posts.</span></p>}
        </div>
      )}
      {next.length > 0 && !working && (
        <ul className="gaps">{next.map((t) => (
          <li key={t.id}>
            <strong>{t.name}</strong>
            <p className="muted">{times(t.theirs.times!)} the usual at {t.who.length <= 2 ? t.who.join(" and ") : `${t.who.length} competitors`}. You posted nothing about it in the last 28 days.</p>
            <div className="actions start"><Button busy={busy} onClick={() => plan(t)}>Put it into the weekly plan</Button>{connections.length > 0 && <Button kind="quiet" disabled={busy} onClick={() => write(t)}>Make a post</Button>}</div>
          </li>
        ))}</ul>
      )}
      {list.length > 0 && (
        <>
          <Ranking label="Topics" first="Topic" start="times" unknown="Too few posts to say" columns={TOPIC_COLUMNS} rows={list.map((t) => ({ id: t.id, item: t, head: (
            <span className="topic-name"><span className="grow">{t.name}<span className="of muted">{t.who.length ? t.who.join(", ") : "Nobody but you"}</span></span>
              <Menu label={`${t.name}: more`} button={<Icon name="more" />} className="icon-button no-print" groups={[{ items: [
                { key: "plan", icon: "plan", label: "Put it into the weekly plan", pick: () => plan(t) }, ...(connections.length ? [{ key: "write", icon: "pen" as const, label: "Make a post about it", pick: () => write(t) }] : []),
                { key: "name", icon: "pen", label: "Rename", note: "The name of another topic joins the two", pick: () => setNaming(t) },
                { key: "bin", icon: "bin", label: "Remove", note: "Its posts can be sorted again", danger: true, pick: () => void run(async () => set(await api.delete<TradeView>(at(`topics/${t.id}`)))) },
              ] }]} /></span>
          ) }))} />
          <div className="row between">
            <p className="help">A dash means: too few posts to say. {topics.at && `Sorted by your AI on ${showDay(topics.at)}${topics.cost ? ` for ${showMoney(topics.cost)}` : ""}. `}What did well for others is a hint, not a promise.</p>
            {topics.hasAi && !working && <ConfirmButton tone="primary" busy={busy} confirm="Sort everything again" onConfirm={() => sort(true)} question="Your AI makes new topics and sorts all posts again. Topics that you added or renamed stay. It costs about as much as the first time.">Sort everything again</ConfirmButton>}
          </div>
        </>
      )}
      {naming && <NameTopic topic={naming === "new" ? null : naming} asked={asked} set={set} onClose={() => setNaming(null)} />}
    </section>
  );
}

function NameTopic({ topic, asked, set, onClose }: { topic: TopicRow | null; asked: string; set: (v: TradeView) => void; onClose: () => void }) {
  const [name, setName] = useState(topic?.name ?? "");
  const [busy, run] = useAction();
  const save = () => void run(async () => { set(topic ? await api.put<TradeView>(`/competitors/trade/topics/${topic.id}?${asked}`, { name }) : await api.post<TradeView>(`/competitors/trade/topics?${asked}`, { name })); onClose(); });
  return (
    <Dialog title={topic ? "Rename this topic" : "Add a topic"} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Name" help={topic ? undefined : "Afterwards, let your AI sort the posts that have no topic yet."}>{(p) => <input {...p} value={name} maxLength={LONGEST_TOPIC} autoFocus onChange={(e) => setName(e.target.value)} placeholder="How it is made" />}</Field>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!name.trim()}>Save</Button></div>
      </form>
    </Dialog>
  );
}

const TAG_COLUMNS: Column<TagRow>[] = [
  { key: "posts", name: "Their posts", value: (t) => t.theirs.posts }, { key: "times", name: "Times their usual", value: (t) => t.theirs.times, show: times },
  { key: "own", name: "Your posts", value: (t) => t.mine.posts }, { key: "mine", name: "Times your usual", value: (t) => t.mine.times, show: times },
];
const FEW_TAGS = 8;
function Tags({ rows }: { rows: TagRow[] }) {
  const [every, setEvery] = useState(false);
  return (
    <section aria-labelledby="tags">
      <h2 id="tags">Hashtags</h2>
      <Ranking label="Hashtags" first="Hashtag" start="posts" unknown="Too few posts to say" columns={TAG_COLUMNS} rows={(every ? rows : rows.slice(0, FEW_TAGS)).map((t) => ({ id: t.tag, item: t, head: <>#{t.tag}<span className="of muted">{t.who.length ? t.who.join(", ") : "Only you"}</span></> }))} />
      {rows.length > FEW_TAGS && <button type="button" className="link no-print" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? "Show fewer" : `Show all ${rows.length} hashtags`}</button>}
      <p className="help">Posts with a hashtag that do well can do well for other reasons too. Use hashtags that fit your post.</p>
    </section>
  );
}

const CHANNEL_COLUMNS: Column<ChannelRow>[] = [
  { key: "followers", name: "Followers", value: (r) => r.followers }, { key: "gained", name: "Gained lately", help: "In 28 days at most", value: (r) => r.gained, show: signed },
  { key: "growth", name: "Growth", help: "Followers gained in 28 days, in percent", value: (r) => r.growth, show: (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${percent(Math.abs(n))}` },
  { key: "perWeek", name: "Posts a week", help: "In the last four weeks", value: (r) => r.perWeek, show: (n) => short(n) }, { key: "usual", name: "Usual responses", help: "Half of the posts get more", value: (r) => r.usual },
  { key: "rate", name: "For 100 followers", help: "Usual responses for every 100 followers", value: (r) => r.rate, show: (n) => short(n, 2) }, { key: "share", name: "Share", help: "Its part of all responses in this network", value: (r) => r.share, show: percent },
  { key: "posts", name: "Posts", help: "In the chosen time", value: (r) => r.posts }, { key: "responses", name: "Responses", help: "In the chosen time", value: (r) => r.responses },
  { key: "hits", name: "Twice the usual", help: "Posts with at least twice the usual responses", value: (r) => r.hits }, { key: "videos", name: "Videos", help: "Part of the posts that are videos", value: (r) => r.videos, show: percent },
  { key: "tags", name: "Hashtags a post", value: (r) => r.tags, show: (n) => short(n) },
];
const FIRST_COLUMNS = ["followers", "growth", "perWeek", "usual", "rate", "share"];
const kept = (): string[] => { try { const list: unknown = JSON.parse(localStorage.getItem("trade-columns") ?? "null"); return Array.isArray(list) && CHANNEL_COLUMNS.some((c) => list.includes(c.key)) ? (list as string[]) : FIRST_COLUMNS; } catch { return FIRST_COLUMNS; } };

function Channels({ rows }: { rows: ChannelRow[] }) {
  const [on, setOn] = useState(kept);
  const turn = (key: string) => { const next = on.includes(key) ? on.filter((k) => k !== key) : [...on, key]; if (!next.length) return; setOn(next); localStorage.setItem("trade-columns", JSON.stringify(next)); };
  const columns = CHANNEL_COLUMNS.filter((c) => on.includes(c.key));
  const several = new Set(rows.map((r) => r.kind)).size > 1;
  return (
    <section aria-labelledby="each">
      <div className="row between"><h2 id="each">Every channel</h2>
        <Menu end label="Choose the columns" className="button quiet no-print" button={<><Icon name="settings" />Columns</>} groups={[{ title: "Show in the table", items: CHANNEL_COLUMNS.map((c) => ({ key: c.key, label: c.name, note: c.help, on: on.includes(c.key), pick: () => turn(c.key) })) }]} /></div>
      <Ranking key={columns.map((c) => c.key).join()} label="Every channel" first="Channel" start={columns[0]!.key} unknown="Not known yet" columns={columns} rows={rows.map((r, i) => ({
        id: i, item: r, head: <>{r.who === null ? <>{r.name} <You /></> : <Link to={`/competitors/${r.who}`}>{r.name}</Link>}{several && <span className="of muted">{r.channel}</span>}</>,
      }))} />
    </section>
  );
}

const MEASURES = [["posts", "Posts"], ["responses", "Responses"], ["followers", "Followers"]] as const;
const shortDay = (day: string) => showLocal(`${day}T00:00`, { day: "numeric", month: "short" });

/** Each business in its own small chart, so that many of them stay readable. */
function History({ view }: { view: TradeView }) {
  const [what, setWhat] = useState<(typeof MEASURES)[number][0]>("posts");
  const { weeks, lines } = view.history;
  const some = lines.filter((l) => (what === "followers" ? l.followers.filter((f) => f !== null).length > 1 : l.posts.some((n) => n > 0)));
  const table: TableOf = { head: ["Week until", ...some.map((l) => l.name)], rows: weeks.map((w, i): TableOf["rows"][number] => [shortDay(w.to), ...some.map((l) => l[what][i] ?? null)]).toReversed() };
  const total = (l: HistoryLine): ReactNode => {
    if (what !== "followers") return showNumber(l[what].reduce((a, n) => a + n, 0));
    const known = l.followers.filter((f) => f !== null), by = known.at(-1)! - known[0]!;
    return <>{showNumber(known.at(-1)!)} <span className="muted">{by === 0 ? "no change" : signed(by)}</span></>;
  };
  return (
    <ChartCard title="Week by week" help={`${what === "followers" ? "All channels of a business together, at the end of each week" : "For each week"}. Every business has its own scale.`} table={some.length ? table : undefined} actions={<Segments label="What the charts show" value={what} options={MEASURES} onChange={setWhat} />}>
      {some.length ? (
        <div className="many">{some.map((l) => (
          <figure key={l.who ?? "own"}><figcaption><strong>{l.name}{l.who === null && <> <You /></>}</strong><span>{total(l)}</span></figcaption>
            <Chart kind={what === "followers" ? "lines" : "columns"} zero={what !== "followers"} whole height={130} label={`${MEASURES.find(([k]) => k === what)![1]} of ${l.name}, week by week`} series={[{ key: "n", name: what, color: l.who === null ? "var(--c2)" : "var(--chart)" }]}
              points={weeks.map((w, i) => ({ short: shortDay(w.to), title: `${shortDay(w.from)} to ${shortDay(w.to)}`, values: [l[what][i] ?? null] }))} />
          </figure>
        ))}</div>
      ) : <p className="muted">There is nothing to show yet. The app keeps the numbers from now on for one year.</p>}
    </ChartCard>
  );
}

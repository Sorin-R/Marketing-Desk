import { type ReactNode, useState } from "react";
import { bestTimes, type Bucket, buckets, growth, intoBuckets, type Measure, measured } from "../../shared/board.ts";
import { type ChannelResult, COMMON, ENOUGH_POSTS, isPart, METRICS, type Metric, type MetricsView, PERIODS, responseRate, responses, hasResponses, type ResultRow, sumUp, type WorksGroup } from "../../shared/results.ts";
import { SALES_PERIODS } from "../../shared/sales.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { Chart, ChartCard, Legend, nextToUsual, type Point, type Series, Spark, type TableOf, Times, timesTable } from "../charts.tsx";
import { showLocal, showMoment, showNumber } from "../format.ts";
import { apiAddress } from "../here.ts";
import { Icon } from "../icons.tsx";
import { Ranking, Unknown } from "../ranking.tsx";
import { go, Link, usePath } from "../router.tsx";
import { Customers } from "../sales.tsx";
import { askChat } from "../tools.tsx";
import { Button, Loading, Menu, type MenuGroup, Notice, Segments, useAction, useLoad, useToast } from "../ui.tsx";

const NAMES: Record<Measure, string> = { views: "Views", responses: "Responses", rate: "Response rate", followers: "Followers", posts: "Posts" };
const HELP: Record<Measure, string> = {
  views: "All views so far of the posts that went out then.", responses: "Likes, comments, shares and saves so far of the posts that went out then.", rate: "Responses for every 100 views, for the posts that went out then.",
  followers: "As counted by the app once a day.", posts: "How many posts went out. A post counts once for each channel.",
};
const unitOf = (m: Measure) => (m === "rate" ? "percent" as const : undefined);
const shortDay = (day: string) => showLocal(`${day}T00:00`, { day: "numeric", month: "short" });
const longDay = (day: string) => showLocal(`${day}T00:00`, { weekday: "short", day: "numeric", month: "short" });
const title = (b: Bucket) => (b.from === b.to ? longDay(b.from) : `${shortDay(b.from)} to ${shortDay(b.to)}`);
const nameOf = (c: ChannelResult, all: ChannelResult[]) => (all.some((x) => x !== c && x.network === c.network) ? `${c.name}, ${c.label ?? "without an account"}` : c.name);
const followersOf = (c: ChannelResult) => c.account?.now.find((n) => n.key === "followers")?.value ?? null;

/** A channel keeps its colour in every chart and every period. More than eight colours cannot be told apart, the rest shares a grey. */
const COLOURS = 8;
function useColours(data: MetricsView | null): (key: string) => string {
  const { accounts } = useApp();
  const own = [...accounts].sort((a, b) => a.id - b.id).map((a) => `${a.network}/${a.id}`);
  const order = [...own, ...(data?.channels.map((c) => c.key).filter((k) => !own.includes(k)).sort() ?? [])];
  return (key) => { const i = order.indexOf(key); return i >= 0 && i < COLOURS ? `var(--c${i + 1})` : "var(--c-rest)"; };
}

const remembered = <T extends number>(place: string, list: readonly T[], usual: T): T => list.find((d) => d === Number(localStorage.getItem(place))) ?? usual;

/** How the channels and the posts did: all of them together, one channel with everything its network tells, or the customers they brought. */
export function Metrics() {
  const { accounts } = useApp();
  const { query } = usePath();
  const customers = query.get("show") === "customers";
  const [days, setDays] = useState(() => remembered("results-days", PERIODS, 30));
  const [salesDays, setSalesDays] = useState(() => remembered("sales-days", SALES_PERIODS, 90));
  const { data, error, reload } = useLoad(() => api.get<MetricsView>(`/results?days=${days}`), [days]);
  const colour = useColours(data);
  const [busy, run] = useAction();
  const toast = useToast();
  if (!data) return <Loading error={error} />;

  const check = () => run(async () => { const { failed } = await api.post<{ failed: number }>("/results/check"); await reload(); toast(failed ? "Some numbers could not be read. The page says why." : "The numbers are up to date.", failed > 0); });
  const { channels } = data;
  const channel = customers ? null : channels.find((c) => c.key === query.get("channel")) ?? null;
  const open = (key: string) => go(key ? `/metrics?channel=${encodeURIComponent(key)}` : "/metrics", { replace: true });
  const save = (path: string) => { const a = document.createElement("a"); a.href = apiAddress(path); a.download = ""; a.click(); };
  const file = (key: string | null, as: "xlsx" | "csv") => save(`/results/download?days=${days}&as=${as}${key === null ? "" : `&channel=${encodeURIComponent(key)}`}`);
  const files = (key: string | null, id: string) => [
    { key: `${id}x`, icon: "sheet" as const, label: "Excel workbook", note: "Totals, posts, days and followers, each on its own sheet", pick: () => file(key, "xlsx") },
    { key: `${id}c`, icon: "download" as const, label: "CSV", note: "One table, post by post", pick: () => file(key, "csv") },
  ];
  const print = { key: "print", icon: "print" as const, label: "Print or save as PDF", note: "The page as you see it", pick: () => printPage() };
  const downloads: MenuGroup[] = customers ? [{ title: "Customers", items: [
    { key: "x", icon: "sheet", label: "Excel workbook", pick: () => save(`/sales/download?days=${salesDays}&as=xlsx`) },
    { key: "c", icon: "download", label: "CSV", pick: () => save(`/sales/download?days=${salesDays}&as=csv`) }, print,
  ] }] : [
    { title: channel ? nameOf(channel, channels) : "All channels", items: [...files(channel?.key ?? null, "now"), print] },
    ...(channel ? [{ title: "All channels", items: files(null, "all") }] : []),
    ...(channels.length > 1 ? [{ title: "One channel, as Excel", items: channels.filter((c) => c !== channel).map((c) => ({ key: c.key, icon: "sheet" as const, label: nameOf(c, channels), pick: () => file(c.key, "xlsx") })) }] : []),
  ];
  const shown = customers ? "Customers" : channel ? nameOf(channel, channels) : "All channels";
  return (
    <div className={`metrics ${data.days !== days ? "stale" : ""}`}>
      <div className="page-head">
        <h1>Metrics<span className="print-only">: {shown}, last {customers ? salesDays : days} days</span></h1>
        <div className="toolbar no-print">
          <Menu label={`Show: ${shown}. Change`} button={<>{channel && <i className="key" style={{ background: colour(channel.key) }} />}<span className="grow">{shown}</span><Icon name="down" /></>} className="button normal choose" groups={[
            { items: [{ key: "all", label: "All channels", on: !channel && !customers, pick: () => open("") }] },
            ...(channels.length ? [{ title: "One channel", items: channels.map((c) => ({ key: c.key, label: <><i className="key" style={{ background: colour(c.key) }} />{c.name}</>, note: c.label ?? undefined, on: c === channel, pick: () => open(c.key) })) }] : []),
            { items: [{ key: "customers", label: "Customers", note: "What brings people who buy", on: customers, pick: () => go("/metrics?show=customers", { replace: true }) }] },
          ]} />
          {customers ? <Segments label="Period" value={salesDays} options={SALES_PERIODS.map((d) => [d, d === 365 ? "1 year" : `${d} days`] as const)} onChange={(d) => { setSalesDays(d); localStorage.setItem("sales-days", String(d)); }} />
            : <Segments label="Period" value={days} options={PERIODS.map((d) => [d, `${d} days`] as const)} onChange={(d) => { setDays(d); localStorage.setItem("results-days", String(d)); }} />}
          {!customers && (data.rows.some((r) => r.automatic) || channels.some((c) => c.account)) && <Button className="check" busy={busy} onClick={() => void check()}>{!busy && <Icon name="refresh" />}{busy ? "Asking the networks" : "Check now"}</Button>}
          {(customers || channels.length > 0) && <Menu end className="button primary" button={<><Icon name="download" />Download</>} groups={downloads} />}
        </div>
      </div>
      {customers ? <Customers days={salesDays} /> : !channels.length ? (
        <Notice title={`Nothing was published in the last ${days} days`}>{accounts.length ? <>As soon as a post is online, this page shows how it does. <Link to="/chat">Plan a post in the chat</Link></> : <>First <Link to="/channels">connect a channel</Link> and publish a post. This page then shows how it does.</>}</Notice>
      ) : (
        <>
          <Board key={channel?.key ?? ""} data={data} channel={channel} colour={colour} open={open} />
          <p className="help">{data.lastAt ? `Last checked ${showMoment(data.lastAt)}. ` : ""}The app checks new posts every two hours and older ones less often, for 90 days, and the channels every six hours. A dash means that the network does not tell.</p>
        </>
      )}
    </div>
  );
}
/** The menu must be closed before the page is printed. */
const printPage = () => setTimeout(() => window.print(), 80);

const MEASURES: Measure[] = ["views", "responses", "rate", "followers", "posts"];

function Board({ data, channel, colour, open }: { data: MetricsView; channel: ChannelResult | null; colour: (key: string) => string; open: (key: string) => void }) {
  const { connections } = useApp();
  const [measure, setMeasure] = useState<Measure>("views");
  const rows = channel ? data.rows.filter((r) => r.channel === channel.key) : data.rows;
  const list = channel ? [channel] : data.channels;
  const now = sumUp(rows), before = channel ? data.beforeOf[channel.key] : data.before;
  const parts = buckets(data.today, data.days), byPart = intoBuckets(rows, parts);
  const each = data.days > 31 ? "week" : "day";

  const histories = list.flatMap((c) => { const h = data.followers[c.key]; return h?.length ? [{ channel: c, history: h }] : []; });
  const followers = list.some((c) => followersOf(c) !== null) ? list.reduce((a, c) => a + (followersOf(c) ?? 0), 0) : null;
  const gained = histories.filter((h) => h.history.length > 1).reduce((a, { history: h }) => a + h.at(-1)!.value - h[0]!.value, 0);
  const since = histories.length ? histories.map((h) => h.history[0]!.day).sort()[0]! : null;
  const followerDays = [...new Set(histories.flatMap((h) => h.history.map((d) => d.day)))].sort();
  const allFollowers = followerDays.map((day) => histories.reduce((a, { history: h }) => a + (h.findLast((d) => d.day <= day) ?? h[0]!).value, 0));

  const notes = channel ? [...new Set([channel.account?.note, ...rows.map((r) => (r.result?.gone ? null : r.result?.note))].filter((n): n is string => !!n))] : data.notes;
  const best = [...rows].filter((r) => r.result && scoreOf(r, measure)).sort((a, b) => scoreOf(b, measure)! - scoreOf(a, measure)!).slice(0, 4);
  const cells = bestTimes(rows), enough = cells.filter((c) => c.change !== null).length > 1;
  return (
    <>
      {notes.map((n) => <Notice key={n}>{n}</Notice>)}
      <div className="tiles" role="group" aria-label="What the chart shows">
        {MEASURES.map((m) => (
          <button key={m} type="button" className="tile" aria-pressed={m === measure} onClick={() => setMeasure(m)}>
            <span className="name">{NAMES[m]}</span>
            <span className="big">{m === "followers" ? (followers === null ? "–" : showNumber(followers)) : now[m] === null ? "–" : showNumber(now[m], unitOf(m))}</span>
            {m === "followers" ? (since && gained !== 0 ? <Change up={gained > 0} text={showNumber(Math.abs(gained))} after={`since ${shortDay(since)}`} /> : <span className="then">{followers === null ? "Not known" : "No change yet"}</span>)
              : m === "rate" ? (now.rate !== null && before?.rate != null ? <Change up={now.rate >= before.rate} text={`${showNumber(Math.abs(now.rate - before.rate))} points`} after={`from ${showNumber(before.rate, "percent")}`} /> : <span className="then">For every 100 views</span>)
              : <Compared now={now[m]} before={before?.[m]} days={data.days} />}
            <Spark values={m === "followers" ? allFollowers : byPart.map((p) => (p.length || m === "posts" ? measured(m, p) : m === "rate" ? null : 0))} />
          </button>
        ))}
      </div>

      <div className={`board ${channel ? "" : "two"}`}>
        <MainChart {...{ measure, parts, byPart, each, list, channel, colour, histories }} all={data.channels} />
        {!channel && <Compare measure={measure} channels={list} colour={colour} open={open} />}
      </div>

      {rows.length > 0 && (
        <div className="board two even">
          <ChartCard title="Best time to post" help={enough ? `Next to what is usual in ${channel ? "this channel" : "the same channel"}, in the last ${data.days} days.` : undefined} table={enough ? timesTable(cells) : undefined}>
            {enough ? <Times cells={cells} /> : <TooEarly works={data.works} />}
          </ChartCard>
          <ChartCard title="What works" help={data.works.ready ? `Next to what is usual${channel ? ", in all your channels together" : " in the same channel"}, in the last 90 days. With few posts, see it as a hint.` : undefined} actions={data.works.ready && connections.length > 0 ? <Button className="no-print" onClick={() => askChat("Look at my results. What worked, what did not, and what should I post next?")}>Ask for ideas</Button> : undefined}>
            {data.works.ready ? <Works groups={data.works.groups} /> : <TooEarly works={data.works} />}
          </ChartCard>
        </div>
      )}

      {best.length > 1 && (
        <section aria-labelledby="best">
          <h2 id="best">Best posts by {(measure === "followers" || measure === "posts" ? NAMES.responses : NAMES[measure]).toLowerCase()}</h2>
          <div className="best-posts">{best.map((r) => <Best key={r.targetId} row={r} colour={channel ? undefined : colour(r.channel)} />)}</div>
        </section>
      )}

      {channel ? <OneChannel channel={channel} days={data.days} /> : <ChannelTable channels={data.channels} open={open} />}

      {rows.length > 0 && (
        <section aria-labelledby="posts">
          <h2 id="posts">Every post</h2>
          <p className="help">Press a heading to sort by it. “Next to usual” compares a post with the others in its own channel. It needs {ENOUGH_POSTS} posts there that have been online for two days.</p>
          <PostRanking rows={rows} metrics={channel ? channel.metrics.filter((m) => !isPart(m.key) && m.posts > 0) : COMMON.filter((m) => rows.some((r) => r.result?.numbers[m] !== undefined)).map((key) => ({ key, name: METRICS[key].name, help: METRICS[key].help }))} channels={!channel} />
        </section>
      )}
    </>
  );
}

function scoreOf(r: ResultRow, measure: Measure): number | null {
  const n = r.result!.numbers;
  if (measure === "views") return n.views ?? null;
  return measure === "rate" ? responseRate(n) : hasResponses(n) ? responses(n) : null;
}

/** A change that rounds to nothing is neither good nor bad. */
const Change = ({ up, text, after }: { up: boolean; text: string; after: string }) => /^0(?![.,\d])/.test(text) ? <span className="then">About the same as before</span> : <span className="then"><b className={up ? "good-text" : "bad-text"}>{up ? "▲" : "▼"} {text}<span className="sr">{up ? " more" : " less"}</span></b> {after}</span>;
function Compared({ now, before, days }: { now: number | null; before: number | null | undefined; days: number }) {
  const g = growth(now, before);
  if (g === null) return <span className="then">Nothing in the {days} days before</span>;
  return Math.round(g * 100) === 0 ? <span className="then">As in the {days} days before</span> : <Change up={g > 0} text={`${Math.abs(Math.round(g * 100)).toLocaleString()}%`} after={`against the ${days} days before`} />;
}

interface MainProps { measure: Measure; parts: Bucket[]; byPart: ResultRow[][]; each: string; list: ChannelResult[]; all: ChannelResult[]; channel: ChannelResult | null; colour: (key: string) => string; histories: { channel: ChannelResult; history: { day: string; value: number }[] }[] }
function MainChart({ measure, parts, byPart, each, list, all, channel, colour, histories }: MainProps) {
  if (measure === "followers") {
    const line = (h: MainProps["histories"][number], height: number) => <Chart kind="lines" zero={false} whole height={height} label={`Followers of ${nameOf(h.channel, all)}`} series={[{ key: h.channel.key, name: "followers", color: colour(h.channel.key) }]} points={h.history.map((d) => ({ short: shortDay(d.day), title: longDay(d.day), values: [d.value] }))} />;
    const days = [...new Set(histories.flatMap((h) => h.history.map((d) => d.day)))].sort();
    const table: TableOf = { head: ["Day", ...histories.map((h) => nameOf(h.channel, all))], rows: days.toReversed().map((day) => [longDay(day), ...histories.map((h) => h.history.find((d) => d.day === day)?.value ?? null)]) };
    return (
      <ChartCard title="Followers" help={`${HELP.followers}${histories.length > 1 ? " Each channel has its own scale." : ""}`} table={histories.length ? table : undefined}>
        {!histories.length ? <p className="muted">{channel ? "This network does not tell how many followers you have, or the app has not asked yet." : "None of these networks tells how many followers you have, or the app has not asked yet."}</p>
          : histories.length === 1 ? line(histories[0]!, 270)
          : <div className="many">{histories.map((h) => { const by = h.history.at(-1)!.value - h.history[0]!.value; return <figure key={h.channel.key}><figcaption><strong>{nameOf(h.channel, all)}</strong><span>{showNumber(h.history.at(-1)!.value)} <span className="muted">{by === 0 ? "no change" : `${by > 0 ? "+" : "−"}${showNumber(Math.abs(by))}`}</span></span></figcaption>{line(h, 130)}</figure>; })}</div>}
      </ChartCard>
    );
  }
  const unit = unitOf(measure), name = `${NAMES[measure]} by ${each}`;
  const stacked = measure !== "rate" && !channel;
  // Channels without a colour of their own are one series together.
  const coloured = list.filter((c) => c.posts > 0 && colour(c.key) !== "var(--c-rest)"), rest = list.filter((c) => c.posts > 0 && !coloured.includes(c));
  const groups = stacked ? [...coloured.sort((a, b) => colour(a.key).localeCompare(colour(b.key))).map((c) => ({ keys: [c.key], series: { key: c.key, name: nameOf(c, all), color: colour(c.key) } })), ...(rest.length ? [{ keys: rest.map((c) => c.key), series: { key: "rest", name: rest.length === 1 ? nameOf(rest[0]!, all) : "Other channels", color: "var(--c-rest)" } }] : [])]
    : [{ keys: null, series: { key: "all", name: NAMES[measure].toLowerCase(), color: channel ? colour(channel.key) : "var(--chart)" } }];
  const series: Series[] = groups.map((g) => g.series);
  const points: Point[] = parts.map((p, i) => {
    const posts = byPart[i]!;
    return { short: shortDay(p.to), title: title(p), note: posts.length && measure !== "posts" ? `${posts.length} ${posts.length === 1 ? "post" : "posts"}` : undefined, values: groups.map((g) => { const own = g.keys ? posts.filter((r) => g.keys.includes(r.channel)) : posts; return own.length || measure === "posts" ? measured(measure, own) : null; }) };
  });
  const table: TableOf = { unit, head: [each === "day" ? "Day" : "Week", ...series.map((s) => (series.length === 1 ? NAMES[measure] : s.name))], rows: points.toReversed().map((p) => [p.title, ...p.values]) };
  return (
    <ChartCard title={name} help={HELP[measure]} table={table} legend={<Legend series={series} />}>
      <Chart kind={measure === "rate" ? "lines" : "columns"} whole={measure !== "rate"} height={270} label={name} unit={unit} series={series} points={points} />
    </ChartCard>
  );
}

/** The channels next to each other by what the big chart shows. */
function Compare({ measure, channels, colour, open }: { measure: Measure; channels: ChannelResult[]; colour: (key: string) => string; open: (key: string) => void }) {
  const value = (c: ChannelResult) => (measure === "followers" ? followersOf(c) : measure === "posts" ? c.posts : measure === "rate" ? c.rate : measure === "views" ? c.views : c.counted ? c.responses : null);
  const sorted = channels.map((c) => ({ c, v: value(c) })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1)), top = Math.max(...sorted.map((s) => s.v ?? 0), 0);
  return (
    <ChartCard title="Channels compared" help={`${NAMES[measure]}. Press a channel to see all of it.`}>
      <ul className="versus">
        {sorted.map(({ c, v }) => (
          <li key={c.key}><button type="button" onClick={() => open(c.key)}>
            <span className="who">{nameOf(c, channels)}<span className="muted"> {c.posts} {c.posts === 1 ? "post" : "posts"}</span></span><b>{v === null ? <Unknown /> : showNumber(v, unitOf(measure))}</b>
            <span className="track" aria-hidden><i style={{ width: `${top && v ? Math.max(1, (v / top) * 100) : 0}%`, background: colour(c.key) }} /></span>
          </button></li>
        ))}
      </ul>
      {sorted.some((s) => s.v === null) && <p className="muted small">– means: not told by the network, or not read yet.</p>}
    </ChartCard>
  );
}

function Works({ groups }: { groups: WorksGroup[] }) {
  const most = Math.max(0.2, ...groups.flatMap((g) => g.items.map((i) => Math.abs(i.change))));
  return (
    <div className="works">
      <p className="ends" aria-hidden><span>Weaker</span><span>Usual</span><span>Stronger</span></p>
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3>{g.title}</h3>
          <ul>{g.items.map((i) => <li key={i.label}><span>{i.label}<span className="muted"> {i.posts} {i.posts === 1 ? "post" : "posts"}</span></span><span className="both-ways" aria-hidden><i className={i.change < 0 ? "less" : ""} style={{ width: `${(Math.abs(i.change) / most) * 50}%` }} /></span><b>{nextToUsual(i.change)}</b></li>)}</ul>
        </section>
      ))}
    </div>
  );
}

function TooEarly({ works }: { works: MetricsView["works"] }) {
  const have = Math.min(works.most, ENOUGH_POSTS);
  return have < ENOUGH_POSTS ? (
    <div className="early">
      <p>It is too early to say. This needs {ENOUGH_POSTS} posts in one channel that have been online for two days.</p>
      <span className="boxes" role="img" aria-label={`${have} of ${ENOUGH_POSTS} posts`}>{Array.from({ length: ENOUGH_POSTS }, (_, i) => <i key={i} className={i < have ? "have" : ""} />)}</span>
      <p className="muted">{have} of {ENOUGH_POSTS} so far</p>
    </div>
  ) : <p className="muted">There are enough posts, but they are too alike to compare. Try other times, or add pictures.</p>;
}

function Best({ row: r, colour }: { row: ResultRow; colour?: string }) {
  const n = r.result!.numbers, rate = responseRate(n), file = r.thumb && apiAddress(`/media/${r.thumb.id}`);
  const facts = [...(n.views !== undefined ? [["Views", showNumber(n.views)]] : []), ...(hasResponses(n) ? [["Responses", showNumber(responses(n))]] : []), ...(rate !== null ? [["Rate", showNumber(rate, "percent")]] : [])];
  return (
    <Link to={`/posts/${r.postId}`} className="best-post">
      <span className="cover">{file ? (r.thumb!.video ? <video src={`${file}#t=0.5`} muted preload="metadata" aria-hidden /> : <img src={file} alt="" loading="lazy" />) : <span className="words" aria-hidden>{r.name}</span>}</span>
      <span className="about">
        <span className="where">{colour && <i className="key" style={{ background: colour }} />}{r.networkName}, {showLocal(r.sentLocal, { day: "numeric", month: "short" })}</span>
        <span className="clamp two">{r.name}</span>
        <span className="facts">{facts.map(([name, value]) => <span key={name}><b>{value}</b> {name}</span>)}</span>
        {r.compared !== null && Math.abs(r.compared) >= 0.05 && <span className={r.compared > 0 ? "good-text" : "muted"}>{nextToUsual(r.compared)} next to usual</span>}
      </span>
    </Link>
  );
}

function ChannelTable({ channels, open }: { channels: ChannelResult[]; open: (key: string) => void }) {
  return (
    <section aria-labelledby="channels">
      <h2 id="channels">Every channel</h2>
      <p className="help">Responses are likes, comments, shares and saves together. The response rate says how many of them came for every 100 views, so a small channel can win against a large one.</p>
      <Ranking label="Channels" first="Channel" start="average" rows={channels.map((c) => ({ id: c.key, head: <><button type="button" className="link" onClick={() => open(c.key)}>{c.name}</button>{c.label && <span className="muted of">{c.label}</span>}</>, item: c }))}
        columns={[
          { key: "average", name: "Responses for each post", value: (c) => (c.counted ? c.responses / c.counted : null) },
          { key: "rate", name: "Response rate", unit: "percent", value: (c) => c.rate },
          { key: "views", name: "Views for each post", value: (c) => c.metrics.find((m) => m.key === "views")?.average ?? null },
          { key: "followers", name: "Followers", value: followersOf },
          { key: "posts", name: "Published", value: (c) => c.posts },
        ]} />
    </section>
  );
}

function OneChannel({ channel: c, days }: { channel: ChannelResult; days: number }) {
  const { account } = c;
  const stats = (list: { key: string; name: string; help: string; unit?: "seconds" | "percent"; value: number }[], extra?: (key: string) => ReactNode) => <dl className="stats small">{list.map((n) => <div key={n.key} title={n.help}><dt>{n.name}{extra?.(n.key)}</dt><dd>{showNumber(n.value, n.unit)}</dd></div>)}</dl>;
  return (
    <>
      {account && account.recent.length > 0 && (
        <section aria-labelledby="recent">
          <h2 id="recent">The whole channel in the last 28 days</h2>
          <p className="help">Counted by {c.name} itself, also for what was not posted with this app.</p>
          {stats(account.recent)}
        </section>
      )}
      {account && account.now.some((n) => n.key !== "followers") && (
        <section aria-labelledby="today"><h2 id="today">The channel today</h2>{stats(account.now, (key) => { const n = account.now.find((x) => x.key === key)!; return n.change ? <span className="of">{n.change > 0 ? "+" : "−"}{showNumber(Math.abs(n.change))} since {shortDay(n.since!)}</span> : null; })}</section>
      )}
      <section aria-labelledby="numbers">
        <div className="page-head"><h2 id="numbers">All numbers of its posts</h2>{c.posts > 0 && <Link to={`/posts?channel=${encodeURIComponent(c.key)}`} className="button quiet no-print">See these posts</Link>}</div>
        {c.silent && <p className="help">{c.silent}</p>}
        {!c.posts ? <p className="muted">Nothing was published here in the last {days} days.</p> : c.metrics.length > 0 && (
          <div className="table-scroll boxed ranking">
            <table>
              <thead><tr><th scope="col">Number</th><th scope="col">For each post</th><th scope="col">All together</th><th scope="col">Best post</th></tr></thead>
              <tbody>
                {c.metrics.map((m) => (
                  <tr key={m.key} className={isPart(m.key) ? "part" : ""}>
                    <th scope="row">{m.name}{m.help && <span className="muted of">{m.help}</span>}</th>
                    <td className="number">{m.average === null ? <Unknown /> : showNumber(m.average, m.unit)}{m.posts > 0 && m.posts < c.posts && !isPart(m.key) && <span className="muted of">known for {m.posts} of {c.posts}</span>}</td>
                    <td className="number">{m.sum === null ? (m.average === null ? <Unknown /> : <span className="muted" title="The same people may have seen several posts, so a sum would be wrong.">no sum</span>) : showNumber(m.sum, m.unit)}</td>
                    <td className="best">{m.best ? <><span className="number">{showNumber(m.best.value, m.unit)}</span> <Link to={`/posts/${m.best.postId}`}>{m.best.name}</Link></> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function PostRanking({ rows, metrics, channels = false }: { rows: ResultRow[]; metrics: { key: string; name: string; help: string; unit?: "seconds" | "percent" }[]; channels?: boolean }) {
  const n = (r: ResultRow) => r.result?.numbers ?? {};
  return (
    <Ranking label="Posts" first="Post" start="responses" rows={rows.map((r) => ({
      id: r.targetId, item: r,
      head: <><Link to={`/posts/${r.postId}`} className="clamp two">{r.name}</Link><span className="muted of">{channels && `${r.networkName}, `}{showLocal(r.sentLocal, { day: "numeric", month: "short" })}{r.result?.gone && ", deleted"}</span></>,
    }))}
      columns={[
        { key: "responses", name: "Responses", help: "Likes, comments, shares and saves together.", value: (r) => (hasResponses(n(r)) ? responses(n(r)) : null) },
        ...(rows.some((r) => r.compared !== null) ? [{ key: "compared", name: "Next to usual", help: "Compared with the other posts of the same channel.", value: (r: ResultRow) => r.compared, show: nextToUsual }] : []),
        ...(rows.some((r) => responseRate(n(r)) !== null) ? [{ key: "rate", name: "Response rate", help: "Responses for every 100 views.", unit: "percent" as const, value: (r: ResultRow) => responseRate(n(r)) }] : []),
        ...metrics.map((m) => ({ key: m.key, name: m.name, help: m.help, unit: m.unit, value: (r: ResultRow) => n(r)[m.key as Metric] ?? null })),
      ]} />
  );
}

import { useState } from "react";
import type { MonthSide, MonthView } from "../shared/month.ts";
import { api } from "./api.ts";
import { printSoon } from "./cards.tsx";
import { Chart, ChartCard, Legend, type Series, type TableOf } from "./charts.tsx";
import { showLocal, showNumber } from "./format.ts";
import { Icon } from "./icons.tsx";
import { type Column, Ranking } from "./ranking.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, Loading, Menu, useLoad } from "./ui.tsx";
import { count, Out, showDay } from "./watching.tsx";

/** One month on one page, to look back, to print, or to save as a PDF for somebody else. */

const nameOf = (month: string) => showLocal(`${month}-15T12:00`, { month: "long", year: "numeric" });
const shortDay = (day: string) => showLocal(`${day}T12:00`, { day: "numeric", month: "short" });
const times = (n: number) => `${n.toLocaleString(navigator.language, { maximumFractionDigits: 1 })} times`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${showNumber(Math.abs(n))}`;

export function Report() {
  const [month, setMonth] = useState<string | null>(null);
  const { data: v, error } = useLoad(() => api.get<MonthView>(`/competitors/month${month ? `?month=${month}` : ""}`), [month]);
  if (!v) return <Loading error={error} />;
  const [own, ...them] = v.sides as [MonthSide, ...MonthSide[]];
  const news = them.reduce((n, s) => n + s.news.length, 0), offers = them.reduce((n, s) => n + s.offers.length, 0);
  const active = them.filter((s) => s.posts > 0).toSorted((a, b) => b.posts - a.posts)[0];
  const columns: Column<MonthSide>[] = [
    { key: "posts", name: "Posts", value: (s) => s.posts },
    { key: "before", name: "The time before", help: "Posts in the same number of days before", value: (s) => s.before },
    { key: "responses", name: "Responses a post", help: "Likes, comments and shares, on average", value: (s) => s.responses },
    { key: "gained", name: "New followers", value: (s) => s.gained, show: signed },
    { key: "followers", name: "Followers", value: (s) => s.followers },
  ];
  return (
    <section className="looked-back" aria-labelledby="report">
      <div className="row between">
        <div><h2 id="report">{nameOf(v.month)}<span className="print-only">, report for {own.name}</span></h2><p className="muted">{shortDay(v.from)} to {shortDay(v.to)}{!v.over && ", the month is not over yet"}</p></div>
        <div className="toolbar no-print">
          {v.months.length > 1 && <Menu label={`Month: ${nameOf(v.month)}. Change`} className="button normal choose" button={<><span className="grow">{nameOf(v.month)}</span><Icon name="down" /></>} groups={[{ items: v.months.map((m) => ({ key: m, label: nameOf(m), on: m === v.month, pick: () => setMonth(m) })) }]} />}
          <Button kind="primary" onClick={printSoon}><Icon name="print" />Save as PDF</Button>
        </div>
      </div>
      <p className="lead">{inWords(own, them, active, news, offers)}</p>
      <Weeks v={v} own={own} them={them} />
      <section aria-labelledby="side-by-side">
        <h3 id="side-by-side">Side by side</h3>
        <Ranking label="You and your competitors in this month" first="Business" start="posts" columns={columns} unknown="The app did not look yet, or the network does not tell" rows={v.sides.map((s) => ({ id: s.id ?? "own", item: s, head: <>{s.id === null ? s.name || "Your business" : <Link to={`/competitors/${s.id}`}>{s.name}</Link>}{s.id === null && <> <Badge tone="info">You</Badge></>}{s.since !== null && s.since > Date.parse(`${v.from}T12:00:00Z`) && <span className="of muted">since {showDay(s.since)}</span>}</> }))} />
      </section>
      {v.next.length > 0 && <section aria-labelledby="try-next"><h3 id="try-next">Worth trying next</h3><div className="card"><ul className="plain-list">{v.next.map((n) => <li key={n}>{n}</li>)}</ul></div><p className="help">From the last three months, not only from this one.</p></section>}
      {v.topics.length > 0 && (
        <section aria-labelledby="month-topics">
          <h3 id="month-topics">What the posts were about</h3>
          <Ranking label="Topics of this month" first="Topic" start="theirs" rows={v.topics.map((t) => ({ id: t.name, item: t, head: t.name }))} columns={[{ key: "theirs", name: "Their posts", value: (t) => t.theirs }, { key: "mine", name: "Your posts", value: (t) => t.mine }, { key: "times", name: "Next to usual", help: "2 means: twice the responses that the channel usually gets", value: (t) => t.times, show: times }]} />
        </section>
      )}
      {v.asked && (
        <section aria-labelledby="month-asked">
          <h3 id="month-asked">Whom AI assistants named</h3>
          <div className="card"><ul className="plain-list">{v.asked.named.map((n) => <li key={n.name} className="row between"><span>{n.name}{n.own && <> <Badge tone="info">You</Badge></>}</span><span className="muted">{n.times} of {v.asked!.of} answers</span></li>)}</ul></div>
          <p className="help">Asked on {showDay(v.asked.at)}. AI assistants answer differently each time.</p>
        </section>
      )}
      <section aria-labelledby="each-one">
        <h3 id="each-one">Each of them</h3>
        <div className="told-each">{them.map((s) => <Each key={s.id} s={s} />)}</div>
      </section>
      <p className="help">Counted by the app from what everybody can see. Networks that do not allow a calculation, such as YouTube, are not in the numbers.</p>
    </section>
  );
}

function inWords(own: MonthSide, them: MonthSide[], active: MonthSide | undefined, news: number, offers: number): string {
  const who = them.length === 1 ? them[0]!.name : `your ${them.length} competitors`;
  const posts = them.reduce((n, s) => n + s.posts, 0);
  const said = [`You published ${count(own.posts, "post")}, ${who} ${posts ? count(posts, "post") : "none that the app could read"}.`];
  if (active && them.length > 1) said.push(`The most came from ${active.name}, with ${active.posts}.`);
  said.push(news || offers ? `The app saw ${[news && count(news, "change"), offers && count(offers, "offer")].filter(Boolean).join(" and ")}.` : "The app saw no changes and no offers.");
  return said.join(" ");
}

const daysOf = (w: { from: string; to: string }) => Math.round((Date.parse(w.to) - Date.parse(w.from)) / 86_400_000) + 1;
/** With many competitors, single lines cannot be told apart. So they are one series: the average. */
function Weeks({ v, own, them }: { v: MonthView; own: MonthSide; them: MonthSide[] }) {
  const series: Series[] = [{ key: "own", name: own.name || "You", color: "var(--c2)" }, { key: "them", name: them.length === 1 ? them[0]!.name : "Your competitors, on average", color: "var(--chart)" }];
  const average = (posts: number[]) => Math.round((posts.slice(1).reduce((a, n) => a + n, 0) / Math.max(1, them.length)) * 10) / 10;
  // The last days of a month are no whole week, and would look like a sudden silence.
  const whole = v.weeks.filter((w) => daysOf(w) === 7), shown = whole.length ? whole : v.weeks, rest = v.weeks.length - shown.length;
  const table: TableOf = { head: ["Week", ...v.sides.map((s) => s.name || "You")], rows: v.weeks.map((w) => [`${shortDay(w.from)} to ${shortDay(w.to)}`, ...w.posts]) };
  return (
    <ChartCard title="Posts, week by week" help={rest ? `The ${v.over ? "last" : "newest"} ${count(daysOf(v.weeks.at(-1)!), "day")} ${daysOf(v.weeks.at(-1)!) === 1 ? "is" : "are"} only in the table.` : undefined} legend={<Legend series={series} stroke />} table={table}>
      <Chart kind="lines" label="Posts in each week, yours and theirs" series={series} height={210} points={shown.map((w) => ({ short: shortDay(w.from), title: `${shortDay(w.from)} to ${shortDay(w.to)}`, values: [w.posts[0]!, average(w.posts)] }))} />
    </ChartCard>
  );
}

function Each({ s }: { s: MonthSide }) {
  const quiet = !s.news.length && !s.offers.length && !s.best.length;
  return (
    <article className="card">
      <h4><Link to={`/competitors/${s.id}`}>{s.name}</Link></h4>
      {quiet && <p className="muted">Nothing new that the app could see{s.posts ? `, only ${count(s.posts, "post")} as usual` : ""}.</p>}
      {s.news.length > 0 && <><h5>What changed</h5><ul>{s.news.map((n) => <li key={n.id}>{n.title} <span className="muted">{showDay(n.at)}{n.url && <> · <Out to={n.url} label={`Look at it: ${n.title}`}>Look</Out></>}</span></li>)}</ul></>}
      {s.offers.length > 0 && <><h5>Offers</h5><ul>{s.offers.map((o) => <li key={`${o.text} ${o.since}`}>{o.text} <span className="muted">{showDay(o.since)}{o.until ? ` to ${showDay(o.until)}` : o.ends ? `, until ${shortDay(o.ends.slice(0, 10))}` : ""}</span></li>)}</ul></>}
      {s.best.length > 0 && <><h5>Posts that did better than usual</h5><ul>{s.best.map((p) => <li key={p.id}><span className="first-words">{p.text || "A post without text"}</span> <span className="muted">{p.channel}, {showDay(p.at)}, {times(p.times)} the usual responses{p.url && <> · <Out to={p.url} label="Open the post">Open</Out></>}</span></li>)}</ul></>}
    </article>
  );
}

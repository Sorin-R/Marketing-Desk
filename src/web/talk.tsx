import { type FormEvent, useState } from "react";
import { MOST_TALK_FEEDS, MOST_TALK_WORDS, TALK_WEEKS, TALK_WORDS_STAY, type TalkMention, type TalkRow, type TalkView, usually } from "../shared/talk.ts";
import { api } from "./api.ts";
import { useWaiting } from "./cards.tsx";
import { Chart, ChartCard, Legend, type Series, type TableOf } from "./charts.tsx";
import { showMoment } from "./format.ts";
import { Icon } from "./icons.tsx";
import { type Column, Ranking } from "./ranking.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Menu, Notice, Segments, useAction, useLoad } from "./ui.tsx";
import { count, Out, showDay } from "./watching.tsx";

/** How often people speak of the own business and of the competitors. */

const SPANS = { 5: "5 weeks", 13: "3 months", 52: "A year" } as const;
type Span = (typeof TALK_WEEKS)[number];
type Act = (work: () => Promise<TalkView>) => void;

/** looking: the app looks at everything, because somebody pressed the button at the top. */
export function Mentions({ looking }: { looking: boolean }) {
  const [span, setSpan] = useState<Span>(13);
  const { data: v, error, set, reload } = useLoad(() => api.get<TalkView>(`/competitors/talk?weeks=${span}`), [span, looking]);
  const [busy, run] = useAction();
  useWaiting(!!v?.working, reload);
  if (!v) return <Loading error={error} />;
  const at = (path = "") => `/competitors/talk${path}?weeks=${span}`;
  const act: Act = (work) => void run(async () => set(await work()));
  if (!v.on) return (
    <div className="talk">
      <div className="card stack">
        <h2>Who is talked about?</h2>
        <p>The app counts how often people mention you and your competitors on Bluesky, on Mastodon and in news lists that you choose. When people suddenly speak much more about one of you, it tells you.</p>
        <p className="muted">It is free and uses no AI. For a small local business, it may find little: Google reviews, Facebook groups and Instagram do not let apps look.</p>
        <div className="actions start"><Button kind="primary" busy={busy} onClick={() => act(() => api.put<TalkView>(at(), { on: true }))}>Start counting</Button></div>
      </div>
    </div>
  );
  const own = v.rows.find((r) => r.who === 0), some = v.rows.some((r) => r.weeks.some((n) => n));
  return (
    <div className="talk">
      <div className="row between">
        <p className="muted">{v.working ? <span role="status"><span className="spinner" aria-hidden /> Looking now</span> : v.readAt ? `Last looked ${showMoment(v.readAt)}` : ""}</p>
        <Segments label="How far back" value={span} options={TALK_WEEKS.map((w) => [w, SPANS[w]] as const)} onChange={setSpan} />
      </div>
      {v.notes.length > 0 && <Notice>{v.notes.map((n) => <p key={n.source}>{n.text}</p>)}{v.notes.some((n) => n.connect) && <Link to="/channels">To the channels</Link>}</Notice>}
      {!own && <Notice>The app does not know the name of your business yet. <Link to="/business">Enter it in your business profile</Link>, and it counts you too.</Notice>}
      {v.rows.filter((r) => r.jump).map((r) => <Notice key={r.who} title={r.who ? `People talk about ${r.name}` : "People talk about you"}>{count(r.week, "time")} in seven days, in a usual week {usually(r.usual ?? 0)}. Read below what they say.</Notice>)}
      {some ? (
        <>
          <Numbers rows={v.rows} />
          <Weeks v={v} />
        </>
      ) : !v.working && (
        <div className="card">
          <p><strong>Nobody was mentioned so far.</strong></p>
          <p className="muted">That is normal for small local businesses. Check the names below, and add the news list of your local paper.</p>
        </div>
      )}
      {v.mentions.length > 0 && <Said key={v.rows.length} v={v} busy={busy} hide={(m) => act(() => api.delete<TalkView>(at(`/mentions/${m.id}`)))} />}
      <Names rows={v.rows} busy={busy} save={(who, words) => api.put<TalkView>(at(`/names/${who}`), { words }).then(set)} />
      <Papers v={v} set={set} at={at} />
      <div className="row between">
        <p className="help">The app keeps what people wrote for {TALK_WORDS_STAY} days, and after that only the number. No AI gets to read it.</p>
        <ConfirmButton busy={busy} confirm="Stop" question="Stop counting? The numbers so far stay." onConfirm={() => act(() => api.put<TalkView>(at(), { on: false }))}>Stop counting</ConfirmButton>
      </div>
    </div>
  );
}

const Name = ({ r }: { r: Pick<TalkRow, "who" | "name"> }) => (r.who ? <Link to={`/competitors/${r.who}`}>{r.name}</Link> : <>{r.name} <Badge tone="info">You</Badge></>);

function Numbers({ rows }: { rows: TalkRow[] }) {
  const columns: Column<TalkRow>[] = [
    { key: "month", name: "28 days", help: "Mentions in the last 28 days", value: (r) => r.month },
    { key: "week", name: "This week", help: "Mentions in the last seven days", value: (r) => r.week },
    { key: "usual", name: "Usual week", help: "The average of up to four weeks before", value: (r) => (r.usual === null ? null : Math.round(r.usual * 10) / 10) },
    { key: "share", name: "Share", unit: "percent", help: "Of all mentions here in the last 28 days", value: (r) => (r.share === null ? null : Math.round(r.share)) },
  ];
  return (
    <section aria-labelledby="mentioned">
      <h2 id="mentioned">Who is mentioned</h2>
      <Ranking label="Mentions of you and your competitors" first="Business" start="month" unknown="Not known yet" columns={columns} rows={rows.map((r) => ({ id: String(r.who), head: <Name r={r} />, item: r }))} />
    </section>
  );
}

const COLOURS = ["var(--c2)", "var(--c1)", "var(--c3)", "var(--c4)"];
/** The own business and the three that are mentioned most. All of them stand in the table. */
function Weeks({ v }: { v: TalkView }) {
  const own = v.rows.filter((r) => r.who === 0), others = v.rows.filter((r) => r.who).toSorted((a, b) => sum(b) - sum(a));
  const shown = [...own, ...others.slice(0, 3)];
  const first = v.weeks.findIndex((_, i) => v.rows.some((r) => r.weeks[i] !== null)), from = Math.max(0, first);
  const weeks = v.weeks.slice(from).map((start, i) => ({ start, end: v.weeks[from + i + 1] ?? null, i: from + i }));
  if (weeks.length < 2) return null;
  const name = (w: (typeof weeks)[number]) => `${showDay(w.start)} to ${w.end === null ? "today" : showDay(w.end)}`;
  const series: Series[] = shown.map((r, i) => ({ key: String(r.who), name: r.name, color: COLOURS[i + (own.length ? 0 : 1)]! }));
  const table: TableOf = { head: ["Week", ...[...own, ...others].map((r) => r.name)], rows: weeks.map((w): TableOf["rows"][number] => [name(w), ...[...own, ...others].map((r) => r.weeks[w.i]!)]).toReversed() };
  return (
    <ChartCard title="Mentions, week by week" help={others.length > 3 ? "You and the three that are mentioned most. The table has all of them." : undefined} table={table} legend={<Legend series={series} stroke />}>
      <Chart kind="lines" whole height={210} label="Mentions in each week" series={series} points={weeks.map((w) => ({ short: showDay(w.start), title: name(w), values: shown.map((r) => r.weeks[w.i]!) }))} />
    </ChartCard>
  );
}
const sum = (r: TalkRow): number => r.weeks.reduce<number>((a, n) => a + (n ?? 0), 0);

const FEW = 8;
function Said({ v, hide, busy }: { v: TalkView; hide: (m: TalkMention) => void; busy: boolean }) {
  const [who, setWho] = useState<number | null>(null);
  const [most, setMost] = useState(FEW);
  const list = v.mentions.filter((m) => who === null || m.who === who);
  const pick = (to: number | null) => { setWho(to); setMost(FEW); };
  const named = v.rows.filter((r) => v.mentions.some((m) => m.who === r.who)), shown = named.find((r) => r.who === who)?.name ?? "Everybody";
  return (
    <section aria-labelledby="said">
      <div className="row between">
        <h2 id="said">What people say</h2>
        {named.length > 1 && <Menu label={`About: ${shown}. Change`} className="button normal choose" button={<><span className="grow">{shown}</span><Icon name="down" /></>} groups={[{ items: [{ key: "all", label: "Everybody", on: who === null, pick: () => pick(null) }, ...named.map((r) => ({ key: String(r.who), label: r.name, on: r.who === who, pick: () => pick(r.who) }))] }]} />}
      </div>
      <ul className="list mentions">{list.slice(0, most).map((m) => (
        <li key={m.id}>
          <p className="muted"><strong>{m.name}</strong> · {[m.where, m.author && `@${m.author.replace(/^@/, "")}`, showDay(m.at)].filter(Boolean).join(" · ")}</p>
          <p className="post-text">{m.text}</p>
          <div className="actions start">
            {m.url && <Out to={m.url} label={`Open what ${m.author || m.where} wrote about ${m.name}`}>Open it</Out>}
            <button type="button" className="link" disabled={busy} aria-label={`Not about ${m.name}: remove this from ${m.where}, ${showDay(m.at)}`} onClick={() => hide(m)}>Not about {m.who ? "them" : "you"}</button>
          </div>
        </li>
      ))}</ul>
      {list.length > most && <div className="actions start"><Button onClick={() => setMost(most + 24)}>Show more</Button></div>}
    </section>
  );
}

function Names({ rows, save, busy }: { rows: TalkRow[]; save: (who: number, words: string) => Promise<unknown>; busy: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const [words, setWords] = useState("");
  const [saving, run] = useAction();
  const send = (e: FormEvent) => { e.preventDefault(); void run(async () => { await save(open!, words); setOpen(null); }); };
  return (
    <section className="card" aria-labelledby="talk-names">
      <h2 id="talk-names">Names that count</h2>
      <p className="help">The app counts a text only when the whole name stands in it, also as a hashtag. If a name is an everyday word, use a longer one, for example with the town.</p>
      <ul className="plain-list">{rows.map((r) => (
        <li key={r.who}>
          {open === r.who ? (
            <form className="row bottom add-place" onSubmit={send}>
              <Field label={`Names of ${r.name}`} help={`Up to ${MOST_TALK_WORDS}, with a comma between them.`}>{(p) => <input {...p} autoFocus value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} />}</Field>
              <Button type="submit" kind="primary" busy={saving} disabled={!words.trim()}>Save</Button><Button onClick={() => setOpen(null)}>Cancel</Button>
            </form>
          ) : (
            <div className="row between"><span className="grow">{r.words.join(", ")}{r.words.join() !== r.name && <span className="muted"> · {r.name}</span>} {r.common && <Badge tone="warn">May find others too</Badge>}</span>
              <Button disabled={busy} aria-label={`Change the names of ${r.name}`} onClick={() => { setOpen(r.who); setWords(r.words.join(", ")); }}>Change</Button></div>
          )}
        </li>
      ))}</ul>
    </section>
  );
}

function Papers({ v, set, at }: { v: TalkView; set: (v: TalkView) => void; at: (path: string) => string }) {
  const [address, setAddress] = useState("");
  const [busy, run] = useAction();
  const add = (e: FormEvent) => { e.preventDefault(); void run(async () => { set(await api.post<TalkView>(at("/feeds"), { address })); setAddress(""); }); };
  return (
    <section className="card" aria-labelledby="talk-papers">
      <h2 id="talk-papers">News lists</h2>
      <p className="help">Local papers, town blogs and trade magazines often have a list of their newest articles for programs. It is called RSS or feed. Look for the word at the end of their page.</p>
      {v.feeds.length > 0 && <ul className="plain-list">{v.feeds.map((f) => (
        <li key={f.id} className="row between"><span className="grow"><Out to={f.url}>{f.name}</Out> <span className="muted">{f.note ?? (f.readAt ? `last read ${showMoment(f.readAt)}` : "not read yet")}</span></span>
          <Button busy={busy} aria-label={`Remove ${f.name}`} onClick={() => void run(async () => set(await api.delete<TalkView>(at(`/feeds/${f.id}`))))}>Remove</Button></li>
      ))}</ul>}
      {v.feeds.length < MOST_TALK_FEEDS && (
        <form className="row bottom add-place" onSubmit={add}>
          <Field label="Address of a news list">{(p) => <input {...p} value={address} maxLength={500} inputMode="url" placeholder="their-paper.com/feed" onChange={(e) => setAddress(e.target.value)} />}</Field>
          <Button type="submit" busy={busy} disabled={!address.trim()}>Add</Button>
        </form>
      )}
    </section>
  );
}

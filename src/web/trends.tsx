/** News that fits what works for the business. On the page Ideas. */
import { useEffect, useState } from "react";
import { ENOUGH_NEWS, LOOK_EVERY, MOST_PAPERS, NEWS_DAYS, type Trend, type TrendsView, type TrendSource } from "../shared/trends.ts";
import { api } from "./api.ts";
import { showLocal, showMoney } from "./format.ts";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Notice, useAction, useLoad } from "./ui.tsx";
import { useIdea } from "./watching.tsx";

const DAY = { day: "numeric", month: "long" } as const;
const MOMENT = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } as const;
type Part = { view: TrendsView; set: (v: TrendsView) => void };
const headlines = (n: number) => (n === 1 ? "one headline" : `${n.toLocaleString()} headlines`);

export function InTheNews() {
  const { data, error, reload, set } = useLoad(() => api.get<TrendsView>("/trends"), []);
  const [busy, run] = useAction();
  const moving = !!data?.busy;
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void reload(), 2000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  return (
    <section aria-labelledby="news">
      <h2 id="news">In the news</h2>
      <p className="muted">Choose websites that write about your trade or your town. Your AI picks the news that fits the topics that work for you.</p>
      {!data ? <Loading error={error} /> : <>
        {data.problem && <Notice kind="bad" title="Your AI could not read the news">{data.problem}</Notice>}
        {data.list.length > 0 && <ol className="ideas-rows">{data.list.map((t) => <One key={t.id} t={t} set={set} />)}</ol>}
        {data.local && !data.list.length && !data.busy && data.sources.length > 0 && <p className="muted">Your AI found no news that really fits.</p>}
        {data.busy ? <p className="muted" role="status"><span className="spinner" aria-hidden /> Reading the headlines. You can leave this page.</p> : data.sources.length > 0 && <Look view={data} set={set} />}
        <Papers view={data} set={set} />
        {data.sources.length > 0 && data.hasAi && (
          <label className="choice"><input type="checkbox" checked={data.auto} disabled={busy} onChange={(e) => { const on = e.target.checked; void run(async () => set(await api.put<TrendsView>("/trends/auto", { on }))); }} /> <span>Look by itself every {LOOK_EVERY} days<span className="help">It costs a little at your AI provider, but only when there are new headlines.</span></span></label>
        )}
      </>}
    </section>
  );
}

function Look({ view: v, set }: Part) {
  const [busy, run] = useAction();
  if (v.news < ENOUGH_NEWS) return <p className="muted">{v.news ? `There ${v.news === 1 ? "is one headline" : `are ${v.news} headlines`}` : "There is no news"} from the last {NEWS_DAYS} days. The app needs at least {ENOUGH_NEWS}.</p>;
  if (!v.hasAi) return <p className="muted">There are {headlines(v.news)} from the last {NEWS_DAYS} days. To pick what fits, the app needs an AI model. <Link to="/settings">Add one in Settings</Link></p>;
  return (
    <>
      <div className="actions start"><Button kind={v.list.length ? "normal" : "primary"} busy={busy} onClick={() => void run(async () => set(await api.post<TrendsView>("/trends/look")))}>{v.local ? "Look again" : "Find what fits"}</Button></div>
      <p className="help">{v.local ? `Looked on ${showLocal(v.local, MOMENT)}. ${v.fresh ? `${v.fresh === 1 ? "One headline is" : `${v.fresh.toLocaleString()} headlines are`} new since then. ` : "Nothing new since then. "}` : `There are ${headlines(v.news)} from the last ${NEWS_DAYS} days. `}Your AI sees only the headlines and the first words. It costs a little{v.cost ? `, about ${showMoney(v.cost)} the last time` : ""}.</p>
    </>
  );
}

function One({ t, set }: { t: Trend; set: Part["set"] }) {
  const [busy, run] = useAction();
  const start = useIdea();
  return (
    <li className="card">
      <div className="stack">
        <h3>{t.topic}</h3>
        <p className="row">{t.papers > 1 && <Badge tone="info">On {t.papers} of your websites</Badge>}{t.fits ? <Badge tone="good">Close to what works</Badge> : <Badge tone="plain">New for you</Badge>}</p>
        {t.why && <p>{t.why}</p>}
        {t.fits && <p className="muted">{t.fits}</p>}
        <ul className="quotes">{t.news.map((n) => <li key={n.url}><a href={n.url} target="_blank" rel="noreferrer">{n.title}</a> <span className="muted">{n.source}, {showLocal(n.local, DAY)}</span></li>)}</ul>
        <p className="help">Open the news before you post about it. Your AI knows only the headline.</p>
        <div className="actions start">
          <Button onClick={() => start(t.brief)}>Write a post</Button>
          {t.planned ? <span className="muted">In the next <Link to="/plan">weekly plan</Link></span> : <Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<TrendsView>(`/trends/${t.id}/plan`)))}>Put into the weekly plan</Button>}
          <Button kind="quiet" busy={busy} aria-label={`Not useful: ${t.topic}`} onClick={() => void run(async () => set(await api.delete<TrendsView>(`/trends/${t.id}`)))}>Not useful</Button>
        </div>
      </div>
    </li>
  );
}

function Papers({ view: v, set }: Part) {
  const [busy, run] = useAction();
  const [address, setAddress] = useState("");
  const add = (address: string) => void run(async () => { set(await api.post<TrendsView>("/trends/sources", { address })); setAddress(""); });
  const body = (
    <div className="stack">
      {v.sources.length > 0 && <ul className="news-items">{v.sources.map((s) => <Paper key={s.id} s={s} set={set} />)}</ul>}
      {v.sources.length < MOST_PAPERS && <>
        <form className="row note-form" onSubmit={(e) => { e.preventDefault(); if (address.trim()) add(address); }}>
          <Field label="A website with news" wide>{(p) => <input {...p} value={address} maxLength={500} inputMode="url" autoCapitalize="none" placeholder="trade-magazine.com" onChange={(e) => setAddress(e.target.value)} />}</Field>
          <Button type="submit" busy={busy} disabled={address.trim().length < 3}>Add</Button>
        </form>
        {v.known.length > 0 && <div className="actions start">{v.known.map((k) => <Button key={k.address} kind="quiet" busy={busy} onClick={() => add(k.address)}>Add {k.name}</Button>)}</div>}
      </>}
      {v.sources.length > 0 && <div className="actions start"><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<TrendsView>("/trends/read")))}>Read them now</Button></div>}
    </div>
  );
  return v.sources.length ? <details><summary>Websites it reads: {v.sources.length} of {MOST_PAPERS}{v.sources.some((s) => s.problem) ? ", with a problem" : ""}</summary>{body}</details> : body;
}

function Paper({ s, set }: { s: TrendSource; set: Part["set"] }) {
  const [busy, run] = useAction();
  return (
    <li>
      <div className="grow">
        <strong>{s.name}</strong>
        {s.problem ? <p className="warn-text">{s.problem} The app tries again later.</p> : <p className="help">{s.readLocal ? `Read on ${showLocal(s.readLocal, MOMENT)}` : "Not read yet"}</p>}
      </div>
      <ConfirmButton busy={busy} question={`Remove ${s.name}?`} confirm="Remove it" onConfirm={() => void run(async () => set(await api.delete<TrendsView>(`/trends/sources/${s.id}`)))}>Remove</ConfirmButton>
    </li>
  );
}

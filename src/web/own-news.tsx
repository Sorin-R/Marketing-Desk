/** New articles and videos of the business that become drafts. On the page Ideas. */
import { useEffect, useState } from "react";
import { MOST_A_DAY, MOST_SOURCES, type OwnItem, type OwnNewsView, type OwnSource } from "../shared/own-news.ts";
import { api } from "./api.ts";
import { showLocal, showMoney } from "./format.ts";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, useAction, useLoad } from "./ui.tsx";

const MOMENT = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } as const;
type Set = (v: OwnNewsView) => void;

export function OwnNews() {
  const { data, error, reload, set } = useLoad(() => api.get<OwnNewsView>("/own-news"), []);
  const moving = !!data && (data.reading || data.items.some((i) => i.state === "writing" || (i.state === "wait" && (data.hasAi || i.kind === "youtube"))));
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void reload(), 2000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  return (
    <section aria-labelledby="own-news">
      <h2 id="own-news">From your website and YouTube</h2>
      <p className="muted">When you publish a new article or video, the app prepares a post about it for your channels. The draft waits for your yes.</p>
      {!data ? <Loading error={error} /> : <>
        {data.sources.length > 0 && <ul className="ideas-rows">{data.sources.map((s) => <Source key={s.id} source={s} view={data} set={set} />)}</ul>}
        {data.sources.length < MOST_SOURCES && <Add view={data} set={set} />}
        {data.items.length > 0 && <>
          <h3>Newest</h3>
          <ul className="news-items">{data.items.map((i) => <Item key={i.id} item={i} hasAi={data.hasAi} set={set} />)}</ul>
        </>}
        {data.sources.length > 0 && <p className="help">The app looks about once an hour and writes at most {MOST_A_DAY} drafts from one look. Your AI writes the drafts about articles{data.cost ? `, about ${showMoney(data.cost)} the last time` : ", which costs a little"}. Drafts about videos cost nothing: the app takes the title, the first lines and the link, because YouTube's rules leave open whether an AI may read them.</p>}
      </>}
    </section>
  );
}

function Add({ view, set }: { view: OwnNewsView; set: Set }) {
  const [busy, run] = useAction();
  const [address, setAddress] = useState("");
  return (
    <div className="stack">
      <form className="row note-form" onSubmit={(e) => { e.preventDefault(); if (address.trim()) void run(async () => { set(await api.post<OwnNewsView>("/own-news", { address })); setAddress(""); }); }}>
        <Field label="Your website or blog" wide>{(p) => <input {...p} value={address} maxLength={500} inputMode="url" autoCapitalize="none" placeholder="your-shop.com/blog" onChange={(e) => setAddress(e.target.value)} />}</Field>
        <Button type="submit" busy={busy} disabled={address.trim().length < 3}>Add</Button>
      </form>
      {view.youtube.length > 0 && <div className="actions start">{view.youtube.map((y) => <Button key={y.id} busy={busy} onClick={() => void run(async () => set(await api.post<OwnNewsView>("/own-news", { youtube: y.id })))}>Add YouTube: {y.label}</Button>)}</div>}
    </div>
  );
}

function Source({ source: s, view, set }: { source: OwnSource; view: OwnNewsView; set: Set }) {
  const [busy, run] = useAction();
  const change = (next: { auto?: boolean; channels?: string[] }) => void run(async () => set(await api.put<OwnNewsView>(`/own-news/${s.id}`, { auto: s.auto, channels: s.channels, ...next })));
  const usual = view.channels.filter((c) => !c.seldom).map((c) => c.key), chosen = s.channels.length ? s.channels : usual;
  const names = view.channels.filter((c) => chosen.includes(c.key) && !c.needsPicture).map((c) => c.name);
  return (
    <li className="card">
      <div className="stack">
        <h3>{s.kind === "youtube" ? `YouTube: ${s.name}` : s.name}</h3>
        {s.kind === "feed" && <p className="help address">{s.address}</p>}
        {s.problem ? <p className="warn-text" role="status">{s.problem} The app tries again later.</p> : s.readLocal && <p className="muted">Looked at on {showLocal(s.readLocal, MOMENT)}</p>}
        <label className="choice"><input type="checkbox" checked={s.auto} disabled={busy} onChange={(e) => change({ auto: e.target.checked })} /> <span>Prepare a draft for everything new</span></label>
        {view.channels.length > 0 ? (
          <details>
            <summary>Channels: {names.length ? new Intl.ListFormat("en").format([...new Set(names)]) : "none that takes a post without a picture"}</summary>
            <div className="stack">{view.channels.map((c) => <label key={c.key} className="choice"><input type="checkbox" disabled={busy || c.needsPicture} checked={!c.needsPicture && chosen.includes(c.key)} onChange={(e) => change({ channels: e.target.checked ? [...chosen, c.key] : chosen.filter((k) => k !== c.key) })} /> <span>{c.name}{c.label && <span className="muted"> {c.label}</span>}{c.needsPicture && <span className="help">Needs a picture, so it is not part of these drafts.</span>}</span></label>)}</div>
          </details>
        ) : <p className="help">First <Link to="/channels">connect a channel</Link>. Then the drafts know where to go.</p>}
        <div className="actions start">
          <Button busy={busy || view.reading} onClick={() => void run(async () => set(await api.post<OwnNewsView>("/own-news/read")))}>Look now</Button>
          <ConfirmButton busy={busy} question="Remove it from the list? Drafts that are written already stay." confirm="Remove it" onConfirm={() => void run(async () => set(await api.delete<OwnNewsView>(`/own-news/${s.id}`)))}>Remove</ConfirmButton>
        </div>
      </div>
    </li>
  );
}

function Item({ item: i, hasAi, set }: { item: OwnItem; hasAi: boolean; set: Set }) {
  const [busy, run] = useAction();
  const can = hasAi || i.kind === "youtube", ask = () => void run(async () => set(await api.post<OwnNewsView>(`/own-news/items/${i.id}`)));
  return (
    <li>
      <div className="grow">
        <a href={i.url} target="_blank" rel="noreferrer">{i.title}</a>
        <p className="help">{i.kind === "youtube" ? "YouTube, " : ""}{i.source}, {showLocal(i.local, { day: "numeric", month: "long" })}{i.note && `. ${i.note}`}</p>
      </div>
      {i.state === "failed" && <Badge tone="bad">Not written</Badge>}
      {i.state === "writing" ? <span className="muted" role="status"><span className="spinner" aria-hidden /> Writing</span>
        : i.state === "wait" ? <span className="muted">{can ? "Next in line" : <>Waits for <Link to="/settings">an AI model</Link></>}</span>
        : i.state === "ready" && i.postId !== null ? <Link className="button normal" to={`/posts/${i.postId}`}>Open the draft</Link>
        : can && <Button busy={busy} aria-label={`Write a draft: ${i.title}`} onClick={ask}>{i.state === "failed" ? "Try again" : "Write a draft"}</Button>}
    </li>
  );
}

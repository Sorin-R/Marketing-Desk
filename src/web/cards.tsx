import { type ReactNode, useEffect, useState } from "react";
import { besideInWords, type CardChannel, type CardFact, type CardsView, type CardText, type CardView, MOST_CARD_NOTE } from "../shared/cards.ts";
import { percent } from "../shared/events.ts";
import { api } from "./api.ts";
import { showMoney, showNumber } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, copyText, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";
import { count, hostOf, Out, shortUrl, showDay } from "./watching.tsx";

/** A page about each competitor, and all of them beside the own business. */

/** The menu or the button must be closed before the page is printed. */
export const printSoon = () => setTimeout(() => window.print(), 80);
const guess = ([a, b]: [number, number]) => `${showMoney(a)} to ${showMoney(b)}`;
const short = (n: number) => n.toLocaleString(navigator.language, { maximumFractionDigits: 1 });

function Source({ fact }: { fact: CardFact }) {
  const { name, url, at } = fact.source;
  return <span className="from">{url ? <Out to={url} label={`${name}: ${shortUrl(url)}`}>{name}</Out> : name}, {showDay(at)}</span>;
}
const Facts = ({ title, list, none, tone }: { title: string; list: CardFact[]; none: string; tone?: string }) => (
  <div className={`facts ${tone ?? ""}`}>
    <h3>{title}</h3>
    {list.length ? <ul>{list.map((f) => <li key={f.text}>{f.text} <Source fact={f} /></li>)}</ul> : <p className="muted">{none}</p>}
  </div>
);

/** Reads again while a card is being written. */
export function useWaiting(on: boolean, reload: () => unknown) {
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => void reload(), 2_000);
    return () => clearInterval(timer);
  }, [on, reload]);
}

/** Everything about one competitor on one page, to read before talking with a customer. */
export function Card({ view, set, reload }: { view: CardsView; set: (v: CardsView) => void; reload: () => unknown }) {
  const c = view.cards[0]!;
  const [busy, run] = useAction();
  const mine = view.working?.id === c.competitorId;
  useWaiting(view.working !== null, reload);
  // The answers have all of them. Here, only this one counts.
  const only = (v: CardsView) => set({ ...v, cards: v.cards.filter((x) => x.competitorId === c.competitorId) });
  const write = () => void run(async () => only(await api.post<CardsView>("/competitors/cards", { ids: [c.competitorId] })));
  const cost = view.rough ? `Our rough guess is ${guess(view.rough)} at your AI provider.` : "Your AI provider may charge a little for it.";
  return (
    <section className="card rival-card" aria-labelledby="card">
      <div className="row between">
        <h2 id="card">Card<span className="print-only">: {c.name}</span></h2>
        {c.text && !mine && (
          <div className="actions no-print">
            <Button kind="quiet" onClick={printSoon}><Icon name="print" />Print or PDF</Button>
            {view.hasAi && <ConfirmButton kind="normal" tone="primary" busy={busy} disabled={view.working !== null} confirm="Write it again" onConfirm={write} question={`Your AI reads their website and everything that the app knows, and writes the card again. ${c.cost ? `The last time cost ${showMoney(c.cost)}.` : cost}`}>Write it again</ConfirmButton>}
          </div>
        )}
      </div>
      {mine && <div className="row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{view.working!.stage}</strong></span><Button kind="quiet" busy={busy} onClick={() => void run(async () => only(await api.post<CardsView>("/competitors/cards/stop")))}>Cancel</Button></div>}
      {!mine && c.problem && <Notice kind="bad" title="The card could not be written"><p>{c.problem}</p>{view.hasAi && <button type="button" className="link" disabled={busy || view.working !== null} onClick={write}>Try again</button>}</Notice>}
      {!c.text && !mine && (
        <>
          <p>Who they are, what they promise, where they are strong and weak, and <strong>what you can say when a customer tells you “they are cheaper”</strong>. Every fact names the place where it stands.</p>
          {view.hasAi ? <div className="actions start no-print"><Button kind="primary" busy={busy} disabled={view.working !== null} onClick={write}>Write this card</Button><span className="muted">{cost}</span></div> : <p><Link to="/settings">Add an AI model</Link> <span className="muted">It writes the card.</span></p>}
        </>
      )}
      {c.text && <Written c={c} text={c.text} auto={view.auto} />}
      <Counted c={c} />
      <Note key={c.noteAt ?? 0} c={c} set={only} />
    </section>
  );
}

function Written({ c, text: t, auto }: { c: CardView; text: CardText; auto: boolean }) {
  const toast = useToast();
  const [, run] = useAction();
  return (
    <>
      {c.since.length > 0 && (
        <Notice title={c.since.length === 1 ? "One thing is new since this was written" : `${c.since.length} things are new since this was written`}>
          <ul className="plain-list">{c.since.map((n) => <li key={`${n.at} ${n.title}`}>{n.url ? <Out to={n.url}>{n.title}</Out> : n.title} <span className="muted">{showDay(n.at)}</span></li>)}</ul>
          <p className="help">{auto ? "Your AI writes the card again by itself, at most once a week." : "Press “Write it again”, or let your AI do it by itself: Settings on the page Competitors, “Let my AI judge what is new”."}</p>
        </Notice>
      )}
      {t.who && <p className="lead">{t.who.text} <Source fact={t.who} /></p>}
      {t.promise && <div className="facts"><h3>Their promise</h3><p>{t.promise.text} <Source fact={t.promise} /></p></div>}
      <div className="facts-two">
        <Facts title="Where they are strong" list={t.strong} none="Nothing could be proven." tone="strong" />
        <Facts title="What a customer could miss" list={t.weak} none="No source shows any weak point." tone="weak" />
      </div>
      {t.sells.length > 0 && <Facts title="What they sell" list={t.sells} none="" />}
      {t.replies.length > 0 && (
        <div className="facts">
          <h3>When a customer compares</h3>
          <dl className="replies">{t.replies.map((r) => (
            <div key={r.says}><dt>“{r.says}”</dt><dd>{r.answer} <button type="button" className="link no-print" onClick={() => void run(async () => { await copyText(r.answer); toast("Copied."); })}>Copy</button></dd></div>
          ))}</dl>
        </div>
      )}
      <p className="help">Written by your AI on {showDay(c.at!)}{c.cost ? `, for ${showMoney(c.cost)}` : ""}. The app has found every fact word for word in its source, and left out the rest. The answers use only your own <Link to="/business">business profile</Link>.</p>
    </>
  );
}

/** What the app counts itself. It is always fresh. */
function Counted({ c }: { c: CardView }) {
  if (!c.beside.length && !c.offers.length && !c.channels.length) return null;
  return (
    <div className="facts-two counted">
      {c.beside.length > 0 && (
        <div className="facts">
          <h3>Their price and yours</h3>
          {besideInWords(c) && <p><strong>{besideInWords(c)}</strong></p>}
          <ul>{c.beside.slice(0, 6).map((b) => <li key={`${b.name} ${b.price}`}>{b.name} <strong className="number">{b.price}</strong>, yours <strong className="number">{b.ownPrice}</strong>{b.gap !== null && Math.abs(b.gap) >= 0.005 && <span className="muted"> ({percent(b.gap)} {b.gap < 0 ? "less" : "more"} there)</span>}{b.url && <> <span className="from"><Out to={b.url} label={`Their price of ${b.name}`}>Page</Out>, {showDay(b.at)}</span></>}</li>)}</ul>
        </div>
      )}
      {(c.offers.length > 0 || c.channels.length > 0) && (
        <div className="facts">
          <h3>Right now</h3>
          <ul>
            {c.offers.map((o) => <li key={o.text}>Offer: {o.text}{o.ends && ` (until ${showDay(Date.parse(o.ends))})`} <span className="from">{o.url ? <Out to={o.url}>Page</Out> : "You added it"}, {showDay(o.since)}</span></li>)}
            {c.channels.map((x) => <li key={x.url}>{channelFacts(x)} <span className="from"><Out to={x.url}>{x.name}</Out>, {showDay(x.at)}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
const channelFacts = (x: CardChannel) => [`${x.name}:`, [x.followers !== null && count(x.followers, "follower"), x.perWeek !== null && `${short(x.perWeek)} ${x.perWeek === 1 ? "post" : "posts"} a week`].filter(Boolean).join(", ") || "no numbers yet"].join(" ");

/** The owner knows things that stand on no page. */
function Note({ c, set }: { c: CardView; set: (v: CardsView) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [busy, run] = useAction();
  if (text === null) {
    return c.note ? (
      <div className="facts"><h3>What you know</h3><p className="own-note">{c.note}</p><p><span className="from">You wrote this, {showDay(c.noteAt!)}</span> <button type="button" className="link no-print" onClick={() => setText(c.note)}>Change</button></p></div>
    ) : <div className="actions start no-print"><Button kind="quiet" onClick={() => setText("")}><Icon name="pen" />Write down what you know about them</Button></div>;
  }
  return (
    <form className="stack no-print" onSubmit={(e) => { e.preventDefault(); void run(async () => { set(await api.put<CardsView>(`/competitors/${c.competitorId}/note`, { note: text })); setText(null); }); }}>
      <Field label="What you know about them" help="For example what customers told you. Your AI uses it for the card, and the chat can read it. Write nothing about private people.">{(p) => <textarea {...p} rows={4} maxLength={MOST_CARD_NOTE} value={text} autoFocus onChange={(e) => setText(e.target.value)} />}</Field>
      <div className="actions start"><Button type="submit" kind="primary" busy={busy}>Save</Button><Button onClick={() => setText(null)}>Cancel</Button></div>
    </form>
  );
}

/** All of them and the own business in one table. */
export function Cards() {
  const { data, error, set, reload } = useLoad(() => api.get<CardsView>("/competitors/cards"), []);
  const [busy, run] = useAction();
  useWaiting(!!data?.working, reload);
  if (!data) return <Loading error={error} />;
  const { cards, own, working, rough } = data;
  const missing = cards.filter((c) => !c.text), problems = cards.filter((c) => c.problem);
  const write = (ids: number[]) => void run(async () => set(await api.post<CardsView>("/competitors/cards", { ids })));
  const cost = (n: number) => (rough ? `Our rough guess is ${guess([rough[0] * n, rough[1] * n])} at your AI provider.` : "Your AI provider may charge a little for it.");
  const name = (id: number) => cards.find((c) => c.competitorId === id)?.name ?? "";
  const facts = (list: CardFact[] | undefined) => (list?.length ? <ul className="cell-list">{list.slice(0, 3).map((f) => <li key={f.text}>{f.text}</li>)}</ul> : <span className="muted">Not known</span>);
  const channels = (list: CardChannel[]) => (list.length ? <ul className="cell-list bare">{list.map((x, i) => <li key={i}>{x.name}: {x.followers === null ? "?" : showNumber(x.followers)}{x.perWeek !== null && <span className="muted">, {short(x.perWeek)} a week</span>}</li>)}</ul> : <span className="muted">None read</span>);
  const cell = (label: string, inside: ReactNode) => <td data-label={label}>{inside}</td>;
  return (
    <section aria-labelledby="cards" className="all-cards">
      <div className="row between">
        <h2 id="cards">You and them</h2>
        <div className="actions no-print">
          <Button kind="quiet" onClick={printSoon}><Icon name="print" />Print or PDF</Button>
          {data.hasAi && !working && missing.length > 0 && <ConfirmButton kind="primary" tone="primary" busy={busy} confirm={missing.length === 1 ? "Write it" : `Write ${missing.length} cards`} onConfirm={() => write(missing.map((c) => c.competitorId))} question={`Your AI reads the websites of ${missing.length === 1 ? missing[0]!.name : `${missing.length} competitors`} and writes a card about each. ${cost(missing.length)}`}>{missing.length === 1 ? "Write the missing card" : `Write ${missing.length === cards.length ? "all" : missing.length} cards`}</ConfirmButton>}
        </div>
      </div>
      {working && <div className="card row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{name(working.id)}: {working.stage}</strong>{working.waiting > 0 && <span className="muted">, then {working.waiting} more</span>}</span><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<CardsView>("/competitors/cards/stop")))}>Cancel</Button></div>}
      {!working && problems.length > 0 && <Notice kind="bad" title="Not every card could be written"><ul className="plain-list">{problems.map((c) => <li key={c.competitorId}><strong>{c.name}:</strong> {c.problem}</li>)}</ul></Notice>}
      <div className="table-scroll boxed rival-table">
        <table aria-label="You and your competitors">
          <thead><tr><th scope="col">Business</th><th scope="col">What they promise</th><th scope="col">Prices beside yours</th><th scope="col">Offers now</th><th scope="col">Followers and posts</th><th scope="col">Strong</th><th scope="col">A customer could miss</th></tr></thead>
          <tbody>
            <tr className="us-row">
              <th scope="row">{own.name || "Your business"} <Badge tone="info">You</Badge></th>
              {cell("Promise", own.promise || <Link to="/business">Describe your business</Link>)}
              {cell("Prices", own.products ? `${count(own.products, "product")} with a price` : <Link to="/business">Enter your prices</Link>)}
              {cell("Offers now", <span className="muted" aria-label="Not counted">–</span>)}{cell("Followers and posts", channels(own.channels))}{cell("Strong", <span className="muted" aria-label="Not judged">–</span>)}{cell("A customer could miss", <span className="muted" aria-label="Not judged">–</span>)}
            </tr>
            {cards.map((c) => (
              <tr key={c.competitorId}>
                <th scope="row"><Link to={`/competitors/${c.competitorId}`}>{c.name}</Link><span className="of muted">{c.site ? hostOf(c.site) : ""}</span>{c.since.length > 0 && <Badge tone="warn">{c.since.length} new since</Badge>}</th>
                {cell("Promise", c.text?.promise?.text ?? (c.about || <span className="muted">Not known</span>))}
                {cell("Prices", besideInWords(c) || <span className="muted">{c.priced ? `${count(c.priced, "price")} known, none like yours` : "No prices read"}</span>)}
                {cell("Offers now", c.offers.length ? <ul className="cell-list">{c.offers.slice(0, 2).map((o) => <li key={o.text}>{o.text}</li>)}</ul> : <span className="muted">None seen</span>)}
                {cell("Followers and posts", channels(c.channels))}
                {cell("Strong", facts(c.text?.strong))}
                {cell("A customer could miss", facts(c.text?.weak))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="help">Prices, offers and numbers are from the last look. The rest stands on the cards, where every fact names its source. Open a business to read its card, with answers for customers who compare. In print, the page fits best in landscape.</p>
    </section>
  );
}

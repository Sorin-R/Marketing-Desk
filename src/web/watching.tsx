import { type ReactNode, useState } from "react";
import type { CompetitorsPage } from "../shared/competitors.ts";
import { EVENT_KINDS, type EventKind, type EventView, KINDS, type PhoneTell, type WatchSettings, type WatchView } from "../shared/events.ts";
import { WEEKDAYS } from "../shared/plan.ts";
import { api } from "./api.ts";
import { AnswerDialog } from "./answers.tsx";
import { useApp } from "./app.tsx";
import { showLocal, showMoment, showMoney, showNumber } from "./format.ts";
import { Icon } from "./icons.tsx";
import { go, Link } from "./router.tsx";
import { Badge, Button, Field, Notice, useAction, useToast } from "./ui.tsx";

/** What matters about competitors: single points with a proof, and what the owner wants to hear about. */

export const FULL = { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" } as const;
const lang = navigator.language;
export const showDay = (at: number) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", ...(at < Date.now() - 300 * 86_400_000 && { year: "numeric" }) }).format(at);
/** For a day that is only roughly known: 3 years ago. */
export const showAgo = (at: number) => {
  const days = Math.max(0, (Date.now() - at) / 86_400_000), [n, unit] = days < 14 ? [days, "day"] as const : days < 60 ? [days / 7, "week"] as const : days < 350 ? [days / 30.4, "month"] as const : [days / 365.25, "year"] as const;
  return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-Math.round(n), unit);
};
export const count = (n: number, one: string, many = `${one}s`) => `${showNumber(n)} ${n === 1 ? one : many}`;
export const hostOf = (site: string) => (URL.canParse(site) ? new URL(site).hostname.replace(/^www\./, "") : site);
/** The address as a person would say it: their-shop.com/prices */
export const shortUrl = (url: string) => (URL.canParse(url) ? `${hostOf(url)}${new URL(url).pathname.replace(/\/$/, "")}` : url);
/** Opens in the browser, and the other side does not learn where from. */
export const Out = ({ to, children, label }: { to: string; children: ReactNode; label?: string }) => <a href={to} target="_blank" rel="noreferrer noopener" aria-label={label}>{children}</a>;

/** To something that the owner added. */
export const ToFind = ({ id, children }: { id: number; children: ReactNode }) => <Link to={`/competitors?show=added&find=${id}`}>{children}</Link>;

/** The writer gets the idea as the order, and the owner can still change it before anything is written. */
export function useIdea() {
  const toast = useToast();
  return (brief: string) => {
    go("/posts/new", { state: { brief } });
    toast("The idea stands in the field “What is the post about?”. Choose your channels, then press Write.");
  };
}

const SHORT: Record<EventKind, string> = { price: "Price", product: "Product", offer: "Offer", page: "New page", post: "Post", silence: "Silence", followers: "Followers", profile: "Profile", ad: "Ad", talk: "Mentions", words: "Other words", found: "Added by you" };
const PROOF: Record<EventKind, string> = { price: "Look at their page", product: "Look at their page", offer: "Look at their page", page: "Open the page", post: "Open the post", silence: "Open the channel", followers: "Open the channel", profile: "Open the profile", ad: "See their ads", talk: "", words: "Look at their page", found: "" };

/** What stood there before, and what stands there now. */
function Proof({ e }: { e: EventView }) {
  const part = (title: string, text: string, kind: "was" | "now") => text && <div className={kind}><dt>{title}</dt><dd>{text}</dd></div>;
  const single = !e.before || !e.after;
  return (
    <>
      {(e.before || e.after) && <dl className="proof">{part(single ? (e.kind === "product" || e.kind === "words" ? "Gone" : "What was there") : "Before", e.before, "was")}{part(e.kind === "post" ? "The post" : e.kind === "found" ? "What it says" : single ? "What is there" : "Now", e.after, "now")}</dl>}
      <p className="muted">{e.find === null ? `Seen on ${showDay(e.at)}` : <><ToFind id={e.find}>You added it</ToFind> on {showDay(e.at)}</>}{e.url && <> · <Out to={e.url} label={`${PROOF[e.kind]}: ${e.title}`}>{PROOF[e.kind]}</Out></>}{e.kind === "talk" && <> · <Link to="/competitors?show=talk">Read what they say</Link></>}</p>
    </>
  );
}

type Decided = { event: EventView; what: "planned" | "ignored" };

function Decide({ e, set, done }: { e: EventView; set: (p: CompetitorsPage) => void; done?: (d: Decided) => void }) {
  const { connections } = useApp();
  const [busy, run] = useAction();
  const [doing, setDoing] = useState<"idea" | "plan" | "no" | null>(null);
  const [answering, setAnswering] = useState(false);
  const start = useIdea();
  const act = (what: NonNullable<typeof doing>, work: () => Promise<unknown>) => { setDoing(what); void run(work).then(() => setDoing(null)); };
  return (
    <div className="actions start">
      {connections.length > 0 && <>
        <Button kind={done && e.weight === 3 ? "primary" : "normal"} busy={doing === "idea"} disabled={busy} onClick={() => act("idea", async () => start((await api.post<{ brief: string }>(`/competitors/events/${e.id}/idea`)).brief))}>{doing === "idea" ? "Looking for your angle" : "Make a post"}</Button>
        <Button busy={doing === "plan"} disabled={busy} onClick={() => act("plan", async () => { set(await api.post<CompetitorsPage>(`/competitors/events/${e.id}/plan`)); done?.({ event: e, what: "planned" }); })}>{doing === "plan" ? "Looking for your angle" : "Put it in the weekly plan"}</Button>
        <Button disabled={busy} onClick={() => setAnswering(true)}>Answer with a campaign</Button>
      </>}
      <Button kind="quiet" busy={doing === "no"} disabled={busy} onClick={() => act("no", async () => { set(await api.put<CompetitorsPage>(`/competitors/events/${e.id}`, { state: "ignored" })); done?.({ event: e, what: "ignored" }); })}>Not important</Button>
      {answering && <AnswerDialog e={e} onClose={() => setAnswering(false)} />}
    </div>
  );
}

/** At most eight points, the most important first. Each with what changed, the proof, and one thing to do. */
export function Points({ watch, set, looked }: { watch: WatchView; set: (p: CompetitorsPage) => void; looked: number | null }) {
  const { connections } = useApp();
  const [last, setLast] = useState<Decided | null>(null);
  const [busy, run] = useAction();
  const { points } = watch;
  return (
    <section aria-labelledby="matters">
      <div className="row between"><h2 id="matters">What matters now</h2>{looked && <span className="muted">Last looked {showMoment(looked)}</span>}</div>
      {last && (
        <div className="decided" role="status">
          <span>{last.what === "ignored" ? <>Not important: “{last.event.title}”</> : <>For the next <Link to="/plan">weekly plan</Link>: “{last.event.title}”</>}</span>
          <Button kind="quiet" busy={busy} onClick={() => void run(async () => { set(await api.put<CompetitorsPage>(`/competitors/events/${last.event.id}`, { state: "new" })); setLast(null); })}>Undo</Button>
        </div>
      )}
      {points.length ? (
        <ol className="points">
          {points.map((e) => (
            <li key={e.id} className={e.weight === 3 ? "card point high" : "card point"}>
              <p className="muted">{e.weight === 3 && <><Badge tone="warn">Important</Badge> </>}<Badge tone="plain">{SHORT[e.kind]}</Badge> <Link to={`/competitors/${e.competitorId}`}>{e.competitor}</Link></p>
              <h3>{e.title}</h3>
              <Proof e={e} />
              {e.why && <p>{e.why}</p>}
              {e.move && <p className="move"><strong>What you could do:</strong> {e.move}</p>}
              <Decide e={e} set={set} done={setLast} />
            </li>
          ))}
        </ol>
      ) : (
        <div className="card">
          <p><strong>{last ? "That was everything." : "Nothing important has happened."}</strong></p>
          <p className="muted">The app looks at their channels every six hours and at their websites once a day. What it finds on the first look is only the beginning. From then on, it tells you here what is new.</p>
        </div>
      )}
      {connections.length === 0 && points.length > 0 && <p className="help"><Link to="/settings">Add an AI model</Link>, and it can write a post of your own about any of these points.</p>}
      {watch.problem && <Notice kind="warn" title="Your AI did not look">{watch.problem}</Notice>}
      <Rest watch={watch} set={set} />
    </section>
  );
}

const STATE = { used: "Post made", planned: "In the weekly plan", ignored: "Not important" } as const;
/** What the app saw and did not put in front. Nothing is hidden from the owner. */
function Rest({ watch, set }: { watch: WatchView; set: (p: CompetitorsPage) => void }) {
  if (!watch.rest.length) return null;
  return (
    <details className="card also">
      <summary>Also seen in the last four weeks ({showNumber(watch.rest.length)})</summary>
      <Seen list={watch.rest} set={set} who />
    </details>
  );
}
const FEW = 20;
export function Seen({ list, set, who }: { list: EventView[]; set: (p: CompetitorsPage) => void; who?: boolean }) {
  const [most, setMost] = useState(FEW);
  const [busy, run] = useAction();
  return (
    <>
      <ul className="seen">
        {list.slice(0, most).map((e) => (
          <li key={e.id}>
            <details>
              <summary><Icon name="down" /><span className="grow">{who && <span className="muted">{e.competitor}: </span>}{e.title}</span>{e.state !== "new" && <Badge tone={e.state === "ignored" ? "plain" : "good"}>{STATE[e.state]}</Badge>}<span className="muted when">{showDay(e.at)}</span></summary>
              <div className="stack">
                <Proof e={e} />
                {e.why && <p>{e.why} {e.move}</p>}
                {e.state === "new" ? <Decide e={e} set={set} /> : <div className="actions start"><Button busy={busy} onClick={() => void run(async () => set(await api.put<CompetitorsPage>(`/competitors/events/${e.id}`, { state: "new" })))}>{e.state === "planned" ? "Take it out of the plan" : "Put it back"}</Button></div>}
              </div>
            </details>
          </li>
        ))}
      </ul>
      {list.length > most && <div className="actions start"><Button onClick={() => setMost(most + 40)}>Show more</Button></div>}
    </>
  );
}

const PHONE: Record<PhoneTell, string> = { off: "Nothing", weekly: "The points of the week, once a week", now: "Very important things at once, the rest once a week" };

/** What the owner wants to hear about, what the AI may cost, and when the app tells it. */
export function WatchOptions({ data, set }: { data: CompetitorsPage; set: (p: CompetitorsPage) => void }) {
  const { watch, weekly } = data;
  const { settings, state } = useApp();
  const [busy, run] = useAction();
  const [wish, setWish] = useState(watch.wish);
  const [limit, setLimit] = useState(String(watch.limit));
  const [at, setAt] = useState(weekly.at);
  const save = (change: Partial<WatchSettings>) => void run(async () => {
    const { quiet, ai, phone } = watch;
    set(await api.put<CompetitorsPage>("/competitors/watch", { quiet, wish: watch.wish, ai, limit: watch.limit, phone, ...change }));
  });
  const saveWeek = (change: Partial<CompetitorsPage["weekly"]>) => void run(async () => {
    const { on, weekday } = { ...weekly, ...change };
    set(await api.put<CompetitorsPage>("/competitors/weekly", { on, weekday, at: change.at ?? at }));
  });
  const { spent } = watch;
  return (
    <>
      <section className="card" aria-labelledby="hear">
        <h2 id="hear">What you want to hear about</h2>
        <fieldset className="choices"><legend className="sr">Kinds of news</legend>{KINDS.map((k) => (
          <label key={k} className="choice"><input type="checkbox" checked={!watch.quiet.includes(k)} disabled={busy} onChange={(e) => save({ quiet: e.target.checked ? watch.quiet.filter((x) => x !== k) : [...watch.quiet, k] })} /> <span>{EVENT_KINDS[k]}</span></label>
        ))}</fieldset>
        <p className="help">Simple rules sort this. They cost nothing and need no AI.</p>
      </section>
      <section className="card ai" aria-labelledby="ai">
        <h2 id="ai">Your AI looks too</h2>
        {!watch.hasAi && <Notice><Link to="/settings">Add an AI model</Link> first.</Notice>}
        <label className="choice"><input type="checkbox" checked={watch.ai} disabled={busy || (!watch.hasAi && !watch.ai)} onChange={(e) => save({ ai: e.target.checked })} /> <span>Let my AI judge what is new, once a day at most<span className="help">It leaves out what does not matter to your business and says why the rest does. It looks only on days with something new. Each look costs some cents, depending on your model. It also writes a card again when something has changed, at most once a week for each competitor.</span></span></label>
        <Field label="In your own words" help={watch.ai ? "Your AI follows this." : "Only your AI can follow this, so switch it on above."}>{(p) => <textarea {...p} rows={2} maxLength={500} value={wish} disabled={busy} onChange={(e) => setWish(e.target.value)} onBlur={() => wish !== watch.wish && save({ wish })} placeholder="Only prices of boilers, and new towns near Leeds. No contests." />}</Field>
        <Field label="Most in one month, in US dollars" help={`Used this month: ${showMoney(spent.dollars)}${spent.unknown ? ", and something whose price the app does not know" : ""}. When it is used up, the app asks your AI nothing more by itself until the next month. The daily look, mixed price pages, cards that are written again and the weekly summary count.`}>{(p) => <input {...p} className="short" type="number" min={0} max={1000} step="0.5" value={limit} disabled={busy} onChange={(e) => setLimit(e.target.value)} onBlur={() => { const n = Number(limit); if (limit && Number.isFinite(n) && n !== watch.limit) save({ limit: n }); }} />}</Field>
        {watch.ai && watch.waiting > 0 && <div className="actions start"><Button busy={busy} onClick={() => void run(async () => set(await api.post<CompetitorsPage>("/competitors/events/judge")))}>Look now at {count(watch.waiting, "new thing")}</Button></div>}
        {watch.judgedAt && <p className="muted">Your AI looked last on {showMoment(watch.judgedAt)}.</p>}
        {watch.problem && <Notice kind="warn">{watch.problem}</Notice>}
      </section>
      <section className="card" aria-labelledby="tell">
        <h2 id="tell">When the app tells you</h2>
        <Field label="On your phone, with Telegram" help={watch.hasPhone ? "Only things that the app sees from now on." : <>Telegram is not connected yet. <Link to="/settings?tab=phone">Connect it in the settings</Link></>}>{(p) => <select {...p} value={watch.phone} disabled={busy || !watch.hasPhone} onChange={(e) => save({ phone: e.target.value as PhoneTell })}>{Object.entries(PHONE).map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>}</Field>
        <label className="choice"><input type="checkbox" checked={weekly.on} disabled={busy} onChange={(e) => saveWeek({ on: e.target.checked })} /> <span>Write a summary every week<span className="help">Your AI writes it, on the overview. Each one costs a little at your AI provider. Reading their posts costs nothing.</span></span></label>
        {(weekly.on || watch.phone !== "off") && (
          <div className="row">
            <Field label="Day">{(p) => <select {...p} value={weekly.weekday} disabled={busy} onChange={(e) => saveWeek({ weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select>}</Field>
            <Field label="Time">{(p) => <input {...p} type="time" value={at} disabled={busy} onChange={(e) => setAt(e.target.value)} onBlur={() => at && at !== weekly.at && saveWeek({ at })} />}</Field>
          </div>
        )}
        {weekly.on && weekly.next && <p className="muted">Next summary: {showLocal(weekly.next, FULL)} ({settings.timezone.replaceAll("_", " ")}).{state.mode === "computer" && " If the app is closed then, it writes it when you open it again."}</p>}
      </section>
      <section className="card" aria-labelledby="learned">
        <h2 id="learned">What the app learned from you</h2>
        {watch.learned.length ? (
          <ul className="plain-list">{watch.learned.map((l) => (
            <li key={`${l.competitorId} ${l.kind}`} className="row between"><span>{EVENT_KINDS[l.kind]}{l.competitor && <> of <strong>{l.competitor}</strong></>} <span className="muted">Not important {l.times} times, so it is shown less.</span></span><Button busy={busy} onClick={() => void run(async () => set(await api.post<CompetitorsPage>("/competitors/events/forgive", { kind: l.kind, competitorId: l.competitorId })))}>Show it again</Button></li>
          ))}</ul>
        ) : <p className="muted">Nothing yet. When you press “Not important” three times for the same kind of news from the same competitor, the app no longer puts it in front. You can take that back here. Very important things still come through.</p>}
      </section>
    </>
  );
}

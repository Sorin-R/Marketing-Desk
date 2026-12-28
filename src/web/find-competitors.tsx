import { type ReactNode, useState } from "react";
import { type CompetitorsPage, type FinderNeed, type FinderView, MOST_COMPETITORS, PLACE_NAMES, spotFrom, type Suggestion } from "../shared/competitors.ts";
import { ManageUsage } from "./ai-signin.tsx";
import { api } from "./api.ts";
import { showMoment, showMoney } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Field, Notice, useAction } from "./ui.tsx";

const NEED: Record<FinderNeed, ReactNode> = {
  ai: <><Link to="/settings">Add an AI model</Link> <span className="muted">It searches the web for you.</span></>,
  search: <><Link to="/settings">Add an AI model that can search the web</Link> <span className="muted">That works with OpenAI, Claude and OpenRouter. The models you have now cannot do it.</span></>,
  business: <><Link to="/business">Describe your business</Link> <span className="muted">Its name and what it does are enough. Otherwise nobody can say who your competitors are.</span></>,
};
const hostOf = (site: string) => (URL.canParse(site) ? new URL(site).hostname.replace(/^www\./, "") : site);

/** What it will cost, as well as anybody can know before. */
export function Cost({ by, last }: { by: NonNullable<FinderView["by"]>; last: number | null }) {
  return (
    <p className="help">
      {by.label} ({by.model}) does this, with up to {by.most} searches.{" "}
      {by.plan ? <>It counts towards your ChatGPT plan. <ManageUsage /></>
        : last ? `The last search cost ${showMoney(last)}.`
        : by.rough ? `Our rough guess is ${showMoney(by.rough[0])} to ${showMoney(by.rough[1])} at your AI provider. Afterwards you see here what it really was.`
        : "Your AI provider charges for every search and for the text. The app does not know the price of this model."}
    </p>
  );
}

/** The AI searches the web, the app opens every website, and the owner chooses. */
export function FindCompetitors({ finder, set, onClose, title }: { finder: FinderView; set: (p: CompetitorsPage) => void; onClose?: () => void; title: string }) {
  const { working, problem, needs, found, by, room } = finder;
  const [wish, setWish] = useState("");
  const [again, setAgain] = useState(false);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [busy, run] = useAction();
  const send = (path: string, body: object = {}) => run(async () => set(await api.post<CompetitorsPage>(`/competitors/search${path}`, body)));
  const list = found?.list ?? [];
  const chosen = list.filter((s) => on.has(s.site));
  const search = () => { setAgain(false); void send("", { wish }); };
  const asking = !working && (!list.length || again);
  return (
    <section className="card finder" aria-labelledby="find">
      <div className="row between">
        <h2 id="find">{list.length && !working ? "Are these your competitors?" : title}</h2>
        {onClose && !working && <Button kind="quiet" onClick={onClose}>Close</Button>}
      </div>
      {problem && <Notice kind="bad" title="That did not work">{problem}</Notice>}
      {working && (
        <>
          <div className="row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{working}</strong></span><Button kind="quiet" busy={busy} onClick={() => void send("/stop")}>Cancel</Button></div>
          <p className="muted">This can take a few minutes. You can go on working, and the result waits for you here.</p>
        </>
      )}
      {asking && (
        <>
          {found && !list.length && !problem && <p>{found.on.length ? "The last search found no new profiles." : found.dropped > 0 ? "The last search found nobody new. All the websites it suggested were closed, or you know them already." : "The last search found nobody new."} Try other words below, for example your town or what you sell most.</p>}
          {!found && <p>Your AI reads your Business page and searches the web for businesses that want the same customers. The app then opens every website itself, so that closed and invented ones drop out. You choose who is right.</p>}
          {needs.length > 0 ? <><p><strong>Before the app can find competitors for you:</strong></p><ul className="plain-list">{needs.map((n) => <li key={n}>{NEED[n]}</li>)}</ul></> : (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); search(); }}>
              <Field label="Anything it should know? (optional)">{(p) => <input {...p} value={wish} maxLength={300} onChange={(e) => setWish(e.target.value)} placeholder="Only in my town, no big chains" />}</Field>
              <div className="actions start"><Button kind="primary" type="submit" busy={busy} disabled={room < 1}><Icon name="search" />{found ? "Search again" : "Find competitors for me"}</Button>{again && <Button kind="quiet" onClick={() => setAgain(false)}>Back</Button>}</div>
              {room < 1 ? <p className="help">{MOST_COMPETITORS} competitors are the most. Remove one first.</p> : by && <Cost by={by} last={found?.cost ?? null} />}
            </form>
          )}
        </>
      )}
      {!working && !asking && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void send("/add", { sites: chosen.map((s) => s.site) }).then(() => setOn(new Set())); }}>
          <p className="muted">Found {showMoment(found!.at)}{found!.plan ? ", with your ChatGPT plan" : found!.cost ? `, for ${showMoney(found!.cost)}` : ""}. Tick the right ones. The app then looks for their channels, and you can change everything later.</p>
          <ul className="found">{list.map((s) => <One key={s.site} s={s} on={on.has(s.site)} busy={busy} toggle={() => setOn((o) => { const n = new Set(o); if (!n.delete(s.site)) n.add(s.site); return n; })} away={() => void send("/dismiss", { sites: [s.site] })} />)}</ul>
          {chosen.length > room && <Notice kind="warn">{room > 0 ? `There is room for ${room} more.` : "There is no room for more."} {MOST_COMPETITORS} competitors are the most.</Notice>}
          <div className="actions start">
            <Button kind="primary" type="submit" busy={busy} disabled={!chosen.length || chosen.length > room}>{chosen.length > 1 ? `Add these ${chosen.length}` : chosen.length ? "Add this one" : "Add the ticked ones"}</Button>
            <Button disabled={busy} onClick={() => setAgain(true)}>Search for more</Button>
            <ConfirmButton kind="quiet" busy={busy} question="Remove all these suggestions? They do not come back in the next search." confirm="Remove them" onConfirm={() => void send("/dismiss", { sites: list.map((s) => s.site) })}>None of these</ConfirmButton>
          </div>
        </form>
      )}
    </section>
  );
}

function One({ s, on, busy, toggle, away }: { s: Suggestion; on: boolean; busy: boolean; toggle: () => void; away: () => void }) {
  return (
    <li className={on ? "on" : undefined}>
      <label className="choice">
        <input type="checkbox" checked={on} onChange={toggle} />
        <span><strong>{s.name}</strong>{s.unread && <> <Badge tone="plain">Not checked</Badge></>}{s.about && <span className="of">{s.about}</span>}{s.why && <span className="of muted">{s.why}</span>}</span>
      </label>
      <p className="links">
        {!spotFrom(s.site) && <a href={s.site} target="_blank" rel="noreferrer noopener">{hostOf(s.site)}</a>}
        {s.spots?.map((x) => <a key={x.url} href={x.url} target="_blank" rel="noreferrer noopener">{PLACE_NAMES[x.kind]}<span className="sr"> of {s.name}</span></a>)}
        {s.source && <a href={s.source} target="_blank" rel="noreferrer noopener">Found on {hostOf(s.source)}</a>}
        <button type="button" className="link" disabled={busy} aria-label={`${s.name} is no competitor`} onClick={away}>No competitor</button>
      </p>
      {s.unread && <p className="help">{s.spots ? "The search did not show this profile itself. Open it before you add it." : "This website turns programs away, so look at it yourself first."}</p>}
    </li>
  );
}

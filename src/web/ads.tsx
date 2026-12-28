import { type FormEvent, useState } from "react";
import { type AdPage, type AdsOfOne, type AdsView, type AdView, LONG_RUN } from "../shared/ads.ts";
import { adLinks } from "../shared/competitors.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { useWaiting } from "./cards.tsx";
import { showMoment, showNumber } from "./format.ts";
import { B, Go, Steps, useStep } from "./guide.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";
import { count, Out, showDay, useIdea } from "./watching.tsx";

/** Ads that competitors pay for on Facebook and Instagram, as Meta's public library shows them. */

const LONG = 260;
function Ads({ list, who }: { list: AdView[]; who?: boolean }) {
  return <ul className="their-posts">{list.map((a) => <OneAd key={a.id} ad={a} who={who} />)}</ul>;
}
function OneAd({ ad: a, who }: { ad: AdView; who?: boolean }) {
  const { connections } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, run] = useAction();
  const start = useIdea();
  const long = a.text.length > LONG;
  return (
    <li className="card">
      <p className="muted">{who && <><Link to={`/competitors/${a.competitorId}`}>{a.competitor}</Link> · </>}{[a.where.join(", "), a.versions > 1 && `${showNumber(a.versions)} versions`].filter(Boolean).join(" · ") || "Ad"}</p>
      {a.title && <h3>{a.title}</h3>}
      {a.text ? <p className="post-text">{long && !open ? `${a.text.slice(0, LONG).replace(/\s+\S*$/, "")}… ` : a.text}{long && !open && <button type="button" className="link" onClick={() => setOpen(true)}>Show all</button>}</p> : !a.title && <p className="muted">Without words</p>}
      <p className="numbers">{a.endedAt === null && a.days >= LONG_RUN && <Badge tone="good">Probably works</Badge>}<span className="muted">{a.endedAt === null ? `Runs for ${count(a.days, "day")}, since ${showDay(a.startedAt)}` : `${showDay(a.startedAt)} to ${showDay(a.endedAt)}, ${count(a.days, "day")}`}</span></p>
      <div className="actions start">
        {connections.length > 0 && (a.text || a.title) && <Button busy={busy} onClick={() => void run(async () => start((await api.post<{ brief: string }>(`/competitors/ads/${a.id}/idea`)).brief))}>{busy ? "Looking for your angle" : "Make my own post about this"}</Button>}
        <Out to={a.url} label="Open this ad in Meta's ad library">See the ad</Out>
      </div>
    </li>
  );
}

const FEW = 6;
/** On the page of one competitor. */
export function OneAds({ c, busy: looking }: { c: { id: number; name: string; site: string }; busy: boolean }) {
  const { data, error, set, reload } = useLoad(() => api.get<AdsOfOne>(`/competitors/ads/${c.id}`), [c.id, looking]);
  const [most, setMost] = useState(FEW);
  const [choosing, setChoosing] = useState(false);
  const [busy, run] = useAction();
  const waiting = !!data?.page && data.library.connected && data.readAt === null && !data.note && !data.library.problem;
  useWaiting(waiting, reload);
  return (
    <section aria-labelledby="ads">
      <h2 id="ads">Their ads</h2>
      {!data ? <Loading error={error} /> : (
        <>
          {data.library.problem && <Notice kind="warn">{data.library.problem} <Link to="/competitors?show=settings">To the settings</Link></Notice>}
          {data.note && <Notice kind="warn">{data.note}</Notice>}
          {waiting && <p className="muted" role="status"><span className="spinner" aria-hidden /> Reading their ads</p>}
          {data.running.length > 0 && <Ads list={data.running.slice(0, most)} />}
          {data.running.length > most && <div className="actions start"><Button onClick={() => setMost(most + 24)}>Show more</Button></div>}
          {data.page && data.readAt !== null && !data.running.length && <p className="muted">Meta shows the app no ad of {data.page.name || "this page"} that runs now. Look once yourself with the first link below: for businesses outside the European Union, Meta may give apps less than it shows to you.</p>}
          {data.ended.length > 0 && <details className="card also"><summary>Ads that ended ({showNumber(data.ended.length)})</summary><Ads list={data.ended} /></details>}
          {data.page ? (
            <div className="row between"><p className="help">From the page “{data.page.name || data.page.id}”.{data.readAt && ` Last looked ${showMoment(data.readAt)}.`}</p>
              <Button busy={busy} onClick={() => void run(async () => set(await api.delete<AdsOfOne>(`/competitors/ads/${c.id}`)))}>This is another business</Button></div>
          ) : data.library.connected ? (
            choosing ? <Choose c={c} set={(v) => { set(v); setChoosing(false); }} onClose={() => setChoosing(false)} />
              : <div className="actions start"><Button kind="primary" onClick={() => setChoosing(true)}>Find their ads on Facebook and Instagram</Button></div>
          ) : <p className="help">The app can read their ads on Facebook and Instagram by itself, once a day. For that, <Link to="/competitors?show=settings">connect Meta’s ad library</Link> once.</p>}
          <ul className="look-links">{adLinks(c).map((l) => <li key={l.name}><Out to={l.url}>{l.name}</Out></li>)}</ul>
          <p className="help">These libraries show everybody which ads a business runs. Did you see a good one? Make a screenshot and <Link to="/competitors?show=added">add it</Link>: your AI reads it.</p>
        </>
      )}
    </section>
  );
}

/** Many businesses have the same name, so the owner says which page it is. */
function Choose({ c, set, onClose }: { c: { id: number; name: string }; set: (v: AdsOfOne) => void; onClose: () => void }) {
  const [words, setWords] = useState(c.name);
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<AdPage[] | null>(null);
  const [busy, run] = useAction();
  const search = (e: FormEvent) => { e.preventDefault(); void run(async () => setFound(await api.post<AdPage[]>(`/competitors/ads/${c.id}/find`, { words }))); };
  const take = (to: string, name: string) => void run(async () => set(await api.put<AdsOfOne>(`/competitors/ads/${c.id}`, { address: to, name })));
  return (
    <div className="card stack">
      <h3>Which page is theirs?</h3>
      <form className="row bottom add-place" onSubmit={search}>
        <Field label="Name of the page, or words from an ad">{(p) => <input {...p} value={words} maxLength={100} onChange={(e) => setWords(e.target.value)} />}</Field>
        <Button type="submit" kind="primary" busy={busy} disabled={!words.trim()}>Search</Button>
      </form>
      {found && (found.length ? (
        <ul className="list">{found.map((p) => (
          <li key={p.id} className="row"><span className="grow"><strong>{p.name}</strong> <span className="muted">{count(p.ads, "ad")}</span>{p.sample && <span className="of">{p.sample}</span>}</span>
            <Button busy={busy} onClick={() => take(p.id, p.name)}>This one</Button></li>
        ))}</ul>
      ) : <p className="muted">Meta found no ads with these words. Try the name as it stands on Facebook, or use the address below.</p>)}
      <form className="row bottom add-place" onSubmit={(e) => { e.preventDefault(); take(address, ""); }}>
        <Field label="Or the address of their ads" help="Open “Ads on Facebook and Instagram” below, click on the name of the business there, and copy the address from the top of the browser.">{(p) => <input {...p} value={address} maxLength={1_000} placeholder="https://www.facebook.com/ads/library/?view_all_page_id=…" onChange={(e) => setAddress(e.target.value)} />}</Field>
        <Button type="submit" busy={busy} disabled={!address.trim()}>Use it</Button>
      </form>
      <div className="actions start"><Button onClick={onClose}>Cancel</Button></div>
    </div>
  );
}

/** Beside what works in the trade: whoever pays for months has a reason. */
export function LongAds() {
  const { data } = useLoad(() => api.get<AdsView>("/competitors/ads"), []);
  if (!data || (!data.longest.length && !data.library.connected)) return null;
  return (
    <section aria-labelledby="long-ads">
      <h2 id="long-ads">Ads that run the longest</h2>
      <p className="muted">Nobody pays for months for an ad that brings nothing. Look what these promise and how they begin.</p>
      {data.longest.length ? <Ads list={data.longest} who /> : <p className="muted">No ad on Facebook and Instagram runs for a month or longer.</p>}
    </section>
  );
}

/** In the settings of the page. */
export function AdOptions() {
  const { data, error, set } = useLoad(() => api.get<AdsView>("/competitors/ads"), []);
  const [connecting, setConnecting] = useState(false);
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  const { library: l } = data;
  return (
    <section className="card" aria-labelledby="ad-library">
      <h2 id="ad-library">Ads on Facebook and Instagram</h2>
      <p>Meta keeps a public library of all ads that run now. Connect it once, and the app looks there every day: which ads your competitors begin, which ones end, and which ones run so long that they probably work. It is free.</p>
      {l.connected ? (
        <>
          {l.problem ? <Notice kind="warn">{l.problem}</Notice> : <p><Badge tone="good">Connected</Badge> {l.endsAt && <span className="muted">Until {showDay(l.endsAt)}. Meta wants a new key after about 60 days. The app reminds you here.</span>}</p>}
          {data.rivals.length > 0 && <ul className="plain-list">{data.rivals.map((r) => <li key={r.id} className="row between"><span><Link to={`/competitors/${r.id}`}>{r.name}</Link> {r.page !== r.name && <span className="muted">{r.page}</span>}</span><span className="muted">{r.note ?? (r.readAt === null ? "Not read yet" : `${count(r.running, "ad")} now`)}</span></li>)}</ul>}
          {data.open.length > 0 && <p className="help">Not chosen yet: {data.open.map((o, i) => <span key={o.id}>{i > 0 && ", "}<Link to={`/competitors/${o.id}`}>{o.name}</Link></span>)}. Open a competitor and choose which page is theirs.</p>}
          <div className="actions start">
            <Button kind={l.problem ? "primary" : undefined} onClick={() => setConnecting(true)}>Connect again</Button>
            <ConfirmButton question="Disconnect the ad library? The app forgets the key. The ads it has seen so far stay." confirm="Disconnect" busy={busy} onConfirm={() => void run(async () => set(await api.delete<AdsView>("/competitors/ads/library")))}>Disconnect</ConfirmButton>
          </div>
        </>
      ) : <div className="actions start"><Button kind="primary" onClick={() => setConnecting(true)}>Connect the ad library</Button></div>}
      <p className="help">TikTok, LinkedIn and Google have such libraries too, but only for people to look at. TikTok lets apps use its data only for research into risky ads. You find links to all of them on the page of each competitor.</p>
      {connecting && <ConnectAds onClose={() => setConnecting(false)} set={set} again={l.connected} />}
    </section>
  );
}

function ConnectAds({ onClose, set, again }: { onClose: () => void; set: (v: AdsView) => void; again: boolean }) {
  const { accounts } = useApp();
  const toast = useToast();
  const [step, to] = useStep("ads-guide-step", 3, again ? 3 : null);
  const [keys, setKeys] = useState({ appId: "", appSecret: "", token: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasApp = accounts.some((a) => a.network === "facebook" || a.network === "instagram");
  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      set(await api.post<AdsView>("/competitors/ads/library", keys));
      toast("The ad library is connected.");
      onClose();
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Connect Meta’s ad library" onClose={onClose} wide>
      <Steps titles={["Who you are", "Meta app", "Keys"]} step={step} to={(n) => { to(n); setError(null); }} />
      {step === 1 && (
        <>
          <p>Meta opens its library to apps only for people whose identity it knows. You do this once, on Facebook itself. This app does not see what you show there.</p>
          <ol className="guide">
            <li>Open <B>facebook.com/ID</B> with your own Facebook account.</li>
            <li>Choose the country in which you live, and follow the steps. Meta asks for an official document.</li>
            <li>Wait until Meta says that it is done. That can take a few days. You can close this window and go on later.</li>
          </ol>
          <div className="actions start"><Go to="https://www.facebook.com/ID">Confirm your identity</Go><Go to="https://www.facebook.com/ads/library/api">What Meta says about it</Go></div>
        </>
      )}
      {step === 2 && (
        <>
          {hasApp ? <Notice>You have connected Facebook or Instagram here already, so you have a Meta app. Use the same one, and go on.</Notice> : (
            <ol className="guide">
              <li>Open the page below, and sign in with <B>the same account</B> that confirmed its identity. The first time, Meta asks you to register as a developer. That is free.</li>
              <li>Give the app a name, for example “Ads of others”, and enter your email address.</li>
              <li>Under Use cases, choose <B>Other</B> or one that you like. For the ad library, it does not matter.</li>
              <li>Go through to the end.</li>
            </ol>
          )}
          <div className="actions start">{hasApp ? <Go to="https://developers.facebook.com/apps/">Open my Meta apps</Go> : <Go to="https://developers.facebook.com/apps/creation/">Create the app at Meta</Go>}</div>
        </>
      )}
      {step === 3 && (
        <form onSubmit={(e) => void connect(e)}>
          <ol className="guide">
            <li>In your Meta app, open <B>App settings</B>, then <B>Basic</B>. Copy the <B>App ID</B> and the <B>App secret</B>. Press Show to see the secret.</li>
            <li>Open the <B>Graph API Explorer</B>. Under <B>Meta App</B>, choose your app. Under <B>User or Page</B>, choose the user token.</li>
            <li>Press <B>Generate Access Token</B>, and copy the long access token. If Meta refuses it later, add the permission <B>ads_read</B> there and make a new one.</li>
          </ol>
          <div className="actions start"><Go to="https://developers.facebook.com/apps/">Open my Meta apps</Go><Go to="https://developers.facebook.com/tools/explorer/">Open the Graph API Explorer</Go></div>
          <Field label="App ID">{(p) => <input {...p} required inputMode="numeric" autoComplete="off" spellCheck={false} value={keys.appId} onChange={(e) => setKeys({ ...keys, appId: e.target.value })} />}</Field>
          <Field label="App secret">{(p) => <input {...p} required type="password" autoComplete="new-password" value={keys.appSecret} onChange={(e) => setKeys({ ...keys, appSecret: e.target.value })} />}</Field>
          <Field label="Access token" help="It works for an hour or two. The app uses it once to get a key that lasts about 60 days.">{(p) => <input {...p} required type="password" autoComplete="new-password" value={keys.token} onChange={(e) => setKeys({ ...keys, token: e.target.value })} />}</Field>
          {error && <Notice kind="bad" title="It did not work">{error}</Notice>}
          <p className="help">These three go only to Meta and are not saved. The app keeps one key, encrypted. With it, the app can only read.</p>
          <div className="actions"><Button onClick={() => to(2)}>Back</Button><Button kind="primary" type="submit" busy={busy}>{busy ? "Asking Meta" : "Connect"}</Button></div>
        </form>
      )}
      {step < 3 && <div className="actions">{step > 1 && <Button onClick={() => to(step - 1)}>Back</Button>}<Button kind="primary" onClick={() => to(step + 1)}>Next</Button></div>}
    </Dialog>
  );
}

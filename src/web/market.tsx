import { useMemo, useState } from "react";
import { type MarketView, type PageCheck, percent, priceText, type PriceView } from "../shared/events.ts";
import { showWhole } from "../shared/prices.ts";
import { api } from "./api.ts";
import { showMoment } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Menu, Notice, Segments, useAction } from "./ui.tsx";
import { count, Out, showDay, shortUrl, ToFind } from "./watching.tsx";

/** Prices, offers and new pages of competitors. `one`: only this competitor, so its name is left out. */
export function Market({ market, set, one }: { market: MarketView; set: (m: MarketView) => void; one?: boolean }) {
  const { prices, offers, pages, read } = market;
  const now = offers.filter((o) => o.until === null), over = offers.filter((o) => o.until !== null);
  return (
    <>
      <section aria-labelledby="prices">
        <h2 id="prices">{one ? "Prices" : "Your prices and theirs"}</h2>
        {prices.length > 0 ? <Prices market={market} set={set} one={one} /> : (
          <div className="card">
            <p><strong>No prices yet.</strong></p>
            <p className="muted">{read.length ? "The app found none on the pages that it reads. Add the page where their prices stand." : `Add the page where their prices stand: open ${one ? "“Channels and pages” below" : "a competitor"} and enter its address, for example their-shop.com/prices.`}</p>
          </div>
        )}
        {!one && !market.own.length && prices.length > 0 && <p className="help">Enter your own prices in <Link to="/business">your business profile</Link>. Then they stand here beside theirs.</p>}
        <Checks market={market} set={set} one={one} />
      </section>
      {(offers.length > 0 || !one) && (
        <section aria-labelledby="offers">
          <h2 id="offers">Offers</h2>
          {now.length > 0 ? <ul className="list offers">{now.map((o) => (
            <li key={o.id} className="row"><div className="grow"><strong>{o.text}</strong><span className="of muted">{!one && <><Link to={`/competitors/${o.competitorId}`}>{o.competitor}</Link> · </>}{o.first ? "since before the app looked" : `since ${showDay(o.since)}`} · {o.find === null ? <Out to={o.url} label={`Open the page with this offer: ${o.text}`}>{shortUrl(o.url)}</Out> : <ToFind id={o.find}>You added it</ToFind>}</span></div>
              {o.ends ? <Badge tone={o.ends < market.today ? "plain" : "info"}>{o.ends < market.today ? "Should be over" : `Until ${showDay(Date.parse(o.ends))}`}</Badge> : <Badge tone="plain">No end given</Badge>}</li>
          ))}</ul> : <p className="muted">The app sees no offer on their pages right now.</p>}
          {over.length > 0 && <details className="card also"><summary>Over in the last four weeks ({over.length})</summary><ul className="plain-list">{over.map((o) => <li key={o.id}>{o.text} <span className="muted">{!one && `${o.competitor} · `}{showDay(o.since)} to {showDay(o.until!)}</span></li>)}</ul></details>}
        </section>
      )}
      {!one && (
        <section aria-labelledby="fresh">
          <h2 id="fresh">New pages on their websites</h2>
          {pages.length > 0 ? <ul className="list">{pages.map((p) => (
            <li key={p.id} className="row"><div className="grow"><strong>{p.title}</strong><span className="of muted"><Link to={`/competitors/${p.competitorId}`}>{p.competitor}</Link> · {showDay(p.at)}{p.url && <> · <Out to={p.url}>{shortUrl(p.url)}</Out></>}</span></div></li>
          ))}</ul> : <p className="muted">None since the app began to look. It reads the list of pages that most websites keep for search engines, and tells you about a new service, town, product or job.</p>}
        </section>
      )}
    </>
  );
}

const FEW = 25;
type Which = "all" | "own" | "moved";
function Prices({ market, set, one }: { market: MarketView; set: (m: MarketView) => void; one?: boolean }) {
  const [which, setWhich] = useState<Which>("all");
  const [words, setWords] = useState("");
  const [all, setAll] = useState(false);
  const { prices } = market;
  const own = prices.filter((p) => p.own).length, moved = prices.filter((p) => p.earlier.length).length;
  const list = useMemo(() => {
    const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
    return prices.filter((p) => (which === "all" || (which === "own" ? p.own : p.earlier.length)) && parts.every((w) => `${p.name} ${p.competitor} ${p.own?.name ?? ""}`.toLowerCase().includes(w)));
  }, [prices, which, words]);
  const shown = all ? list : list.slice(0, FEW);
  return (
    <>
      {prices.length > 8 && (
        <div className="row between price-tools">
          <Segments label="Show" value={which} options={[["all", `All ${prices.length}`], ["own", `Beside yours ${own}`], ["moved", `Changed ${moved}`]]} onChange={setWhich} />
          <input type="search" aria-label="Find a product" placeholder="Find a product" value={words} onChange={(e) => setWords(e.target.value)} />
        </div>
      )}
      {shown.length > 0 ? (
        <div className="table-scroll boxed ranking price-table">
          <table aria-label="Prices">
            <thead><tr><th scope="col">Product</th><th scope="col">Their price</th><th scope="col">Yours</th><th scope="col">Theirs is</th><th scope="col">How it moved</th></tr></thead>
            <tbody>{shown.map((p) => (
              <tr key={`${p.placeId} ${p.key}`}>
                <th scope="row">{p.name}<span className="of muted">{!one && <><Link to={`/competitors/${p.competitorId}`}>{p.competitor}</Link> · </>}{p.find === null ? <Out to={p.url} label={`Open the page with this price: ${p.name}`}>Page</Out> : <ToFind id={p.find}>You added it</ToFind>}</span></th>
                <td className="number" data-label="Their price"><strong>{showWhole(p, navigator.language)}</strong>{p.was !== null && <span className="of muted">was {priceText({ amount: p.was, currency: p.currency }, navigator.language)}</span>}</td>
                <td data-label="Yours"><Mine p={p} market={market} set={set} /></td>
                <td className="number" data-label="Theirs is">{p.own ? p.own.gap === null ? <span className="muted" title="Another currency or unit, or one of the two is a “from” price">Not comparable</span> : Math.abs(p.own.gap) < 0.005 ? <Badge tone="plain">The same</Badge> : <Badge tone={p.own.gap < 0 ? "warn" : "good"}>{percent(p.own.gap)} {p.own.gap < 0 ? "lower" : "higher"}</Badge> : <span className="muted" aria-label="No price of yours beside it">–</span>}</td>
                <td data-label="How it moved"><Moves p={p} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="muted">Nothing fits this choice.</p>}
      {list.length > shown.length && <div className="actions start"><Button onClick={() => setAll(true)}>Show all {list.length}</Button></div>}
    </>
  );
}

/** The own product beside theirs. The app looks for a similar name, and the owner knows better. */
function Mine({ p, market, set }: { p: PriceView; market: MarketView; set: (m: MarketView) => void }) {
  const [busy, run] = useAction();
  const pick = (own: string | null) => void run(async () => set(await api.put<MarketView>("/competitors/market/pair", { placeId: p.placeId, key: p.key, own })));
  if (!market.own.length) return <span className="muted" aria-label="You have entered no prices">–</span>;
  return (
    <Menu className="plain mine" disabled={busy} title="Which of yours belongs beside it?" label={`${p.own ? `Yours: ${p.own.name}, ${p.own.price}` : "No product of yours"}. Change`}
      button={<><span>{p.own ? <><strong className="number">{p.own.price}</strong><span className="of muted">{p.own.name}</span></> : <span className="muted">Choose yours</span>}</span><Icon name="down" /></>}
      groups={[{ items: market.own.map((o) => ({ key: o.name, label: o.name, note: o.price, on: p.own?.name === o.name, pick: () => pick(o.name) })) }, { items: [{ key: "", label: "None of mine", on: p.chosen && !p.own, pick: () => pick("") }, ...(p.chosen ? [{ key: "auto", label: "Let the app look again", pick: () => pick(null) }] : [])] }]} />
  );
}

function Moves({ p }: { p: PriceView }) {
  const [last] = p.earlier;
  if (!last) return <span className="muted">{p.first ? `Same since ${showDay(p.since)}` : `New on ${showDay(p.since)}`}</span>;
  const steps = [...p.earlier].reverse();
  const up = p.amount > last.amount;
  return (
    <>
      <span className="number"><span aria-hidden className={up ? "up" : "less"}>{up ? "↗" : "↘"}</span> {priceText(last, navigator.language)} → <strong>{priceText(p, navigator.language)}</strong></span>
      <span className="of muted">on {showDay(p.since)}</span>
      {steps.length > 1 && <details><summary>All {steps.length + 1} prices</summary><ol className="steps">{steps.map((s) => <li key={s.since}>{priceText(s, navigator.language)} <span className="muted">{s.first ? "until" : `${showDay(s.since)} to`} {showDay(s.until)}</span></li>)}<li>{priceText(p, navigator.language)} <span className="muted">since {showDay(p.since)}</span></li></ol></details>}
    </>
  );
}

/** Honest about what the app could not read, and who can help. */
function Checks({ market, set, one }: { market: MarketView; set: (m: MarketView) => void; one?: boolean }) {
  const [busy, run] = useAction();
  const { mixed, read } = market;
  const ask = (placeId: number, on: boolean) => void run(async () => set(await api.put<MarketView>(`/competitors/places/${placeId}/ai`, { on })));
  const state = (r: PageCheck) => r.note ?? (r.readAt === null ? "The app is about to look." : `${r.prices ? count(r.prices, "price") : "No prices"}, looked ${showMoment(r.readAt)}`);
  if (!read.length) return null;
  const open = mixed.filter((m) => !m.ai);
  return (
    <>
      {open.length > 0 && (
        <Notice kind="info" title={open.length === 1 ? "One page is too mixed for the app" : `${open.length} pages are too mixed for the app`}>
          <p>It sees prices there, but not what each one is for. Your AI can read such a page. Every price it gives must stand on the page, or the app does not take it.</p>
          <ul className="plain-list">{open.map((m) => (
            <li key={m.placeId} className="row between"><span>{!one && `${m.competitor}: `}<Out to={m.url}>{shortUrl(m.url)}</Out></span>
              {market.hasAi ? <ConfirmButton kind="normal" tone="primary" busy={busy} confirm="Let it read" onConfirm={() => ask(m.placeId, true)} question="Your AI reads this page now, and again only when a price on it has changed. Each time costs a little at your AI provider and counts for the monthly limit.">Let your AI read it</ConfirmButton> : <Link to="/settings">Add an AI model</Link>}</li>
          ))}</ul>
        </Notice>
      )}
      <details className="card also">
        <summary>Pages where the app looks for prices and offers ({read.length})</summary>
        <ul className="plain-list">{read.map((r) => (
          <li key={r.placeId} className="row between"><span>{!one && <><Link to={`/competitors/${r.competitorId}`}>{r.competitor}</Link>: </>}<Out to={r.url}>{shortUrl(r.url)}</Out> <span className={r.note ? "warn-text" : "muted"}>{state(r)}</span></span>
            {mixed.some((m) => m.placeId === r.placeId && m.ai) && <Button busy={busy} onClick={() => ask(r.placeId, false)}>Read it without AI</Button>}</li>
        ))}</ul>
      </details>
    </>
  );
}

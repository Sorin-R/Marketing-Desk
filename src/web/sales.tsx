import { type FormEvent, useState } from "react";
import { FOUND, FOUND_KEYS, type Found, type FoundInput, type FoundWay, type Purchase, readMoney, type SalesRow, type SalesView, type SourcesPage } from "../shared/sales.ts";
import { api } from "./api.ts";
import { showAmount, showLocal } from "./format.ts";
import { ChartCard } from "./charts.tsx";
import { Ranking } from "./ranking.tsx";
import { Link } from "./router.tsx";
import { Button, ConfirmButton, Field, Loading, Notice, Segments, useAction, useLoad, useToast } from "./ui.tsx";

const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
const day = (d: string) => showLocal(`${d.slice(0, 10)}T00:00`, DAY);

/** How a person found the business. For a social network also where, and with which post. */
export function FoundFields({ value, sources, change }: { value: FoundInput | null; sources: SourcesPage; change: (next: FoundInput | null) => void }) {
  const known = value as Partial<Found> | null;
  const networks = !value?.network || sources.networks.some((n) => n.id === value.network) ? sources.networks : [...sources.networks, { id: value.network, name: known?.networkName ?? value.network }];
  const posts = sources.posts.filter((p) => p.network === value?.network);
  return (
    <>
      <Field label="How did they find you?" help="Ask them. Metrics then shows what brings you customers.">{(p) => (
        <select {...p} value={value?.way ?? ""} onChange={(e) => change(e.target.value ? { way: e.target.value as FoundWay, network: null, post: null } : null)}>
          <option value="">Not known</option>{FOUND_KEYS.map((k) => <option key={k} value={k}>{FOUND[k]}</option>)}
        </select>
      )}</Field>
      {value?.way === "channel" && <Field label="Where?">{(p) => (
        <select {...p} required value={value.network ?? ""} onChange={(e) => change({ way: "channel", network: e.target.value || null, post: null })}>
          <option value="">Choose a network</option>{networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      )}</Field>}
      {value?.way === "channel" && value.network && (posts.length > 0 || value.postName) && <Field label="Which post?" wide>{(p) => (
        <select {...p} value={value.post ?? (value.postName ? "kept" : "")} onChange={(e) => change({ way: "channel", network: value.network, post: Number(e.target.value) || null })}>
          <option value="">Not known</option>
          {/* A post that is older than the list, was deleted here, or was never made with this app. */}
          {value.postName && !posts.some((x) => x.id === value.post) && <option value={value.post ?? "kept"}>{value.postName}</option>}
          {posts.map((x) => <option key={x.id} value={x.id}>{showLocal(x.local, { day: "numeric", month: "short" })}: {x.name}</option>)}
        </select>
      )}</Field>}
    </>
  );
}

/** What this person bought. The amount may stay empty. */
export function Purchases({ list, today, currency, busy, add, remove }: { list: Purchase[]; today: string; currency: string; busy: boolean; add: (p: { day: string; amount: number | null }) => Promise<boolean>; remove: (id: number) => void }) {
  const [form, setForm] = useState<{ day: string; amount: string } | null>(null);
  const [all, setAll] = useState(false);
  const amount = form ? readMoney(form.amount) : null;
  const sum = list.reduce((n, p) => n + (p.amount ?? 0), 0);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (form && amount !== undefined) void add({ day: form.day, amount }).then((ok) => { if (ok) setForm(null); });
  };
  const shown = all ? list : list.slice(0, 3);
  return (
    <section className="stack" aria-label="Purchases">
      {form ? (
        <form onSubmit={save}>
          <div className="form-grid">
            <Field label="Bought on">{(p) => <input {...p} type="date" required max={today} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} />}</Field>
            <Field label={`Amount in ${currency} (optional)`} error={amount === undefined ? "Write only the amount, for example 25 or 25.50." : undefined} help={amount ? showAmount(amount, currency) : "You can leave it empty."}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" maxLength={20} data-first value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
          </div>
          <div className="actions start"><Button type="submit" kind="primary" busy={busy} disabled={amount === undefined}>Save purchase</Button><Button onClick={() => setForm(null)}>Cancel</Button></div>
        </form>
      ) : <div className="actions start"><Button onClick={() => setForm({ day: today, amount: "" })}>Note a purchase</Button></div>}
      {list.length > 0 && (
        <ul className="plain-list">
          {shown.map((p) => (
            <li key={p.id} className="row"><span className="when">{day(p.day)}</span><span className="grow">{p.amount === null ? <span className="muted">No amount noted</span> : showAmount(p.amount, currency)}</span>
              <ConfirmButton busy={busy} question={`Remove the purchase of ${day(p.day)}? Do this if it was a mistake.`} confirm="Remove" onConfirm={() => remove(p.id)}>Remove</ConfirmButton></li>
          ))}
        </ul>
      )}
      {list.length > 1 && <p className="muted">{list.length} purchases{sum > 0 && `, ${showAmount(sum, currency)} together`}. {list.length > shown.length && <button type="button" className="link" onClick={() => setAll(true)}>Show all</button>}</p>}
    </section>
  );
}


/** Which posts and channels bring people who buy. */
export function Customers({ days }: { days: number }) {
  const { data, error, reload } = useLoad(() => api.get<SalesView>(`/sales?days=${days}`), [days]);
  if (!data) return <Loading error={error} />;
  const { currency } = data;
  return (
    <>
      <dl className="stats">
        <div><dt>New in your contacts</dt><dd>{data.people.toLocaleString()}</dd></div>
        <div><dt>People who bought</dt><dd>{data.bought.toLocaleString()}</dd></div>
        {data.amount !== null && <div><dt>Sales you noted</dt><dd>{showAmount(data.amount, currency)}</dd></div>}
      </dl>
      {data.rows.length > 0 && <Places data={data} />}
      {data.rows.length > 0 ? (
        <section aria-labelledby="brings">
          <h2 id="brings">Post by post</h2>
          <p className="help">Each person counts for the place where they first found you, and so does everything they buy later.{data.unknown > 0 && ` For ${data.unknown.toLocaleString()} new ${data.unknown === 1 ? "person" : "people"}, nobody has noted yet how they found you.`}</p>
          <Ranking unknown="No amount was noted" label="What brings you customers" first="They found you through" start="bought" rows={data.rows.map((r) => ({ id: r.key, head: <Place row={r} />, item: r }))}
            columns={[
              { key: "bought", name: "People who bought", value: (r) => r.bought },
              ...(data.amount !== null ? [{ key: "amount", name: "Sales", value: (r: SalesRow) => r.amount, show: (v: number) => showAmount(v, currency) }] : []),
              { key: "people", name: "New people", value: (r) => r.people },
            ]} />
        </section>
      ) : (
        <Notice title="Nothing to compare yet">
          <ol className="plain-steps">
            <li>When you get a customer, ask how they found you.</li>
            <li>Open or add this person in <Link to="/contacts">Contacts</Link> and choose the answer, if you can with the post.</li>
            <li>When they buy something, press <strong>Note a purchase</strong> there.</li>
          </ol>
          People you save from the <Link to="/inbox">Inbox</Link> get the network and the post by themselves.
        </Notice>
      )}
      <Marks key={data.sites.join()} data={data} reload={reload} />
      <Currency currency={currency} reload={reload} />
    </>
  );
}

/** The posts of one network together, next to the other ways in which people find the business. */
function Places({ data }: { data: SalesView }) {
  const [by, setBy] = useState<"bought" | "people" | "amount">("bought");
  const places = [...Map.groupBy(data.rows, (r) => r.found.networkName ?? FOUND[r.found.way])].map(([name, list]) => ({ name, people: list.reduce((a, r) => a + r.people, 0), bought: list.reduce((a, r) => a + r.bought, 0), amount: list.reduce((a, r) => a + (r.amount ?? 0), 0) })).sort((a, b) => b[by] - a[by]);
  const top = Math.max(...places.map((p) => p[by]), 0), show = (n: number, of = by) => (of === "amount" ? showAmount(n, data.currency) : n.toLocaleString());
  const money = data.amount !== null;
  return (
    <ChartCard title="What brings you customers" help="All posts of a network together, next to the other ways." table={{ head: ["", "People who bought", "New people", ...(money ? ["Sales"] : [])], rows: places.map((p) => [p.name, p.bought, p.people, ...(money ? [show(p.amount, "amount")] : [])]) }}
      actions={<Segments label="Compare by" value={by} options={[["bought", "Bought"], ["people", "New people"], ...(money ? [["amount", "Sales"] as const] : [])]} onChange={setBy} />}>
      <ul className="versus wide">{places.map((p) => <li key={p.name}><div><span className="who">{p.name}</span><b>{show(p[by])}</b><span className="track" aria-hidden><i style={{ width: `${top && p[by] ? Math.max(1, (p[by] / top) * 100) : 0}%` }} /></span></div></li>)}</ul>
    </ChartCard>
  );
}

function Place({ row: { found: f, sentLocal } }: { row: SalesRow }) {
  if (f.way !== "channel") return FOUND[f.way];
  if (!f.postName) return <>{f.networkName}<span className="muted of">Post not noted</span></>;
  return <>{f.post === null ? <span className="clamp two">{f.postName}</span> : <Link to={`/posts/${f.post}`} className="clamp two">{f.postName}</Link>}<span className="muted of">{f.networkName}{sentLocal && `, ${showLocal(sentLocal, { day: "numeric", month: "short" })}`}</span></>;
}

/** Links that a visitor counter can tell apart. */
function Marks({ data, reload }: { data: SalesView; reload: () => Promise<void> }) {
  const on = data.sites.length > 0;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(on ? data.sites.join(", ") : data.proposal);
  const [busy, run] = useAction();
  const toast = useToast();
  const save = (sites: string[], done: string) => void run(async () => { await api.put("/sales/settings", { sites }); await reload(); toast(done); });
  const example = `https://${data.sites[0] ?? "yourshop.com"}/offer?utm_source=facebook&utm_medium=social&utm_campaign=post-12`;
  return (
    <section className="card" aria-labelledby="marks">
      <h3 id="marks">See which post your website visitors come from</h3>
      {on && !open ? (
        <>
          <p>Links to <strong>{data.sites.join(", ")}</strong> get a small mark in your posts and follow-up emails.</p>
          <div className="actions start">
            <Button onClick={() => setOpen(true)}>Change the website</Button>
            <ConfirmButton tone="primary" busy={busy} question="Stop marking links? Posts that you approved already go out as you approved them." confirm="Stop marking" onConfirm={() => save([], "Links stay as you write them.")}>Stop marking links</ConfirmButton>
          </div>
        </>
      ) : (
        <>
          {!on && <p>Does your website have a visitor counter, for example Google Analytics? Then the app can add a small mark to each link to your website, and the counter shows which post somebody came from.</p>}
          <form className="row bottom" onSubmit={(e) => { e.preventDefault(); save(text.split(/[,\s]+/).filter(Boolean), "From now on, links to your website get a mark."); }}>
            <Field label="Your website" help="Several? Put a comma between them.">{(p) => <input {...p} required autoComplete="off" maxLength={600} placeholder="yourshop.com" value={text} onChange={(e) => setText(e.target.value)} />}</Field>
            <Button type="submit" kind="primary" busy={busy}>{on ? "Save" : "Mark links to it"}</Button>
            {on && <Button kind="quiet" onClick={() => setOpen(false)}>Cancel</Button>}
          </form>
        </>
      )}
      <details>
        <summary>How it works, and where to look in Google Analytics</summary>
        <ul>
          <li>A marked link looks like this: <code className="wrap">{example}</code> It opens the same page. The link gets longer, and on some networks people can see that.</li>
          <li>You see the marked link before you approve a post. Posts that you approved before stay as they are.</li>
          <li>Only links to your own website are marked. In Instagram and TikTok texts nobody can press a link, so nothing is marked there.</li>
          <li>In Google Analytics, open Reports, Acquisition, Traffic acquisition, and choose <strong>Session campaign</strong> above the table. “post-12” is the post whose page in this app has the address /posts/12. “email-3” is a follow-up email.</li>
          <li>This app cannot see the visitors of your website itself.</li>
        </ul>
      </details>
    </section>
  );
}

const nameOfCurrency = (code: string) => { try { return new Intl.DisplayNames(navigator.language, { type: "currency" }).of(code) ?? code; } catch { return code; } };

function Currency({ currency, reload }: { currency: string; reload: () => Promise<void> }) {
  const [busy, run] = useAction();
  return (
    <details className="card">
      <summary>Currency: {currency}</summary>
      <Field label="Currency of your sales" help="This changes only the sign. The app does not convert amounts that you noted already.">{(p) => (
        <select {...p} disabled={busy} value={currency} onChange={(e) => { const next = e.target.value; void run(async () => { await api.put("/sales/settings", { currency: next }); await reload(); }); }}>
          {[...new Set([...Intl.supportedValuesOf("currency"), currency])].sort().map((c) => <option key={c} value={c}>{c} {nameOfCurrency(c)}</option>)}
        </select>
      )}</Field>
    </details>
  );
}

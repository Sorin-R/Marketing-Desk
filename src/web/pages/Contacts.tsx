import { type FormEvent, useState } from "react";
import { cleanGroups, type Contact, CONTACT_SORTS, type ContactInput, type ContactPage, type LetterStatus, type Permission, PERMISSION_KEYS, PERMISSIONS, type SentLetter } from "../../shared/contacts.ts";
import type { Purchase, SourcesPage } from "../../shared/sales.ts";
import { utcToLocal } from "../../shared/time.ts";
import { api } from "../api.ts";
import { apiAddress } from "../here.ts";
import { useApp } from "../app.tsx";
import { FollowUpEmails } from "../followups.tsx";
import { RegularPeople } from "../regulars.tsx";
import { SignUpForm } from "../signup.tsx";
import { showLocal } from "../format.ts";
import { ImportDialog } from "../import.tsx";
import { go, Link, usePath, useTyped } from "../router.tsx";
import { FoundFields, Purchases } from "../sales.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";

const PAGE = 50;
const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
export const showDay = (day: string) => showLocal(`${day.slice(0, 10)}T00:00`, DAY);
export const countPeople = (n: number) => `${n.toLocaleString()} ${n === 1 ? "person" : "people"}`;
const TONE: Record<Permission, "good" | "plain" | "warn"> = { yes: "good", no: "plain", stopped: "warn" };

/** The customers, and the emails to them. What is chosen is part of the address, so that Back and bookmarks keep it. */
export function Contacts() {
  const { query } = usePath();
  const show = query.get("show") ?? "";
  const tab = (key: string, name: string) => <button type="button" aria-current={show === key ? "page" : undefined} onClick={() => go(key ? `/contacts?show=${key}` : "/contacts")}>{name}</button>;
  const [importing, setImporting] = useState(false);
  const [turn, setTurn] = useState(0);
  return (
    <>
      <div className="page-head">
        <Title help="contacts">Contacts</Title>
        {!show && <div className="actions"><Button onClick={() => setImporting(true)}>Add from a file</Button><Button kind="primary" onClick={() => openPerson("new")}>Add a person</Button></div>}
      </div>
      <nav className="tabs" aria-label="Contacts">
        {tab("", "People")}
        {tab("regulars", "Regulars")}
        {tab("emails", "Follow-up emails")}
        {tab("form", "Sign-up form")}
      </nav>
      {show === "regulars" ? <RegularPeople /> : show === "emails" ? <FollowUpEmails /> : show === "form" ? <SignUpForm /> : <People key={turn} openFile={() => setImporting(true)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={() => setTurn((n) => n + 1)} />}
    </>
  );
}

const openPerson = (id: number | "new" | null) => {
  const all = new URLSearchParams(location.search);
  if (id === null) all.delete("person"); else all.set("person", String(id));
  const text = all.toString();
  go(`/contacts${text ? `?${text}` : ""}`, { replace: id === null, stay: true });
};

function People({ openFile }: { openFile: () => void }) {
  const { query } = usePath();
  const [limit, setLimit] = useState(PAGE);
  const q = query.get("q") ?? "";
  const filter = Object.fromEntries(["q", "group", "permission"].flatMap((k) => (query.get(k) ? [[k, query.get(k)!]] : [])));
  const wanted = new URLSearchParams({ ...filter, sort: query.get("sort") ?? "new", limit: String(limit) }).toString();
  const { data, error, reload } = useLoad(() => api.get<ContactPage>(`/contacts?${wanted}`), [wanted]);

  const change = (next: Record<string, string>) => {
    const all = new URLSearchParams(query);
    for (const [k, v] of Object.entries(next)) if (v) all.set(k, v); else all.delete(k);
    setLimit(PAGE);
    const text = all.toString();
    if (text !== query.toString()) go(`/contacts${text ? `?${text}` : ""}`, { replace: true, stay: true });
  };
  const [typed, setTyped] = useTyped(q, (text) => change({ q: text }));
  if (!data) return <Loading error={error} />;
  const filtered = Object.keys(filter).length > 0;
  const clear = () => { setTyped(""); change({ q: "", group: "", permission: "" }); };
  const person = query.get("person");
  const dialog = person && <PersonDialog key={person} id={person === "new" ? null : Number(person)} groups={data.groups.map((g) => g.name)} onClose={() => openPerson(null)} onChange={() => void reload()} />;

  if (!data.counts.all && !filtered) {
    return (
      <>
        <section className="card" aria-labelledby="first">
          <h2 id="first">Your customers in one place</h2>
          <ol className="plain-steps">
            <li>Add people by hand, from a file, or from the <Link to="/inbox">Inbox</Link> with one click.</li>
            <li>The app remembers who agreed to get emails. It never writes to anybody else.</li>
            <li>Then set up a welcome email, or one for customers who have not come for a while. Nothing goes out without your yes.</li>
          </ol>
          <div className="actions start"><Button kind="primary" onClick={() => openPerson("new")}>Add a person</Button><Button onClick={openFile}>Add from a file</Button></div>
          <p className="help">Everything stays in this app. Your AI never gets the names or addresses.</p>
        </section>
        {dialog}
      </>
    );
  }
  return (
    <>
      <form role="search" className="card filters open" onSubmit={(e) => { e.preventDefault(); change({ q: typed.trim() }); }}>
        <div className="search"><Field label="Search">{(p) => <input {...p} type="search" placeholder="Name, address, phone or note" value={typed} onChange={(e) => setTyped(e.target.value)} />}</Field></div>
        <div><Field label="Emails">{(p) => <select {...p} value={query.get("permission") ?? ""} onChange={(e) => change({ permission: e.target.value })}><option value="">Everybody</option>{PERMISSION_KEYS.map((k) => <option key={k} value={k}>{PERMISSIONS[k]} ({data.counts[k]})</option>)}</select>}</Field></div>
        <div><Field label="Group">{(p) => <select {...p} value={data.groups.find((g) => g.name.toLowerCase() === query.get("group")?.toLowerCase())?.name ?? ""} onChange={(e) => change({ group: e.target.value })}><option value="">All groups</option>{data.groups.map((g) => <option key={g.name} value={g.name}>{g.name} ({g.count})</option>)}</select>}</Field></div>
      </form>
      <div className="row between">
        <div className="row"><p className="muted" role="status">{countPeople(data.total)}</p>{filtered && <button type="button" className="link" onClick={clear}>Clear the filters</button>}</div>
        <select className="order" aria-label="Order" value={query.get("sort") ?? "new"} onChange={(e) => change({ sort: e.target.value === "new" ? "" : e.target.value })}>{Object.entries(CONTACT_SORTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>
      </div>
      {!data.total ? <Notice title="Nobody fits">Change a filter, or <button type="button" className="link" onClick={clear}>clear them all</button>.</Notice> : (
        <ul className="list people">{data.contacts.map((c) => <PersonRow key={c.id} c={c} />)}</ul>
      )}
      {data.total > data.contacts.length && <div className="actions start"><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button><span className="muted">{data.contacts.length} of {data.total.toLocaleString()}</span></div>}
      {data.total > 0 && <GroupTool key={wanted} total={data.total} filter={filter} groups={data.groups.map((g) => g.name)} onChange={() => void reload()} />}
      <p className="help"><a href={apiAddress("/contacts/export")} download>Download all contacts</a> as a file for Excel or Google Sheets.</p>
      {dialog}
    </>
  );
}

function PersonRow({ c }: { c: Contact }) {
  const reach = [c.email, c.phone].filter(Boolean).join(" · ") || (c.handle ? `${c.handle} on ${c.networkName}` : "");
  return (
    <li>
      <Link to={`/contacts?${new URLSearchParams([...[...new URLSearchParams(location.search)].filter(([k]) => k !== "person"), ["person", String(c.id)]])}`} onClick={(e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); openPerson(c.id); } }}>
        <span className="who"><strong>{c.name || c.email || c.phone}</strong>{reach && reach !== (c.name || c.email || c.phone) && <span className="muted">{reach}</span>}</span>
        <span className="chips">{c.groups.slice(0, 3).map((g) => <span key={g} className="chip">{g}</span>)}{c.groups.length > 3 && <span className="muted">+{c.groups.length - 3}</span>}</span>
        <span className="muted last">{c.lastOrder && `Bought ${showDay(c.lastOrder)}`}</span>
        <Badge tone={TONE[c.permission]}>{PERMISSIONS[c.permission]}</Badge>
      </Link>
    </li>
  );
}

/** Puts everybody who is shown into a group, or takes them out of it. */
function GroupTool({ total, filter, groups, onChange }: { total: number; filter: Record<string, string>; groups: string[]; onChange: () => void }) {
  const [name, setName] = useState("");
  const [busy, run] = useAction();
  const toast = useToast();
  const change = (add: boolean) => void run(async () => {
    const { count } = await api.post<{ count: number }>("/contacts/group", { filter, name, add });
    toast(add ? `${countPeople(count)} in the group “${name.trim()}”.` : `Nobody of them is in “${name.trim()}” any more.`);
    setName("");
    onChange();
  });
  return (
    <details className="card">
      <summary>Put {total === 1 ? "this person" : `these ${countPeople(total)}`} into a group</summary>
      <form className="row" onSubmit={(e) => { e.preventDefault(); change(true); }}>
        <Field label="Group" help="A new name makes a new group. An email can go to one group only.">{(p) => <><input {...p} list="group-names" required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /><datalist id="group-names">{groups.map((g) => <option key={g} value={g} />)}</datalist></>}</Field>
        <Button type="submit" kind="primary" busy={busy} disabled={!name.trim()}>Put in</Button>
        <Button busy={busy} disabled={!groups.some((g) => g.toLowerCase() === name.trim().toLowerCase())} onClick={() => change(false)}>Take out</Button>
      </form>
    </details>
  );
}

const LETTER: Record<LetterStatus, ["good" | "warn" | "bad" | "info" | "plain", string]> = {
  waiting: ["info", "Waiting to go out"], sending: ["info", "Going out"], sent: ["good", "Sent"], failed: ["bad", "Not sent"], unknown: ["warn", "Perhaps sent"], optedout: ["plain", "Not sent, wants no emails"], cancelled: ["plain", "Stopped"], skipped: ["plain", "Left out"],
};
const EMPTY: ContactInput = { name: "", greeting: "", email: "", phone: "", note: "", groups: [], agreed: false, how: "", lastOrder: null, found: null };
type Whole = { contact: Contact; letters: SentLetter[]; purchases: Purchase[] };

function PersonDialog({ id, groups, onClose, onChange }: { id: number | null; groups: string[]; onClose: () => void; onChange: () => void }) {
  const { data, error, set } = useLoad(async () => (id === null ? null : api.get<Whole>(`/contacts/${id}`)), [id]);
  if (id !== null && !data) return <Dialog title="Contact" onClose={onClose}><Loading error={error} /></Dialog>;
  return <Person whole={data} groups={groups} onClose={onClose} onChange={onChange} set={set} />;
}

function Person({ whole, groups, onClose, onChange, set }: { whole: Whole | null; groups: string[]; onClose: () => void; onChange: () => void; set: (w: Whole) => void }) {
  const { settings } = useApp();
  const c = whole?.contact ?? null;
  const today = utcToLocal(Date.now(), settings.timezone).slice(0, 10);
  const [f, setF] = useState<ContactInput>(() => (c ? { name: c.name, greeting: c.greeting, email: c.email, phone: c.phone, note: c.note, groups: c.groups, agreed: c.agreed, how: c.how, lastOrder: c.lastOrder, found: c.found } : EMPTY));
  const { data: sources } = useLoad(() => api.get<SourcesPage>("/sales/sources"), []);
  const [names, setNames] = useState(f.groups.join(", "));
  const [busy, run] = useAction();
  const toast = useToast();
  const change = (next: Partial<ContactInput>) => setF((old) => ({ ...old, ...next }));
  const mine = cleanGroups(names.split(","));
  const others = groups.filter((g) => !mine.some((m) => m.toLowerCase() === g.toLowerCase()));
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const body = { ...f, groups: mine, agreed: f.agreed && !!f.email.trim(), lastOrder: f.lastOrder || null };
      await (c ? api.put(`/contacts/${c.id}`, body) : api.post("/contacts", body));
      toast("Saved.");
      onChange();
      onClose();
    });
  };
  const act = (path: string, body: unknown, done: string) => void run(async () => { set(await api.post<Whole>(`/contacts/${c!.id}/${path}`, body)); toast(done); onChange(); });
  /** The day of the last purchase follows, also in the form, so that Save does not bring back the old one. */
  const purchase = (work: Promise<Whole>, done: string) => run(async () => { const next = await work; set(next); change({ lastOrder: next.contact.lastOrder }); toast(done); onChange(); });
  const newAddress = !!c?.agreed && f.agreed && !!f.email.trim() && f.email.trim().toLowerCase() !== c.email;
  return (
    <Dialog title={c ? c.name || c.email || c.phone : "Add a person"} onClose={onClose} wide>
      {c && (
        <div className="stack">
          <div className="row"><Badge tone={TONE[c.permission]}>{PERMISSIONS[c.permission]}</Badge>
            <span className="muted">{c.permission === "yes" ? `Agreed ${showDay(c.agreedLocal!)}: ${c.how}` : c.permission === "stopped" ? "This person asked for no more emails. The app does not write to them." : c.email ? "The app does not write to this person." : "There is no email address yet."}</span>
          </div>
          {c.handle && <p className="muted">From {c.networkName}: {c.handle}</p>}
          <div className="actions start">
            {c.email && c.permission !== "stopped" && <ConfirmButton kind="quiet" tone="primary" busy={busy} question={`Never send an email to ${c.email} again? This also counts for your email tools, and it stays when you add this person from a file once more.`} confirm="No more emails" onConfirm={() => act("email", { on: false }, "This person gets no more emails.")}>Wants no more emails</ConfirmButton>}
            {c.permission === "stopped" && <ConfirmButton kind="quiet" tone="primary" busy={busy} question={`Allow emails to ${c.email} again? Do this only if they asked for it.`} confirm="Allow again" onConfirm={() => act("email", { on: true }, "Emails are allowed again.")}>Allow emails again</ConfirmButton>}
          </div>
          {sources && <Purchases list={whole!.purchases} today={today} currency={sources.currency} busy={busy} add={(p) => purchase(api.post<Whole>(`/contacts/${c.id}/purchases`, p), "Purchase saved.")} remove={(p) => void purchase(api.delete<Whole>(`/contacts/${c.id}/purchases/${p}`), "Purchase removed.")} />}
        </div>
      )}
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Name">{(p) => <input {...p} autoComplete="off" maxLength={200} value={f.name} onChange={(e) => change({ name: e.target.value })} />}</Field>
          <Field label="Name for the greeting" help="For “Hello Ana”. Empty: the whole name.">{(p) => <input {...p} autoComplete="off" maxLength={100} value={f.greeting} onChange={(e) => change({ greeting: e.target.value })} />}</Field>
          <Field label="Email address">{(p) => <input {...p} type="email" autoComplete="off" value={f.email} onChange={(e) => change({ email: e.target.value })} />}</Field>
          <Field label="Phone number">{(p) => <input {...p} type="tel" autoComplete="off" maxLength={60} value={f.phone} onChange={(e) => change({ phone: e.target.value })} />}</Field>
          <div className="wide">
            <label className="choice"><input type="checkbox" checked={f.agreed && !!f.email.trim()} disabled={!f.email.trim()} onChange={(e) => change({ agreed: e.target.checked })} /> <span>This person agreed to get emails from me<span className="help">{f.email.trim() ? "Tick this only if it is true. Without it, the app never writes to them." : "Enter an email address first."}</span></span></label>
            {f.agreed && f.email.trim() && <Field label="How did they agree?" help={newAddress ? "The address is new. Say how they agreed to emails at this address." : "You may have to prove it one day."}>{(p) => <input {...p} required maxLength={300} placeholder="Signed up in the shop" value={f.how} onChange={(e) => change({ how: e.target.value })} />}</Field>}
          </div>
          <Field label="Groups" help="Separate them with commas.">{(p) => <input {...p} autoComplete="off" placeholder="Regular customers" value={names} onChange={(e) => setNames(e.target.value)} />}</Field>
          <Field label="Last purchase">{(p) => <input {...p} type="date" min={whole?.purchases[0]?.day} max={today} value={f.lastOrder ?? ""} onChange={(e) => change({ lastOrder: e.target.value || null })} />}</Field>
          {others.length > 0 && <p className="chips wide">{others.slice(0, 12).map((g) => <button key={g} type="button" className="chip add" onClick={() => setNames([...mine, g].join(", "))}><span className="sr">Put into the group </span>+ {g}</button>)}</p>}
          {sources && <FoundFields value={f.found ?? null} sources={sources} change={(found) => change({ found })} />}
          <Field label="Note" wide>{(p) => <textarea {...p} rows={3} maxLength={5000} value={f.note} onChange={(e) => change({ note: e.target.value })} />}</Field>
        </div>
        {whole && whole.letters.length > 0 && (
          <section aria-labelledby="letters">
            <h3 id="letters">Emails to this person</h3>
            <ul className="plain-list">{whole.letters.map((l) => <li key={l.id} className="row"><span className="when">{showLocal(l.local)}</span><span className="grow">{l.subject}</span><Badge tone={LETTER[l.status][0]}>{LETTER[l.status][1]}</Badge>{l.error && l.status !== "sent" && <span className="full muted">{l.error}</span>}</li>)}</ul>
          </section>
        )}
        <div className={c ? "row between" : "actions"}>
          {c && <ConfirmButton busy={busy} question={`Delete ${c.name || c.email || "this person"} from your contacts? This cannot be undone.${c.permission === "stopped" ? " The app still remembers that this address wants no emails." : ""}`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/contacts/${c.id}`); toast("Deleted."); onChange(); onClose(); })}>Delete</ConfirmButton>}
          <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
        </div>
      </form>
    </Dialog>
  );
}

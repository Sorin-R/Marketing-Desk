import { type FormEvent, useEffect, useState } from "react";
import { AT_ONCE, firstLetter, type FollowUp, type FollowUpPage, LETTER_KINDS, type LetterKind, type LetterInput, SUBJECT_LENGTH, type WrittenLetter } from "../shared/contacts.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { showLocal, showMoney } from "./format.ts";
import { countPeople, showDay } from "./pages/Contacts.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const ABOUT: Record<LetterKind, string> = {
  welcome: "Says hello to everybody who joined your list.",
  winback: "For customers who have not bought anything for some time.",
  once: "News or an offer, one time, to one group or to everybody.",
};
const KINDS = Object.keys(LETTER_KINDS) as LetterKind[];
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
/** For whom, in one line. */
function meant(f: LetterInput): string {
  const who = f.group ? `The group “${f.group}”` : "Everybody who agreed to emails";
  if (f.kind === "welcome") return `${who}, ${f.days ? `${days(f.days)} after they joined` : "as soon as they join"}`;
  return f.kind === "winback" ? `${who}, ${days(f.days)} after their last purchase` : who;
}

export function FollowUpEmails() {
  const { settings } = useApp();
  const { data, error, reload, set } = useLoad(() => api.get<FollowUpPage>("/followups"), []);
  const [editing, setEditing] = useState<FollowUp | LetterKind | null>(null);
  const moving = !!data?.followups.some((f) => f.counts.waiting > 0);
  useEffect(() => {
    const timer = setInterval(() => void reload(), moving ? 2_500 : 60_000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  if (!data) return <Loading error={error} />;
  const ready = data.accountId !== null;
  return (
    <>
      {!ready && <Notice kind="warn" title="Connect your email account first">You can write and save emails now. To send them, the app needs the mail account of your business. <Link to="/channels">Open Channels</Link> and connect <strong>Email</strong>.</Notice>}
      {data.problem && moving && <Notice kind="bad" title="Your emails are held up">{data.problem} The app tries again by itself.</Notice>}
      {settings.paused && moving && <Notice kind="warn" title="Publishing is stopped">Emails wait too, until you press Start again at the top.</Notice>}
      {data.followups.length > 0 && <ul className="post-list">{data.followups.map((f) => <EmailCard key={f.id} f={f} ready={ready} set={set} reload={reload} edit={() => setEditing(f)} />)}</ul>}
      <section aria-labelledby="new-email">
        <h2 id="new-email">{data.followups.length ? "Another email" : "Choose your first email"}</h2>
        <div className="cards">{KINDS.map((k) => <article key={k} className="card connector"><h3>{LETTER_KINDS[k]}</h3><p className="muted">{ABOUT[k]}</p><Button kind={data.followups.length ? "normal" : "primary"} onClick={() => setEditing(k)}>Write it</Button></article>)}</div>
        <p className="help">{countPeople(data.allowed)} in your contacts may get emails. You see each email and who gets it before it goes out, unless you allow one to go by itself.</p>
      </section>
      <Rules key={`${data.accountId} ${data.daily}`} data={data} set={set} />
      {editing && <Editor of={editing} data={data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </>
  );
}

function EmailCard({ f, ready, set, reload, edit }: { f: FollowUp; ready: boolean; set: (p: FollowUpPage) => void; reload: () => Promise<void>; edit: () => void }) {
  const { settings } = useApp();
  const [busy, run] = useAction();
  const [all, setAll] = useState(false);
  const toast = useToast();
  const once = f.kind === "once";
  const put = (path: string, body: unknown, done?: string) => void run(async () => { set(await api.post<FollowUpPage>(`/followups/${f.id}/${path}`, body)); if (done) toast(done); });
  // Something may have changed since the list was loaded. Then the owner sees the new list before trying again.
  const send = () => void run(async () => { const { count } = await api.post<{ count: number }>(`/followups/${f.id}/send`, { check: f.check }); toast(`On the way to ${countPeople(count)}.`); }).finally(() => void reload());
  const shown = all ? f.due : f.due.slice(0, 5);
  const { sent, waiting, failed, stopped } = f.counts;
  const past = [sent && `${sent.toLocaleString()} sent`, failed && `${failed.toLocaleString()} not sent`, stopped && `${stopped.toLocaleString()} left out, because they want no emails`].filter(Boolean).join(", ");
  return (
    <li className="post-card">
      <div className="stack">
        <div className="row"><strong>{LETTER_KINDS[f.kind]}</strong>
          {once ? <Badge tone={f.sentLocal ? "good" : "plain"}>{f.sentLocal ? "Sent" : "Draft"}</Badge> : <Badge tone={f.on ? "good" : "plain"}>{f.on ? "On" : "Off"}</Badge>}
          {f.auto && <Badge tone="info">Goes out by itself</Badge>}
          <span className="muted">{f.sentLocal ? showLocal(f.sentLocal) : ""}</span>
        </div>
        <div><h2>{f.subject}</h2><p className="muted">{meant(f)}</p></div>
        {f.dueTotal > 0 ? (
          <section className="due" aria-label="Waiting for your yes">
            <p><strong>{once ? `This goes to ${countPeople(f.dueTotal)}.` : `${countPeople(f.dueTotal)} should get it now.`}</strong> {f.auto && f.dueTotal > AT_ONCE && "That is unusually many, so the app asks you first."}</p>
            <ul className="plain-list">
              {shown.map((p) => <li key={p.id} className="row"><span className="grow">{p.name || p.email} {p.name && <span className="muted">{p.email}</span>}</span>{p.day && <span className="muted">{f.kind === "welcome" ? "Joined" : "Bought"} {showDay(p.day)}</span>}<button type="button" className="link" disabled={busy} onClick={() => put("skip", { contact: p.id })}>Leave out<span className="sr"> {p.name || p.email}</span></button></li>)}
            </ul>
            {f.dueTotal > shown.length && (f.due.length > shown.length ? <button type="button" className="link" onClick={() => setAll(true)}>Show {f.dueTotal > f.due.length ? `the first ${f.due.length}` : `all ${f.dueTotal}`}</button> : <p className="muted">And {(f.dueTotal - f.due.length).toLocaleString()} more.</p>)}
            <Letter marked={f.marked} letter={f.example} title={`What ${f.due[0]!.name || f.due[0]!.email} gets`} />
          </section>
        ) : (
          <>
            {waiting === 0 && !f.sentLocal && <p className="muted">{once ? "Nobody can get this yet. Add people who agreed to emails, or choose another group." : !f.on ? "It is switched off, so nobody gets it." : `Nobody is due right now. ${f.auto ? "It goes out by itself between 8:00 and 20:00." : "The app tells you on the page Home when somebody is."}`}</p>}
            <details><summary>Read the email</summary><Letter marked={f.marked} letter={{ subject: f.subject, text: f.text }} /></details>
          </>
        )}
        {waiting > 0 && <div className="row between" role="status"><span>{!settings.paused && <span className="spinner" aria-hidden />} {countPeople(waiting)} still waiting for it</span><Button busy={busy} onClick={() => void run(async () => { const { count } = await api.post<{ count: number }>(`/followups/${f.id}/stop`); toast(`Stopped. ${countPeople(count)} did not get it.`); await reload(); })}>Stop sending</Button></div>}
        {past && <p className="muted">{past}</p>}
        {f.failed.length > 0 && <details><summary>Who did not get it</summary><ul className="plain-list">{f.failed.map((x, i) => <li key={i}>{x.name || x.address} {x.name && <span className="muted">{x.address}</span>}<p className="muted">{x.error}</p></li>)}</ul></details>}
        <div className="actions start" role="group" aria-label={`Actions for ${f.subject}`}>
          {f.dueTotal > 0 && <ConfirmButton kind="primary" tone="primary" busy={busy} disabled={!ready} question={`Send “${f.example.subject}” to ${countPeople(f.dueTotal)}? An email cannot be taken back.`} confirm={`Send to ${countPeople(f.dueTotal)}`} onConfirm={send}>Send to {countPeople(f.dueTotal)}</ConfirmButton>}
          {!f.sentLocal && <Button onClick={edit}>Edit</Button>}
          <Button kind="quiet" busy={busy} disabled={!ready} onClick={() => void run(async () => { const { to } = await api.post<{ to: string }>(`/followups/${f.id}/test`); toast(`A test is on its way to ${to}.`); })}>Send a test to me</Button>
          {!once && f.on && (f.auto ? <Button kind="quiet" busy={busy} onClick={() => put("auto", { on: false, check: "" }, "The app asks you again before it sends.")}>Ask me again each time</Button>
            : <ConfirmButton tone="primary" busy={busy} disabled={!ready} question={`From now on the app sends exactly this text by itself, between 8:00 and 20:00, to everybody who is due.${!f.dueTotal ? "" : f.dueTotal > AT_ONCE ? ` The ${countPeople(f.dueTotal)} on the list are many at once, so they still need your yes.` : ` The first are the ${countPeople(f.dueTotal)} on the list.`} If more than ${AT_ONCE} people are due at once, or if you change the text, it asks you again.`} confirm="Send by itself" onConfirm={() => put("auto", { on: true, check: f.check }, "It goes out by itself now.")}>Send without asking me</ConfirmButton>)}
          {!once && <Button kind="quiet" busy={busy} onClick={() => put("on", { on: !f.on }, f.on ? "Switched off." : "Switched on.")}>{f.on ? "Switch off" : "Switch on"}</Button>}
          <ConfirmButton busy={busy} question={`Delete “${f.subject}”? ${waiting ? `${countPeople(waiting)} still waiting for it will not get it. ` : ""}Emails that went out already are not affected.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/followups/${f.id}`); toast("Deleted."); await reload(); })}>Delete</ConfirmButton>
        </div>
      </div>
    </li>
  );
}

const Letter = ({ letter, title, marked }: { letter: { subject: string; text: string }; title?: string; marked: boolean }) => (
  <div className="letter">{title && <p className="muted">{title}:</p>}<p><strong>{letter.subject}</strong></p><p className="post-text">{letter.text}</p><p className="help">The app adds your postal address and how to stop the emails.{marked && " The link to your website gets a mark, so that your visitor counter knows who came from this email."}</p></div>
);

function Editor({ of, data, onClose, onSaved }: { of: FollowUp | LetterKind; data: FollowUpPage; onClose: () => void; onSaved: () => void }) {
  const old = typeof of === "string" ? null : of;
  const kind = typeof of === "string" ? of : of.kind;
  const [f, setF] = useState<LetterInput>(() => (old ? { kind, subject: old.subject, text: old.text, group: old.group, days: old.days } : { kind, ...firstLetter(kind, data.business), group: null, days: kind === "winback" ? 60 : 0 }));
  const [wish, setWish] = useState("");
  const [written, setWritten] = useState<WrittenLetter | null>(null);
  const [writing, write] = useAction();
  const [busy, run] = useAction();
  const toast = useToast();
  const change = (next: Partial<LetterInput>) => setF((x) => ({ ...x, ...next }));
  // The AI improves what the owner wrote. The words that the app put there are not worth keeping.
  const begun = f.subject !== firstLetter(kind, data.business).subject || f.text !== firstLetter(kind, data.business).text;
  const ask = () => void write(async () => {
    const l = await api.post<WrittenLetter>("/followups/write", { kind, days: f.days, wish: [f.group && `It goes to the group “${f.group}”.`, wish].filter(Boolean).join(" "), ...(begun && { current: { subject: f.subject, text: f.text } }) });
    setWritten(l);
    change({ subject: l.subject, text: l.text });
  });
  const unproven = written?.verify.filter((v) => `${f.subject}\n${f.text}`.includes(v)) ?? [];
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await (old ? api.put(`/followups/${old.id}`, f) : api.post("/followups", f)); toast(kind === "once" ? "Saved. Nothing is sent yet." : "Saved. The app asks you before it sends."); onSaved(); });
  };
  const groups = data.groups.some((g) => g.name.toLowerCase() === f.group?.toLowerCase()) || !f.group ? data.groups : [...data.groups, { name: f.group, count: 0 }];
  return (
    <Dialog title={LETTER_KINDS[kind]} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Who gets it?" help="Only people who agreed to emails.">{(p) => <select {...p} value={groups.find((g) => g.name.toLowerCase() === f.group?.toLowerCase())?.name ?? ""} onChange={(e) => change({ group: e.target.value || null })}><option value="">Everybody ({data.allowed})</option>{groups.map((g) => <option key={g.name} value={g.name}>{g.name} ({g.count})</option>)}</select>}</Field>
          {kind === "welcome" && <Field label="Days after they joined" help="0 means at once.">{(p) => <input {...p} type="number" min={0} max={1000} required value={f.days} onChange={(e) => change({ days: Number(e.target.value) })} />}</Field>}
          {kind === "winback" && <Field label="Days after the last purchase" help="Each person gets it once, and again only after another purchase.">{(p) => <input {...p} type="number" min={7} max={1000} required value={f.days} onChange={(e) => change({ days: Number(e.target.value) })} />}</Field>}
        </div>
        {data.hasAi ? (
          <div className="assist stack">
            <Field label="Let your AI write it" help="It knows your business profile. It never sees names or addresses. It costs a little at your AI provider.">{(p) => <textarea {...p} rows={2} maxLength={2500} placeholder={kind === "once" ? "We are open on Sundays from January" : "Say something about our fresh bread"} value={wish} onChange={(e) => setWish(e.target.value)} />}</Field>
            <div className="row"><Button busy={writing} disabled={kind === "once" && !wish.trim() && !begun} onClick={ask}>{begun ? "Write it again" : "Write it for me"}</Button>{written?.cost ? <span className="muted">This cost {showMoney(written.cost)}.</span> : null}</div>
          </div>
        ) : <p className="muted">An AI can write this for you. <Link to="/settings">Add an AI model</Link></p>}
        <Field label="Subject">{(p) => <input {...p} required maxLength={SUBJECT_LENGTH} value={f.subject} disabled={writing} onChange={(e) => change({ subject: e.target.value })} />}</Field>
        <Field label="Email" help={<>The app puts the name of each person where <code>{"{{name}}"}</code> stands. Below the email it adds your postal address and how to stop the emails.</>}>{(p) => <textarea {...p} required rows={10} value={f.text} disabled={writing} onChange={(e) => change({ text: e.target.value })} />}</Field>
        {unproven.length > 0 && <Notice kind="warn" title={`Check this first: ${unproven.join(", ")}`}>Your AI wrote it, but it stands neither in your business profile nor in your wish.</Notice>}
        {old?.auto && <Notice>If you change this, the app asks you again before it sends.</Notice>}
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={writing}>Save</Button></div>
      </form>
    </Dialog>
  );
}

function Rules({ data, set }: { data: FollowUpPage; set: (p: FollowUpPage) => void }) {
  const [busy, run] = useAction();
  const [daily, setDaily] = useState(String(data.daily));
  const toast = useToast();
  const save = (change: { accountId?: number; daily?: number }) => void run(async () => { set(await api.put<FollowUpPage>("/followups/settings", change)); toast("Saved."); });
  return (
    <details className="card">
      <summary>Mail account, daily limit, and how people stop the emails</summary>
      {data.accounts.length > 1 && <Field label="Send from">{(p) => <select {...p} disabled={busy} value={data.accountId ?? ""} onChange={(e) => save({ accountId: Number(e.target.value) })}>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.address}</option>)}</select>}</Field>}
      {data.accounts.length === 1 && <p>Your emails come from <strong>{data.accounts[0]!.address}</strong>.</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); save({ daily: Number(daily) }); }}>
        <Field label="Emails a day, at most" help={`${data.sentToday.toLocaleString()} in the last 24 hours. Many mail accounts allow only some hundred a day.`}>{(p) => <input {...p} type="number" min={1} max={50000} required value={daily} onChange={(e) => setDaily(e.target.value)} />}</Field>
        <Button type="submit" busy={busy} disabled={Number(daily) === data.daily}>Save</Button>
      </form>
      <p>{data.stop === "link" ? "Every email has a link to stop. Who presses it gets no more emails from this app." : <>Every email says: to stop, reply with “unsubscribe”. When you get such a reply, open the person in <Link to="/contacts">your contacts</Link> and press <strong>Wants no more emails</strong>. You can also enter the address in <Link to="/settings?tab=email">Settings, No more email</Link>.</>}</p>
    </details>
  );
}

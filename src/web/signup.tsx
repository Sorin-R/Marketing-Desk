/** The newsletter form for the website, with an email in which people confirm. On the page Contacts. */
import { useEffect, useState } from "react";
import { FORM_WORDS, type FormInput, type FormWord, LINK_DAYS, type SignUpView, WORD_LENGTH, type WrittenForm } from "../shared/signup.ts";
import { GROUP_LENGTH } from "../shared/contacts.ts";
import { api } from "./api.ts";
import { apiAddress } from "./here.ts";
import { showMoney } from "./format.ts";
import { Link } from "./router.tsx";
import { Badge, Button, copyText, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const NAMES: Record<FormWord, string> = {
  heading: "Heading", text: "Below the heading", emailLabel: "Field for the email address", nameLabel: "Field for the name", consent: "What people agree to", privacyLabel: "Link to your privacy page", button: "Button",
  thanksHeading: "Heading after sending", thanksText: "Text after sending", subject: "Subject", letter: "Text before the link", letterFoot: "Small text below the link",
  confirmHeading: "Heading of the last page", confirmButton: "Button of the last page", doneHeading: "Heading when it is done", doneText: "Text when it is done", oldText: "When the link is too old", wrongText: "When the address is wrong",
};
const PARTS: [title: string, words: FormWord[]][] = [
  ["The form", ["heading", "text", "consent", "button"]],
  ["The email in which people confirm", ["subject", "letter", "letterFoot"]],
  ["All other words", FORM_WORDS.filter((w) => !["heading", "text", "consent", "button", "subject", "letter", "letterFoot"].includes(w))],
];
const people = (n: number) => (n === 1 ? "One person" : `${n.toLocaleString()} people`);

export function SignUpForm() {
  const { data: v, error, reload, set } = useLoad(() => api.get<SignUpView>("/signup"), []);
  const [editing, setEditing] = useState(false);
  const [busy, run] = useAction();
  const toast = useToast();
  useEffect(() => {
    const timer = setInterval(() => void reload(), 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!v) return <Loading error={error} />;
  const copy = (text: string, done: string) => void run(async () => { await copyText(text); toast(done); });
  const turn = (on: boolean) => void run(async () => { set(await api.put<SignUpView>("/signup/on", { on })); toast(on ? "The form is open." : "The form is closed. Links in emails that are sent already still work."); });
  return (
    <>
      <p className="muted">A form with which people sign up for your emails. They get an email first and confirm there. Only then they are in your contacts.</p>
      {!v.online && <Notice title="This part needs your server">People open the form over the internet, so it works only in the app on your server. You can write and look at it here already.</Notice>}
      {!v.hasMail && <Notice kind="warn" title="Connect your email account first">The app sends the email in which people confirm. <Link to="/channels">Open Channels</Link> and connect <strong>Email</strong>.</Notice>}
      {v.problem && <Notice kind="bad" title="Something holds up the emails">{v.problem}</Notice>}
      <section className="card" aria-labelledby="form-head">
        <div className="stack">
          <div className="row"><h2 id="form-head">{v.form.words.heading}</h2><Badge tone={v.on && v.online ? "good" : "plain"}>{v.on && v.online ? "Open" : "Closed"}</Badge></div>
          <p>{v.form.words.text}</p>
          <p className="muted">New people go into {v.form.group ? <>the group “{v.form.group}”</> : "your contacts, without a group"}. If your welcome email is switched on, they get it by itself.</p>
          {!v.form.privacy && <p className="help">Most countries want a link to your privacy page next to such a form. You can add it under “Change the form”.</p>}
          <div className="actions start">
            {v.on ? <Button busy={busy} onClick={() => turn(false)}>Close the form</Button> : <Button kind="primary" busy={busy} disabled={!v.online || !v.hasMail} onClick={() => turn(true)}>Open the form</Button>}
            <Button onClick={() => setEditing(true)}>Change the form</Button>
            <a className="button quiet" href={apiAddress("/signup/preview")} target="_blank" rel="noreferrer">See how it looks</a>
          </div>
        </div>
      </section>
      {v.on && v.link && v.code && (
        <section aria-labelledby="form-use">
          <h2 id="form-use">Show it to people</h2>
          <ul className="ideas-rows">
            <li className="card"><div className="stack"><h3>As a link</h3><p className="muted">For your profiles, posts and a QR code in the shop.</p><p className="help address">{v.link}</p><div className="actions start"><Button onClick={() => copy(v.link!, "The link is copied.")}>Copy the link</Button><a className="button quiet" href={v.link} target="_blank" rel="noreferrer">Open it</a></div></div></li>
            <li className="card"><div className="stack"><h3>On your website</h3><p className="muted">Put this code where the form should stand. In WordPress it goes into a block called “Custom HTML”.</p><p className="help address">{v.code}</p><div className="actions start"><Button onClick={() => copy(v.code!, "The code is copied.")}>Copy the code</Button></div></div></li>
          </ul>
        </section>
      )}
      {(v.confirmed > 0 || v.waiting > 0 || v.failed > 0 || v.on) && (
        <dl className="stats">
          <div><dt>Signed up in the last 90 days</dt><dd>{v.confirmed.toLocaleString()}</dd></div>
          <div><dt>Have not confirmed yet</dt><dd>{v.waiting.toLocaleString()}</dd></div>
        </dl>
      )}
      {v.failed > 0 && <p className="help">{people(v.failed)} could not be reached, most likely because the address was wrong.</p>}
      <p className="help">Whoever does not confirm within {LINK_DAYS} days is deleted. With each person, the app keeps what they agreed to and when. It does not keep internet addresses.</p>
      {editing && <Editor v={v} onClose={() => setEditing(false)} onSaved={(next) => { set(next); setEditing(false); toast("Saved."); }} />}
    </>
  );
}

function Editor({ v, onClose, onSaved }: { v: SignUpView; onClose: () => void; onSaved: (v: SignUpView) => void }) {
  const [form, setForm] = useState<FormInput>(v.form);
  const [language, setLanguage] = useState(v.languages[0] ?? "English");
  const [made, setMade] = useState<WrittenForm | null>(null);
  const [busy, run] = useAction();
  const [writing, write] = useAction();
  const word = (w: FormWord, value: string) => setForm((f) => ({ ...f, words: { ...f.words, [w]: value } }));
  const ask = () => void write(async () => {
    const next = await api.post<WrittenForm>("/signup/write", { language });
    setMade(next);
    setForm((f) => ({ ...f, words: next.words, lang: next.lang }));
  });
  const all = Object.values(form.words).join("\n"), check = (made?.verify ?? []).filter((x) => all.includes(x));
  return (
    <Dialog title="Change the form" wide onClose={onClose}>
      <form className="stack form-words" onSubmit={(e) => { e.preventDefault(); void run(async () => onSaved(await api.put<SignUpView>("/signup", form))); }}>
        {v.hasAi && (
          <div className="row note-form">
            <Field label="Let your AI write all words in">{(p) => <><input {...p} list="form-languages" value={language} maxLength={60} onChange={(e) => setLanguage(e.target.value)} /><datalist id="form-languages">{v.languages.map((l) => <option key={l} value={l} />)}</datalist></>}</Field>
            <Button type="button" busy={writing} disabled={busy || language.trim().length < 2} onClick={ask}>Write them</Button>
            <span className="help">{made?.cost ? `It cost about ${showMoney(made.cost)}.` : "It costs a little."}</span>
          </div>
        )}
        {check.length > 0 && <Notice kind="warn" title={`Check this first: ${check.join(", ")}`}>Your AI wrote it, but it does not stand in your business profile.</Notice>}
        {PARTS.map(([title, words], i) => {
          const fields = <div className="form-grid">{words.map((w) => <Field key={w} label={NAMES[w]} wide={WORD_LENGTH[w] > 200}>{(p) => WORD_LENGTH[w] > 200 ? <textarea {...p} rows={w === "letter" ? 5 : 2} required maxLength={WORD_LENGTH[w]} value={form.words[w]} onChange={(e) => word(w, e.target.value)} /> : <input {...p} required maxLength={WORD_LENGTH[w]} value={form.words[w]} onChange={(e) => word(w, e.target.value)} />}</Field>)}</div>;
          return i < 2 ? <fieldset key={title}><legend>{title}</legend>{fields}</fieldset> : <details key={title}><summary>{title}</summary>{fields}</details>;
        })}
        <fieldset>
          <legend>Look and use</legend>
          <div className="form-grid">
            <Field label="Address of your privacy page">{(p) => <input {...p} type="url" maxLength={500} placeholder="https://your-shop.com/privacy" value={form.privacy} onChange={(e) => setForm({ ...form, privacy: e.target.value })} />}</Field>
            <Field label="Group for new people">{(p) => <input {...p} maxLength={GROUP_LENGTH} value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />}</Field>
            <Field label="Colour of the button">{(p) => <input {...p} type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} />}</Field>
            <Field label="Language of the words" help="The short name, such as en, de or ro">{(p) => <input {...p} required maxLength={12} value={form.lang} onChange={(e) => setForm({ ...form, lang: e.target.value })} />}</Field>
          </div>
          <label className="choice"><input type="checkbox" checked={form.askName} onChange={(e) => setForm({ ...form, askName: e.target.checked })} /> <span>Ask for the first name too<span className="help">People may leave it empty. Your emails can then greet them by name.</span></span></label>
        </fieldset>
        <div className="actions"><Button type="button" kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={writing}>Save</Button></div>
      </form>
    </Dialog>
  );
}

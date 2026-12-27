import { type FormEvent, useEffect, useState } from "react";
import type { PhoneView, Tell } from "../shared/phone.ts";
import { api } from "./api.ts";
import { showMoment } from "./format.ts";
import { Button, ConfirmButton, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const TELL: [keyof Tell, string, string][] = [
  ["ask", "Posts that wait for your yes", "With the text, the pictures and two buttons. It comes about five minutes after the last change, and without a sound from 21:00 to 8:00."],
  ["problems", "When something goes wrong", "A post did not go out, a channel stopped working, or a post is ready that you publish by hand."],
  ["online", "When a post is online", "With the link, and always without a sound."],
];

/** Settings, Your phone: approve posts in Telegram. */
export function PhoneSettings() {
  const { data: v, error, set } = useLoad(() => api.get<PhoneView>("/phone"), []);
  const [busy, run] = useAction();
  const toast = useToast();
  const waiting = !!v?.code;
  useEffect(() => {
    if (!waiting) return;
    // It ends when the code arrives in Telegram, or when it is too old.
    const timer = setInterval(() => void api.get<PhoneView>("/phone").then(set, () => undefined), 2_000);
    return () => clearInterval(timer);
  }, [waiting]);
  if (!v) return <Loading error={error} />;
  const disconnect = () => void run(async () => set(await api.delete("/phone")));
  const choose = (id: keyof Tell, on: boolean) => void run(async () => set(await api.put("/phone", { ...v.tell, [id]: on })));

  if (!v.bot) return <NewBot onSaved={set} />;
  if (!v.person) {
    return (
      <section className="card" aria-labelledby="phone">
        <h2 id="phone">Connect your phone</h2>
        {v.problem && <Notice kind="bad">{v.problem}</Notice>}
        {v.code ? (
          <>
            <p>Your bot <strong>@{v.bot}</strong> is ready. Now show it that you are the owner:</p>
            <ol className="plain-steps">
              <li>Open Telegram on your phone and search for <strong>@{v.bot}</strong>.</li>
              <li>Press <strong>Start</strong>.</li>
              <li>Send it this code:</li>
            </ol>
            <p className="code">{v.code.code}</p>
            <p className="muted" role="status">Waiting for your message. The code works once, until {showMoment(v.code.until)}.</p>
            <p>Is Telegram on this device? <a href={v.code.link} target="_blank" rel="noreferrer">Open the bot here</a> and press Start. The code goes along by itself.</p>
          </>
        ) : (
          <>
            <p>The code is too old. Show a new one and send it to <strong>@{v.bot}</strong> in Telegram.</p>
            <div className="actions start"><Button kind="primary" busy={busy} onClick={() => void run(async () => set(await api.post("/phone/code")))}>Show a new code</Button></div>
          </>
        )}
        <div className="actions start"><Button kind="quiet" busy={busy} onClick={disconnect}>Use another bot</Button></div>
      </section>
    );
  }
  return (
    <section className="card" aria-labelledby="phone">
      <h2 id="phone">Your phone</h2>
      {v.problem ? <Notice kind="bad" title="Your phone cannot be reached right now">{v.problem}</Notice> : <Notice kind="good">Connected with {v.person.name}, since {showMoment(v.person.since)}.</Notice>}
      <p>Only this person can approve in Telegram. Your bot is @{v.bot}.</p>
      <fieldset className="stack">
        <legend>What comes to your phone</legend>
        {TELL.map(([id, label, help]) => <label key={id} className="choice"><input type="checkbox" checked={v.tell[id]} disabled={busy} onChange={(e) => choose(id, e.target.checked)} /> <span>{label}<span className="help">{help}</span></span></label>)}
      </fieldset>
      <h3>Send an idea, get a post</h3>
      <label className="choice"><input type="checkbox" checked={v.tell.ideas} disabled={busy} onChange={(e) => choose("ideas", e.target.checked)} /> <span>Make posts from what I send to my bot<span className="help">A text, a voice note, or a photo with a few words. The post comes back to Telegram, and nothing goes out without your yes. Every idea costs a little at your AI provider.</span></span></label>
      {v.tell.ideas && (v.ideas.missing ? <Notice kind="info">{v.ideas.missing}</Notice> : (
        <ul>
          <li>Say what the post is about, for example “We have a free table on Friday evening.” You can add where and when: “only on Facebook, tomorrow at 9”.</li>
          <li>To change a post, press Reply on its message: “make it shorter”.</li>
          {!v.ideas.voice && <li>Voice notes need an AI from OpenAI or Google Gemini. Texts and photos work already.</li>}
        </ul>
      ))}
      <p className="muted">The app must be running to write to you. What you press while it is off is done when it starts again, if that is within a day.</p>
      <div className="actions start">
        <Button busy={busy} onClick={() => void run(async () => { set(await api.post("/phone/test")); toast("Sent. Look at your phone."); })}>Send a test message</Button>
        <ConfirmButton busy={busy} question="Disconnect your phone? The buttons in Telegram stop working, and nothing comes there any more." confirm="Disconnect" onConfirm={disconnect}>Disconnect</ConfirmButton>
      </div>
    </section>
  );
}

function NewBot({ onSaved }: { onSaved: (v: PhoneView) => void }) {
  const [token, setToken] = useState("");
  const [busy, run] = useAction();
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => onSaved(await api.post("/phone", { token })));
  };
  return (
    <section className="card" aria-labelledby="phone">
      <h2 id="phone">Approve posts on your phone</h2>
      <p>When a post is ready, you get it in Telegram with its text and pictures. You press <strong>Approve</strong> or <strong>Not now</strong>. You can also send an idea as a text or a voice note, and get a finished post back. The app also tells you when a post does not go out or a channel stops working.</p>
      <p>You need the free Telegram app and a bot of your own. That takes about five minutes:</p>
      <ol className="plain-steps">
        <li>Open <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> in Telegram. It has a blue tick.</li>
        <li>Send <strong>/newbot</strong>, then choose a name, and a user name that ends in “bot”.</li>
        <li>BotFather answers with a long key. Copy it into the field here.</li>
      </ol>
      <form onSubmit={save}>
        <Field label="Key of your bot" help="It is stored locked in this app. Do not use the bot that posts to your Telegram channel. Each business needs a bot of its own.">{(p) => <input {...p} type="password" required autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} />}</Field>
        <div className="actions start"><Button type="submit" kind="primary" busy={busy}>Connect</Button></div>
      </form>
      <details>
        <summary>Is this safe?</summary>
        <ul>
          <li>Only the person who sends the code of this app to the bot can approve. Everybody else gets no answer.</li>
          <li>You approve exactly what the message shows. If the post changes afterwards, the old buttons do not work any more.</li>
          <li>The AI cannot approve, not even in Telegram.</li>
          <li>Telegram can read what a bot writes and what you send to it: the text and pictures of your drafts, the names of your channels, and your ideas. Keys and contacts are never sent there.</li>
        </ul>
      </details>
    </section>
  );
}

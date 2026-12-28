import { useEffect, useRef, useState } from "react";
import { ANSWER_DAYS, ANSWER_POSTS, type AnswersView, type AnswerView } from "../shared/answers.ts";
import type { EventView } from "../shared/events.ts";
import { api, errorText } from "./api.ts";
import { useWaiting } from "./cards.tsx";
import { showMoment, showMoney } from "./format.ts";
import { Icon } from "./icons.tsx";
import { go, Link } from "./router.tsx";
import { Button, ConfirmButton, copyText, Dialog, Loading, Notice, Segments, StatusBadge, useAction, useLoad, useToast } from "./ui.tsx";
import { count, showDay } from "./watching.tsx";

/** Several posts and a letter, made from one thing that a competitor did. */

const STARTED = "answer-started";
const MISSING = { ai: ["/settings", "Add an AI model"], business: ["/business", "Describe your business"], channel: ["/channels", "Connect a channel"] } as const;

export function AnswerDialog({ e, onClose }: { e: EventView; onClose: () => void }) {
  const { data, error } = useLoad(() => api.get<AnswersView>("/competitors/answers"), []);
  const [posts, setPosts] = useState<number>(3);
  const [days, setDays] = useState<number>(14);
  const [letter, setLetter] = useState(true);
  const [busy, run] = useAction();
  const start = () => void run(async () => {
    await api.post<AnswersView>("/competitors/answers", { event: e.id, posts, days, letter });
    onClose();
    window.dispatchEvent(new Event(STARTED));
    go("/competitors");
  });
  return (
    <Dialog title="Answer with a campaign" onClose={onClose}>
      {!data ? <Loading error={error} /> : (
        <div className="stack">
          <p>“{e.title}”</p>
          <p className="muted">Your AI writes posts that show your own strong sides, each about something else. They never name the competitor. Nothing goes out before you approve it.</p>
          {data.needs.length > 0 ? <Notice title="This is missing">{data.needs.map((n) => <span key={n} className="block"><Link to={MISSING[n][0]}>{MISSING[n][1]}</Link></span>)}</Notice> : (
            <>
              <div className="field"><span className="label">Posts</span><Segments label="How many posts" value={String(posts)} options={ANSWER_POSTS.map((n) => [String(n), String(n)] as const)} onChange={(n) => setPosts(Number(n))} /></div>
              <div className="field"><span className="label">Spread over</span><Segments label="Spread over how many days" value={String(days)} options={ANSWER_DAYS.map((n) => [String(n), n === 7 ? "One week" : `${n / 7} weeks`] as const)} onChange={(n) => setDays(Number(n))} /></div>
              <label className="choice"><input type="checkbox" checked={letter} onChange={(x) => setLetter(x.target.checked)} /> <span>Also write an email to your customers<span className="help">{data.mail ? "It waits as a post of your channel Email." : "You get the text to copy. The app can send it when the channel Email is connected."}</span></span></label>
              <p className="help">Your AI is asked {posts + 1} times or a little more. That costs some cents at your AI provider.</p>
              {data.working && <Notice kind="warn">Your AI is still writing another campaign.</Notice>}
              <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!!data.working} onClick={start}>Write the campaign</Button></div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** What is being written, and what was written. `changed`: something else on the page is different now. */
export function Campaigns({ changed }: { changed: () => void }) {
  const { data, set, reload } = useLoad(() => api.get<AnswersView>("/competitors/answers"), []);
  const [busy, run] = useAction();
  const at = useRef<HTMLElement>(null);
  useWaiting(!!data?.working, reload);
  useEffect(() => {
    const look = () => void reload();
    window.addEventListener(STARTED, look);
    return () => window.removeEventListener(STARTED, look);
  }, [reload]);
  const working = !!data?.working, before = useRef(false);
  useEffect(() => {
    if (working && !before.current) at.current?.scrollIntoView({ block: "center" });
    if (!working && before.current) changed();
    before.current = working;
  }, [working, changed]);
  if (!data || (!data.list.length && !data.working && !data.problem)) return null;
  return (
    <section aria-labelledby="campaigns" ref={at}>
      <h2 id="campaigns">Your campaigns</h2>
      {data.working && <div className="card row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{data.working.stage}</strong><span className="block muted">{data.working.title}</span></span><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<AnswersView>("/competitors/answers/stop")))}>Cancel</Button></div>}
      {data.problem && !data.working && <Notice kind="bad" title="The campaign was not written">{data.problem}</Notice>}
      <div className="stack">{data.list.map((a, n) => <One key={a.id} a={a} open={n === 0} set={set} />)}</div>
    </section>
  );
}

function One({ a, open, set }: { a: AnswerView; open: boolean; set: (v: AnswersView) => void }) {
  const [busy, run] = useAction();
  const toast = useToast();
  const waiting = a.posts.filter((p) => p.status === "review").length;
  return (
    <details className="card campaign-card" open={open}>
      <summary><Icon name="down" /><span className="grow"><strong>{a.title}</strong><span className="block muted">{a.event ? `After “${a.event.title}”, ` : ""}{showDay(a.at)}</span></span>{waiting > 0 && <span className="count">{waiting} to approve</span>}</summary>
      <div className="stack">
        {a.note && <Notice kind="warn">{a.note}</Notice>}
        {a.posts.length > 0 ? (
          <ol className="campaign-posts">{a.posts.map((p) => (
            <li key={p.id}>
              <div className="row between"><Link to={`/posts/${p.id}`}><strong>{p.title || "Post"}</strong></Link><StatusBadge status={p.status} /></div>
              <p className="muted">{[p.at && showMoment(p.at), p.channels.join(", ")].filter(Boolean).join(" · ")}</p>
              {p.why && <p>{p.why}</p>}
              {p.picture && <p className="muted">Picture: {p.picture}</p>}
            </li>
          ))}</ol>
        ) : <p className="muted">You have deleted its posts.</p>}
        {a.letter && (
          <details className="mail-text">
            <summary>Email: {a.letter.subject}</summary>
            <p className="own-note">{a.letter.text}</p>
            <div className="actions start">
              {a.letter.postId ? <Link className="button normal" to={`/posts/${a.letter.postId}`}>Open it as a post</Link> : <Button onClick={() => void copyText(`${a.letter!.subject}\n\n${a.letter!.text}`).then(() => toast("The email is copied."), (x: unknown) => toast(errorText(x), true))}>Copy the email</Button>}
            </div>
          </details>
        )}
        <div className="row between">
          <p className="help">{count(a.posts.length, "post")}{a.cost ? `, written for ${showMoney(a.cost)}` : ""}. Approve them one by one, or change them first.</p>
          <ConfirmButton confirm="Remove" busy={busy} question="Only this overview goes away. The posts stay on the page Posts." onConfirm={() => void run(async () => set(await api.delete<AnswersView>(`/competitors/answers/${a.id}`)))}>Remove</ConfirmButton>
        </div>
      </div>
    </details>
  );
}

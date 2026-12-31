import { useEffect, useState } from "react";
import { ENOUGH_COMMENTS, type LearnView, type Lesson, type OldPost, type Question, type QuestionKind } from "../../shared/learn.ts";
import { ENOUGH_POSTS } from "../../shared/results.ts";
import type { Post } from "../../shared/types.ts";
import { api } from "../api.ts";
import { showLocal, showMoney } from "../format.ts";
import { OwnNews } from "../own-news.tsx";
import { mediaUrl } from "../posts.tsx";
import { InTheNews } from "../trends.tsx";
import { go, Link } from "../router.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { useIdea } from "../watching.tsx";

const DAY = { day: "numeric", month: "long", year: "numeric" } as const;
const KIND: Record<QuestionKind, ["info" | "warn" | "good", string]> = { question: ["info", "Question"], problem: ["warn", "Complaint"], wish: ["good", "Wish"] };
const times = (ratio: number) => `${ratio.toLocaleString(undefined, { maximumFractionDigits: 1 })} times the usual responses`;
const last = (cost: number | null) => (cost ? `, about ${showMoney(cost)} the last time` : "");

/** What the business can take from its own posts and from what people write to it. */
export function Ideas() {
  const { data, error, reload, set } = useLoad(() => api.get<LearnView>("/learn"), []);
  const [busy, run] = useAction();
  const moving = !!data && (data.busy !== null || data.again.list.some((p) => p.writing));
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void reload(), 2000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  if (!data) return <Loading error={error} />;
  const auto = (on: boolean) => void run(async () => set(await api.put<LearnView>("/learn/auto", { on })));
  return (
    <>
      <div className="page-head"><Title help="own-news">Ideas</Title></div>
      <p className="lead">Ideas for posts from what is there already: your new articles and videos, news that fits, your own good posts, and what people write to you.</p>
      {!data.hasAi && <Notice>The app finds the posts and counts by itself. To write and to read, it needs an AI model. <Link to="/settings">Add one in Settings</Link></Notice>}
      {data.problem && <Notice kind="bad" title="Your AI could not read it">{data.problem}</Notice>}
      <OwnNews />
      <InTheNews />
      <Asked view={data} set={set} />
      <Again view={data} set={set} reload={reload} />
      <Lessons view={data} set={set} />
      <section className="card" aria-labelledby="by-itself">
        <h2 id="by-itself">By itself</h2>
        <label className="choice"><input type="checkbox" checked={data.auto} disabled={busy || !data.hasAi} onChange={(e) => auto(e.target.checked)} /> <span>Look for new questions and explain new strong posts once a week<span className="help">This costs a little at your AI provider, but only in weeks with something new. The monthly limit in Settings applies. Old posts are never written new by themselves.</span></span></label>
      </section>
    </>
  );
}

type Part = { view: LearnView; set: (v: LearnView) => void };
const Working = ({ children }: { children: string }) => <p className="muted" role="status"><span className="spinner" aria-hidden /> {children} You can leave this page.</p>;

function Asked({ view, set }: Part) {
  const [busy, run] = useAction();
  const { list, local, comments, fresh } = view.questions;
  const enough = comments >= ENOUGH_COMMENTS;
  const ask = () => void run(async () => set(await api.post<LearnView>("/learn/ask")));
  return (
    <section aria-labelledby="asked">
      <h2 id="asked">What people ask</h2>
      <p className="muted">Questions, complaints and wishes from the comments and reviews in your <Link to="/inbox">Inbox</Link>, those of the last 90 days. Most people first.</p>
      {list.length > 0 && <ol className="ideas-rows">{list.map((q) => <Topic key={q.id} q={q} set={set} />)}</ol>}
      {local && !list.length && view.busy !== "questions" && <p className="muted">Your AI found no question, complaint or wish.</p>}
      {view.busy === "questions" ? <Working>Reading the comments.</Working>
        : !enough ? <p className="muted">{comments ? `There ${comments === 1 ? "is one comment" : `are ${comments} comments`} so far.` : "There are no comments yet."} The app needs at least {ENOUGH_COMMENTS} for a list.</p>
        : (
          <>
            {view.hasAi && <div className="actions start"><Button kind={list.length ? "normal" : "primary"} busy={busy} disabled={view.busy !== null} onClick={ask}>{local ? "Make the list again" : "Make the list"}</Button></div>}
            <p className="help">{local && `Made on ${showLocal(local)}. ${fresh ? `${fresh === 1 ? "One comment is" : `${fresh.toLocaleString()} comments are`} new since then. ` : "Nothing new since then. "}`}Your AI reads {comments === 1 ? "one comment" : `${comments.toLocaleString()} comments`} without the names of the people. That costs a little{last(view.cost.questions)}.</p>
          </>
        )}
    </section>
  );
}

function Topic({ q, set }: { q: Question; set: Part["set"] }) {
  const [busy, run] = useAction();
  const start = useIdea();
  return (
    <li className="card">
      <div className="stack">
        <h3>{q.topic}</h3>
        <p className="row"><Badge tone={KIND[q.kind][0]}>{KIND[q.kind][1]}</Badge> <span>{q.people === 1 ? "One person" : `${q.people.toLocaleString()} people`}</span></p>
        {q.examples.length > 0 && <ul className="quotes">{q.examples.map((e, i) => <li key={i}>“{e}”</li>)}</ul>}
        {!q.known && <p className="help">Your Business page does not answer this yet. <Link to="/business">Add the answer</Link>, so that the post can say it.</p>}
        <div className="actions start">
          <Button onClick={() => start(q.brief)}>Write a post</Button>
          {q.planned ? <span className="muted">In the next <Link to="/plan">weekly plan</Link></span> : <Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<LearnView>(`/learn/questions/${q.id}/plan`)))}>Put into the weekly plan</Button>}
          <Button kind="quiet" busy={busy} aria-label={`Not useful: ${q.topic}`} onClick={() => void run(async () => set(await api.delete<LearnView>(`/learn/questions/${q.id}`)))}>Not useful</Button>
        </div>
      </div>
    </li>
  );
}

function Again({ view, set, reload }: Part & { reload: () => Promise<void> }) {
  const { list, more, from } = view.again;
  return (
    <section aria-labelledby="again">
      <h2 id="again">Good old posts</h2>
      <p className="muted">Posts that did clearly better than usual and are at least 90 days old. Your AI writes one new, and the draft waits for your yes.</p>
      {list.length ? <ul className="ideas-rows">{list.map((p) => <Old key={p.postId} post={p} hasAi={view.hasAi} set={set} reload={reload} />)}</ul>
        : <p className="muted">{from ? `Your posts are still too young. The first one is old enough on ${showLocal(from, DAY)}.` : `There is none at the moment. A channel needs ${ENOUGH_POSTS} posts with numbers before the app can compare.`}</p>}
      {more > 0 && <p className="help">{more === 1 ? "One more waits" : `${more.toLocaleString()} more wait`} behind these.</p>}
    </section>
  );
}

function Old({ post: p, hasAi, set, reload }: { post: OldPost; hasAi: boolean; set: Part["set"]; reload: () => Promise<void> }) {
  const [busy, run] = useAction();
  const [writing, runWrite] = useAction();
  const toast = useToast();
  const write = () => void runWrite(async () => {
    const here = location.pathname;
    const post = await api.post<Post>(`/learn/posts/${p.postId}`);
    toast("The new draft is ready. Nothing goes online without your yes.");
    // Whoever went to another page in the meantime stays there.
    if (location.pathname === here) go(`/posts/${post.id}`);
  }).then((ok) => { if (!ok) void reload(); });
  return (
    <li className="card">
      <div className="old-post">
        {p.thumb && !p.thumb.video && <img src={mediaUrl(p.thumb)} alt="" loading="lazy" />}
        <div className="stack">
          <h3><Link to={`/posts/${p.postId}`}>{p.name}</Link></h3>
          <p className="muted">{p.networks.join(", ")}, {showLocal(p.sentLocal, DAY)}. It got {times(p.ratio)}.</p>
          {p.text.trim() !== p.name && <p className="old-text">{p.text}</p>}
          {p.dated && <p className="help">It seems to name a date or an offer. Your AI is told to leave that out. Look at it before you approve.</p>}
          {writing || p.writing ? <Working>Writing the draft.</Working> : (
            <div className="actions start">
              {hasAi && <Button onClick={write}>Write it new</Button>}
              <Button kind="quiet" busy={busy} aria-label={`Do not suggest again: ${p.name}`} onClick={() => void run(async () => set(await api.delete<LearnView>(`/learn/posts/${p.postId}`)))}>Do not suggest it</Button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function Lessons({ view, set }: Part) {
  const [busy, run] = useAction();
  const [text, setText] = useState("");
  const { strong, lessons } = view;
  const explain = () => void run(async () => set(await api.post<LearnView>("/learn/explain")));
  const add = () => void run(async () => { set(await api.post<LearnView>("/learn/lessons", { rule: text })); setText(""); });
  return (
    <section aria-labelledby="lessons">
      <h2 id="lessons">Why it worked</h2>
      <p className="muted">Notes from your strongest posts. The weekly plan, the chat and the Write button use them. The newest eight count, yours first.</p>
      {strong.length > 0 && (
        <div className="card stack">
          <p>{strong.length === 1 ? "One post did" : `${strong.length} posts did`} far better than usual and {strong.length === 1 ? "is" : "are"} not explained yet:</p>
          <ul className="findings">{strong.map((s) => <li key={s.postId}><Link to={`/posts/${s.postId}`}>{s.name}</Link> <span className="muted">{times(s.ratio)}</span></li>)}</ul>
          {view.busy === "lessons" ? <Working>Comparing them with your other posts.</Working> : view.hasAi && <>
            <div className="actions start"><Button busy={busy} disabled={view.busy !== null} onClick={explain}>Explain why</Button></div>
            <p className="help">Your AI compares {strong.length === 1 ? "it" : "them"} with ordinary posts of the same channel. That costs a little{last(view.cost.lessons)}.</p>
          </>}
        </div>
      )}
      {lessons.length > 0 ? <ul className="ideas-rows">{lessons.map((l) => <Note key={l.id} lesson={l} set={set} />)}</ul>
        : !strong.length && <p className="muted">No post stands out yet. A channel needs {ENOUGH_POSTS} posts that have been online for two days.</p>}
      {lessons.some((l) => !l.own) && <p className="help">These are good guesses from the texts, not proof. Change or remove what is not right.</p>}
      <form className="row note-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add(); }}>
        <Field label="Your own note" wide>{(p) => <input {...p} value={text} maxLength={300} placeholder="Photos with our team do well" onChange={(e) => setText(e.target.value)} />}</Field>
        <Button type="submit" busy={busy} disabled={!text.trim()}>Add</Button>
      </form>
    </section>
  );
}

function Note({ lesson: l, set }: { lesson: Lesson; set: Part["set"] }) {
  const [busy, run] = useAction();
  const [text, setText] = useState<string | null>(null);
  const save = () => void run(async () => { set(await api.put<LearnView>(`/learn/lessons/${l.id}`, { rule: text })); setText(null); });
  return (
    <li className="card">
      {text === null ? (
        <div className="stack">
          <h3>{l.rule}</h3>
          {l.why && <p>{l.why}</p>}
          <p className="muted">{l.name ? <>From {l.postId === null ? `“${l.name}”` : <Link to={`/posts/${l.postId}`}>{l.name}</Link>}{l.own && ", changed by you"}</> : "Your own note"}</p>
          <div className="actions start">
            <Button kind="quiet" aria-label={`Change: ${l.rule}`} onClick={() => setText(l.rule)}>Change</Button>
            <ConfirmButton busy={busy} question="Remove this note? The app does not use it any more." confirm="Remove it" onConfirm={() => void run(async () => set(await api.delete<LearnView>(`/learn/lessons/${l.id}`)))}>Remove</ConfirmButton>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field label="What to do again" wide>{(p) => <textarea {...p} rows={3} maxLength={300} value={text} autoFocus onChange={(e) => setText(e.target.value)} />}</Field>
          <div className="actions start"><Button type="submit" kind="primary" busy={busy} disabled={text.trim().length < 3}>Save</Button><Button type="button" kind="quiet" onClick={() => setText(null)}>Cancel</Button></div>
        </form>
      )}
    </li>
  );
}

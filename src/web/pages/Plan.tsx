import { useEffect, useState } from "react";
import { filesInUse } from "../../shared/options.ts";
import { suggestShapes } from "../../shared/pictures.ts";
import { type EarlierIdea, type Fate, type Finding, type Plan, type PlanIdea, type PlanNeed, type PlanPage, WEEKDAYS } from "../../shared/plan.ts";
import type { Post } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { showLocal, showMoney } from "../format.ts";
import { cents, type StudioState, useStudio } from "../pictures.tsx";
import { PostCard } from "../posts.tsx";
import { PlannedVideo } from "../video/planned.tsx";
import { Link } from "../router.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";

const DAY = { weekday: "long", day: "numeric", month: "long" } as const;
const FULL = { ...DAY, hour: "2-digit", minute: "2-digit" } as const;
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const NUMBER = ["No things", "One thing", "Two things", "Three things"];
const NEED: Record<PlanNeed, [string, string, string]> = {
  ai: ["/settings", "Add an AI model", "It chooses the ideas and writes the drafts."],
  business: ["/business", "Describe your business", "The drafts use only what stands there."],
  channel: ["/channels", "Connect a channel", "One that takes texts or pictures. YouTube and TikTok take only videos."],
};

/** Once a week: what worked, what did not, and three finished drafts. */
export function WeeklyPlan() {
  const { data, error, reload, set } = useLoad(() => api.get<PlanPage>("/plan"), []);
  const { data: studio } = useStudio();
  const [busy, run] = useAction();
  const moving = !!data && (data.making !== null || !!data.plan?.ideas.some((i) => i.painting));
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void reload(), 2000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  if (!data) return <Loading error={error} />;
  const { plan, making, problem, needs, earlier } = data;
  const make = () => void run(async () => set(await api.post<PlanPage>("/plan")));
  const open = plan?.ideas.filter((i) => i.post?.status === "review").length ?? 0;
  return (
    <>
      <div className="page-head">
        <Title help="plan">Weekly plan</Title>
        {plan && !making && !needs.length && <ConfirmButton kind="normal" tone="primary" busy={busy} confirm="Make a new plan" onConfirm={make}
          question={`Your AI looks at everything again and writes three new drafts. That costs ${plan.cost ? `about as much as the last plan, ${showMoney(plan.cost)}` : "a little at your AI provider"}.${open ? " The drafts that you see now are not lost. They stay on the page Posts." : ""}`}>Make a new plan</ConfirmButton>}
      </div>
      {making && <div className="card" role="status"><div className="row between"><span><span className="spinner" aria-hidden /> <strong>{making}</strong></span><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<PlanPage>("/plan/stop")))}>Cancel</Button></div><p className="muted">This can take a few minutes. You can leave this page. The plan is here when it is ready.</p></div>}
      {problem && <Notice kind="bad" title="The plan could not be made"><p>{problem}</p>{!needs.length && <button type="button" className="link" disabled={busy} onClick={make}>Try again now</button>}</Notice>}
      {plan ? <Ready plan={plan} studio={studio} onChange={() => void reload()} set={set} /> : !making && <First needs={needs} times={data.takesVideos && data.weekly.videos ? "five" : "four"} busy={busy} make={make} />}
      {data.wishes.length > 0 && <Wishes list={data.wishes} onChange={() => void reload()} />}
      {earlier.length > 0 && <Earlier ideas={earlier} />}
      <Schedule key={JSON.stringify(data.weekly)} weekly={data.weekly} takesVideos={data.takesVideos} set={set} />
    </>
  );
}

/** What the owner put here on the page Competitors. The next plan begins with it. */
function Wishes({ list, onChange }: { list: PlanPage["wishes"]; onChange: () => void }) {
  const [busy, run] = useAction();
  return (
    <section className="card" aria-labelledby="wishes">
      <h2 id="wishes">For the next plan</h2>
      <p className="muted">You put these here on the pages <Link to="/competitors">Competitors</Link> and <Link to="/ideas">Ideas</Link>. The next plan begins with the first three.</p>
      <ul className="plain-list">{list.map((w) => <li key={w.id} className="row between"><span>{w.topic}{w.why !== w.topic && <span className="of muted">{w.why}</span>}</span><Button kind="quiet" busy={busy} aria-label={`Take out: ${w.topic}`} onClick={() => void run(async () => { await api.delete(`/competitors/wishes/${w.id}`); onChange(); })}>Take it out</Button></li>)}</ul>
    </section>
  );
}

function First({ needs, times, busy, make }: { needs: PlanNeed[]; times: string; busy: boolean; make: () => void }) {
  const { connections, settings } = useApp();
  const ai = connections.find((c) => c.id === (settings.roles.writing ?? settings.roles.default));
  return (
    <section className="card" aria-labelledby="first">
      <h2 id="first">Three finished drafts for your week</h2>
      <ol className="plain-steps">
        <li>The app counts what worked and what did not.</li>
        <li>Your AI chooses three things to do this week and writes the drafts, with a day and a time.</li>
        <li>You approve each draft, change it or throw it away. Nothing goes online without your yes.</li>
      </ol>
      {needs.length > 0 ? (
        <>
          <h3>Before the first plan</h3>
          <ul className="plain-list">{needs.map((n) => <li key={n}><Link to={NEED[n][0]}>{NEED[n][1]}</Link> <span className="muted">{NEED[n][2]}</span></li>)}</ul>
        </>
      ) : (
        <>
          <div className="actions start"><Button kind="primary" busy={busy} onClick={make}>Make my first plan</Button></div>
          <p className="help">For one plan the app asks {ai ? `${ai.label} (${ai.model})` : "your AI"} about {times} times. A paid provider charges a little for it, and this page then shows how much.</p>
        </>
      )}
    </section>
  );
}

function Ready({ plan, studio, onChange, set }: { plan: Plan; studio: StudioState | null; onChange: () => void; set: (p: PlanPage) => void }) {
  const { week } = plan;
  const good = plan.findings.filter((f) => f.good && !f.trade), trade = plan.findings.filter((f) => f.trade);
  const bad = plan.findings.filter((f) => !f.good);
  const numbers = [week.responses !== null && count(week.responses, "response", "responses"), week.views !== null && count(week.views, "view", "views")].filter(Boolean).join(" and ");
  return (
    <>
      <div className="stack">
        <p className="muted">Made on {showLocal(plan.local, FULL)}{plan.cost ? `, for ${showMoney(plan.cost)}` : ""}</p>
        {plan.summary && <p className="lead">{plan.summary}</p>}
        {plan.note && <Notice kind="warn">{plan.note}</Notice>}
      </div>
      <section aria-labelledby="ideas">
        <h2 id="ideas">{NUMBER[plan.ideas.length] ?? plan.ideas.length} to do this week</h2>
        <ol className="ideas-list">{plan.ideas.map((i, n) => <Idea key={i.id} idea={i} number={n + 1} findings={plan.findings} studio={studio} onChange={onChange} set={set} />)}</ol>
      </section>
      <section aria-labelledby="back">
        <h2 id="back">Looking back</h2>
        <p>{week.posts ? <>In the seven days before this plan, {count(week.posts, "post", "posts")} went online{numbers && ` and had ${numbers} by then`}.</> : "No post went online in the seven days before this plan."} {week.before ? `In the week before, there ${week.before === 1 ? "was" : "were"} ${week.before}.` : week.posts ? "In the week before, there was none." : ""}</p>
        {plan.thin && <Notice>There is too little to compare yet. A channel needs five posts that have been online for two days. Until then, the plan builds on your business profile, and its times are a first guess.</Notice>}
        {plan.findings.length > 0 && <div className="works">
          <div className="card"><h3>What worked</h3><Findings list={good} none="No post stands out yet." /></div>
          <div className="card"><h3>What did not</h3><Findings list={bad} none="Nothing went badly." /></div>
          {trade.length > 0 && <div className="card"><h3>What works for your competitors</h3><Findings list={trade} none="" /></div>}
        </div>}
        <p className="help">The app counts this itself. No AI takes part in it. <Link to="/metrics">See all numbers</Link> or <Link to="/ideas">find out why a post worked</Link></p>
      </section>
    </>
  );
}

const Findings = ({ list, none }: { list: Finding[]; none: string }) => (list.length
  ? <ul className="findings">{list.map((f) => <li key={f.id}>{f.text}{f.postId !== null && <> <Link to={`/posts/${f.postId}`} aria-label={`Open the post: ${f.text}`}>Open</Link></>}</li>)}</ul>
  : <p className="muted">{none}</p>);

function Idea({ idea, number, findings, studio, onChange, set }: { idea: PlanIdea; number: number; findings: Finding[]; studio: StudioState | null; onChange: () => void; set: (p: PlanPage) => void }) {
  const [busy, run] = useAction();
  const [painting, runPaint] = useAction();
  const toast = useToast();
  const { post } = idea;
  const open = post !== null && (post.status === "review" || post.status === "draft");
  const basis = findings.filter((f) => idea.basis.includes(f.id));
  const setup = studio?.setup;
  const cost = setup && post ? setup.qualities.find((q) => q.id === setup.quality)!.cost * suggestShapes(post.targets.map((t) => t.network)).length : 0;
  const paint = () => void runPaint(async () => {
    const { problem } = await api.post<{ post: Post; problem: string | null }>(`/plan/ideas/${idea.id}/picture`);
    toast(problem ?? "The picture is in the draft. Look at it closely before you approve.", problem !== null);
  }).then(onChange);
  const film = () => void runPaint(async () => set(await api.post<PlanPage>(`/plan/ideas/${idea.id}/video`)));
  const working = painting || idea.painting;
  const filmed = !!post && filesInUse(post).some((m) => m.mime.startsWith("video/"));
  return (
    <li className="card">
      <div className="stack">
        <h3>{number}. {idea.title}</h3>
        {idea.why && <p>{idea.why}</p>}
        {basis.length ? <div><p className="label">It builds on</p><ul className="findings muted">{basis.map((f) => <li key={f.id}>{f.text}</li>)}</ul></div> : <p><Badge tone="info">Something new to try</Badge></p>}
        {idea.picture && open && !filesInUse(post).length && (
          <div>
            <p className="label">Idea for a picture</p>
            <p className="muted">{idea.picture}{idea.words && ` With the words “${idea.words}”.`}</p>
            {working ? <p className="muted" role="status"><span className="spinner" aria-hidden /> Making the picture. This can take a few minutes. You can leave this page.</p>
              : setup ? <div className="actions start"><Button onClick={paint}>Make this picture, about {cents(cost)}</Button></div>
              : studio && <p className="help">The app can make it with a key from OpenAI or Google Gemini. <Link to="/settings">Add one in Settings</Link></p>}
          </div>
        )}
        {idea.video && open && idea.videoId === null && (
          <div>
            <p className="label">Idea for a video</p>
            <p className="muted">{idea.video}</p>
            {working ? <p className="muted" role="status"><span className="spinner" aria-hidden /> Planning the video</p> : (
              <>
                <div className="actions start"><Button onClick={film}>Plan the video</Button></div>
                <p className="help">Your AI chooses the pictures and writes the words. That costs about as much as writing a post.</p>
              </>
            )}
          </div>
        )}
        {idea.videoId !== null && open && filmed && <p><Link to={`/videos/${idea.videoId}`}>Open and change the video</Link></p>}
        {open && !working && <div className="actions start"><ConfirmButton busy={busy} question={`Throw “${idea.title}” away? The draft is deleted, and the next plan suggests something else.`} confirm="Throw it away" onConfirm={() => void run(async () => { await api.delete(`/plan/ideas/${idea.id}`); set(await api.get<PlanPage>("/plan")); })}>Throw it away</ConfirmButton></div>}
      </div>
      {post ? <PostCard post={post} onChange={onChange} /> : <p className="muted">{idea.dropped ? "You threw this idea away." : "You deleted this post."}</p>}
      {idea.videoId !== null && open && !filmed && <div className="whole-row"><PlannedVideo id={idea.videoId} onPlaced={onChange} /></div>}
    </li>
  );
}

const FATE: Record<Fate, ["good" | "warn" | "bad" | "info" | "plain", string]> = {
  online: ["good", "Online"], planned: ["info", "Planned"], stuck: ["bad", "Needs you"], unused: ["plain", "Not used"], dropped: ["plain", "Thrown away"], deleted: ["plain", "Deleted"],
};
const compared = (n: number) => { const p = Math.round(n * 100); return Math.abs(p) < 5 ? "as usual" : `${Math.abs(p).toLocaleString()}% ${p > 0 ? "more" : "fewer"} than usual`; };

const Earlier = ({ ideas }: { ideas: EarlierIdea[] }) => (
  <section aria-labelledby="earlier">
    <h2 id="earlier">What became of the plan before</h2>
    <ul className="list">
      {ideas.map((i) => (
        <li key={i.id} className="row">
          <span className="grow">{i.postId === null ? i.title : <Link to={`/posts/${i.postId}`}>{i.title}</Link>}</span>
          {i.fate === "online" && i.responses !== null && <span className="muted">{count(i.responses, "response", "responses")}{i.compared !== null && `, ${compared(i.compared)}`}</span>}
          <Badge tone={FATE[i.fate][0]}>{FATE[i.fate][1]}</Badge>
        </li>
      ))}
    </ul>
    <p className="help">The next plan learns from this.</p>
  </section>
);

function Schedule({ weekly, takesVideos, set }: { weekly: PlanPage["weekly"]; takesVideos: boolean; set: (p: PlanPage) => void }) {
  const { settings, state } = useApp();
  const [at, setAt] = useState(weekly.at);
  const [busy, run] = useAction();
  const save = (change: Partial<PlanPage["weekly"]>) => void run(async () => {
    const { on, weekday, videos } = { ...weekly, ...change };
    set(await api.put<PlanPage>("/plan/weekly", { on, weekday, videos, at: change.at ?? at }));
  });
  return (
    <section className="card" aria-labelledby="schedule">
      <h2 id="schedule">Your plans</h2>
      <label className="choice"><input type="checkbox" checked={weekly.videos} disabled={busy} onChange={(e) => save({ videos: e.target.checked })} /> <span>One of the three with a short video<span className="help">{takesVideos ? "The app plans it from your pictures and videos. You press one button to make it." : "This needs a channel that takes videos, such as Instagram, Facebook, TikTok or YouTube."}</span></span></label>
      <label className="choice"><input type="checkbox" checked={weekly.on} disabled={busy} onChange={(e) => save({ on: e.target.checked })} /> <span>Make a new plan every week<span className="help">It waits here and on Home for your yes. Each plan costs a little at your AI provider. The monthly limit in Settings applies.</span></span></label>
      {weekly.on && (
        <>
          <div className="row">
            <Field label="Day">{(p) => <select {...p} value={weekly.weekday} disabled={busy} onChange={(e) => save({ weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select>}</Field>
            <Field label="Time">{(p) => <input {...p} type="time" value={at} disabled={busy} onChange={(e) => setAt(e.target.value)} onBlur={() => at && at !== weekly.at && save({ at })} />}</Field>
          </div>
          {weekly.next && <p className="muted">Next plan: {showLocal(weekly.next, FULL)} ({settings.timezone.replaceAll("_", " ")}).{state.mode === "computer" && " If the app is closed then, it makes the plan when you open it again."}</p>}
        </>
      )}
    </section>
  );
}

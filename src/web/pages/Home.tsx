import { NEEDS_YOU } from "../../shared/find.ts";
import type { PhoneView } from "../../shared/phone.ts";
import type { PlanPage } from "../../shared/plan.ts";
import type { Brain, Post } from "../../shared/types.ts";
import { AskBar, Core, Jobs, Need } from "../agent.tsx";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { postName, showLocal } from "../format.ts";
import { PostCard, TargetResult } from "../posts.tsx";
import { Link } from "../router.tsx";
import { RequestCard } from "../tools.tsx";
import { Loading, useLoad } from "../ui.tsx";
import type { ToolList } from "./Tools.tsx";

export function Home() {
  const { accounts, connections, state, inbox, watch, settings } = useApp();
  const { data, error, reload } = useLoad(async () => {
    const [posts, brain, tools, plan, letters, phone] = await Promise.all([api.get<Post[]>("/posts"), api.get<Brain>("/brain"), api.get<ToolList>("/tools"), api.get<PlanPage>("/plan"), api.get<{ people: number; problem: string | null }>("/followups/count"), api.get<PhoneView>("/phone")]);
    return { posts, brain, waiting: tools.waiting, plan, letters, unheard: phone.person ? phone.problem : null };
  }, []);
  if (!data) return <Loading error={error} />;
  const { posts, brain, waiting, plan, letters, unheard } = data;
  // They are approved on their own page, next to the reasons.
  const planned = new Set(plan.plan?.ideas.flatMap((i) => (i.post?.status === "review" ? [i.post.id] : [])));
  const review = posts.filter((p) => p.status === "review" && !planned.has(p.id)).sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0));
  const act = posts.filter((p) => p.targets.some((t) => NEEDS_YOU.includes(t.status)));
  const next = posts.filter((p) => p.status === "approved" && p.targets.some((t) => t.status === "queued")).sort((a, b) => a.scheduledAt! - b.scheduledAt!).slice(0, 6);
  const broken = accounts.filter((a) => a.status === "error");
  // They still work, but a key runs out soon.
  const ending = accounts.filter((a) => a.status === "ok" && a.lastError);
  const tested = connections.some((c) => c.lastTest?.ok);
  const steps: [boolean, string, string, string][] = [
    [tested, "/settings", "Add an AI model and press Test", "It writes with you. A free local model also works."],
    [!!brain.name && !!brain.summary, "/business", "Describe your business", "Enter your website, and the app fills in most of it."],
    [accounts.length > 0, "/channels", "Connect your first channel", "Telegram and Bluesky are the easiest to start with."],
    [posts.length > 0, "/chat", "Make your first post", "Ask in the chat, or write it yourself."],
  ];
  const left = steps.filter(([done]) => !done);
  const small = [...broken, ...ending, unheard, inbox.waiting, letters.problem, letters.people, plan.problem, planned.size].filter(Boolean).length;
  const things = small + act.length + waiting.length + review.length;
  const lead = [
    things === 0 && left.length ? (left.length === 1 ? "One step is left to get started." : `${left.length} steps are left to get started.`) : things === 0 ? "Nothing waits for you." : things === 1 ? "One thing waits for you." : `${things} things wait for you.`,
    settings.paused ? "Publishing is stopped." : next[0] && `The next post goes out on ${showLocal(next[0].scheduledLocal!)}.`,
  ].filter(Boolean).join(" ");
  const working = !!watch && (!!watch.chat || watch.jobs.some((j) => j.busy));

  return (
    <>
      <header className="hero">
        <Core large working={working} />
        <div><h1>Hello{state.user ? `, ${state.user}` : ""}</h1><p className="lead">{lead}</p></div>
      </header>
      <AskBar />
      {left.length > 0 && (
        <section className="card" aria-labelledby="start">
          <h2 id="start">Get started</h2>
          <ol className="steps">
            {steps.map(([done, to, title, help]) => (
              <li key={to} className={done ? "done" : ""}>
                <span className="check" aria-hidden>{done ? "✓" : ""}</span>
                <div>{done ? <span>{title}<span className="sr"> (done)</span></span> : <Link to={to}>{title}</Link>}{!done && <p className="muted">{help}</p>}</div>
              </li>
            ))}
          </ol>
          <p><Link to="/help">How to use Marketing Desk</Link> <span className="muted">shows every step with pictures.</span></p>
        </section>
      )}

      <Jobs />

      <div className="home-columns">
      <section aria-labelledby="needs">
        <h2 id="needs">What needs you</h2>
        {!things && <p className="muted">Nothing is waiting for you.</p>}
        {small > 0 && <ul className="needs">
          {broken.map((a) => <Need key={a.id} bad icon="channels" title={a.label} to="/channels" action="Open Channels">{a.lastError}</Need>)}
          {unheard && <Need bad icon="chat" title="The app cannot reach your phone." to="/settings?tab=phone" action="Open the settings">{unheard}</Need>}
          {letters.problem && <Need bad icon="contacts" title="Your emails to contacts are held up." to="/contacts?show=emails" action="Open the emails">{letters.problem}</Need>}
          {plan.problem && <Need bad icon="plan" title="The weekly plan could not be made." to="/plan" action="Open the plan">{plan.problem}</Need>}
          {inbox.waiting > 0 && <Need icon="inbox" title={`${inbox.waiting === 1 ? "One comment waits" : `${inbox.waiting.toLocaleString()} comments wait`} for an answer.`} to="/inbox" action="Open the Inbox">{inbox.buyers > 0 && `${inbox.buyers === 1 ? "One person" : `${inbox.buyers.toLocaleString()} people`} may want to buy.`}</Need>}
          {planned.size > 0 && <Need icon="plan" title="Your weekly plan is ready." to="/plan" action="Open the plan">{planned.size === 1 ? "One draft waits" : `${planned.size} drafts wait`} for your yes.</Need>}
          {letters.people > 0 && <Need icon="contacts" title={`${letters.people === 1 ? "One person" : `${letters.people.toLocaleString()} people`} should get an email from you.`} to="/contacts?show=emails" action="Look at it">It waits for your yes.</Need>}
          {ending.map((a) => <Need key={a.id} icon="channels" title={a.label} to="/channels" action="Open Channels">{a.lastError}</Need>)}
        </ul>}
        {act.map((p) => (
          <article key={p.id} className="post-card">
            <h3><Link to={`/posts/${p.id}`}>{postName(p)}</Link></h3>
            <ul className="targets">{p.targets.filter((t) => NEEDS_YOU.includes(t.status)).map((t) => <TargetResult key={t.id} post={p} target={t} onChange={() => void reload()} />)}</ul>
          </article>
        ))}
        {waiting.length > 0 && <div className="cards">{waiting.map((r) => <RequestCard key={r.id} request={r} onChange={() => void reload()} />)}</div>}
        <div className="cards">{review.map((p) => <PostCard key={p.id} post={p} onChange={() => void reload()} onRemoved={() => void reload()} />)}</div>
      </section>

      <section aria-labelledby="next">
        <h2 id="next">Coming up</h2>
        {!next.length ? <p className="muted">No approved posts are planned. <Link to="/calendar">Open the calendar</Link></p> : (
          <ol className="timeline">
            {next.map((p) => (
              <li key={p.id}><Link to={`/posts/${p.id}`}><span className="when">{showLocal(p.scheduledLocal!)}</span><strong>{postName(p)}</strong><span className="muted">{p.targets.map((t) => t.networkName).join(", ")}</span></Link></li>
            ))}
          </ol>
        )}
      </section>
      </div>
    </>
  );
}

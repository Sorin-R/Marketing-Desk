import { NEEDS_YOU } from "../../shared/find.ts";
import type { PhoneView } from "../../shared/phone.ts";
import type { PlanPage } from "../../shared/plan.ts";
import type { Brain, Post } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { postName, showLocal } from "../format.ts";
import { PostCard, TargetResult } from "../posts.tsx";
import { Link } from "../router.tsx";
import { RequestCard } from "../tools.tsx";
import { Loading, useLoad } from "../ui.tsx";
import type { ToolList } from "./Tools.tsx";

export function Home() {
  const { accounts, connections, state, inbox } = useApp();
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
  const quiet = !review.length && !act.length && !broken.length && !ending.length && !waiting.length && !planned.size && !plan.problem && !inbox.waiting && !letters.people && !letters.problem && !unheard;

  return (
    <>
      <h1>Hello{state.user ? `, ${state.user}` : ""}</h1>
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
        </section>
      )}

      <section aria-labelledby="needs">
        <h2 id="needs">What needs you</h2>
        {quiet && <p className="muted">Nothing is waiting for you.</p>}
        {broken.map((a) => <p key={a.id} className="notice bad"><strong>{a.label}</strong> <span>{a.lastError}</span> <Link to="/channels">Open Channels</Link></p>)}
        {ending.map((a) => <p key={a.id} className="notice info"><strong>{a.label}</strong> <span>{a.lastError}</span> <Link to="/channels">Open Channels</Link></p>)}
        {unheard && <p className="notice bad"><strong>The app cannot reach your phone.</strong> <span>{unheard}</span> <Link to="/settings?tab=phone">Open the settings</Link></p>}
        {inbox.waiting > 0 && <p className="notice info"><strong>{inbox.waiting === 1 ? "One comment waits" : `${inbox.waiting.toLocaleString()} comments wait`} for an answer.</strong> {inbox.buyers > 0 && <span>{inbox.buyers === 1 ? "One person" : `${inbox.buyers.toLocaleString()} people`} may want to buy. </span>}<Link to="/inbox">Open the Inbox</Link></p>}
        {letters.problem && <p className="notice bad"><strong>Your emails to contacts are held up.</strong> <span>{letters.problem}</span> <Link to="/contacts?show=emails">Open the emails</Link></p>}
        {letters.people > 0 && <p className="notice info"><strong>{letters.people === 1 ? "One person" : `${letters.people.toLocaleString()} people`} should get an email from you.</strong> <span>It waits for your yes.</span> <Link to="/contacts?show=emails">Look at it</Link></p>}
        {plan.problem && <p className="notice bad"><strong>The weekly plan could not be made.</strong> <span>{plan.problem}</span> <Link to="/plan">Open the plan</Link></p>}
        {planned.size > 0 && <p className="notice info"><strong>Your weekly plan is ready.</strong> <span>{planned.size === 1 ? "One draft waits" : `${planned.size} drafts wait`} for your yes.</span> <Link to="/plan">Open the plan</Link></p>}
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
          <ul className="list">
            {next.map((p) => (
              <li key={p.id}><Link to={`/posts/${p.id}`}><span className="when">{showLocal(p.scheduledLocal!)}</span><span className="grow">{postName(p)}</span><span className="muted">{p.targets.map((t) => t.networkName).join(", ")}</span></Link></li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

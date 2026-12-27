import { type ReactNode, useEffect, useState } from "react";
import { describeContent, isEmpty, type MoveJob, type MoveView, type ServerLook, STEPS } from "../shared/move.ts";
import { api, errorText } from "./api.ts";
import type { AppState } from "./app.tsx";
import { showMoment, showSize } from "./format.ts";
import { Gate } from "./pages/Welcome.tsx";
import { Button, Field, Loading, Notice, useAction, useToast } from "./ui.tsx";

/** The state of the move. While something is on its way, it is asked for every second. */
function useMove(ask: boolean): { view: MoveView | null; error: string | null; set: (v: MoveView) => void; again: () => Promise<void> } {
  const [view, setView] = useState<MoveView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async (server: boolean) => {
    try {
      const v = await api.get<MoveView>(server ? "/move?ask=1" : "/move");
      setView((old) => ({ ...v, ...(!server && old?.server !== undefined && { server: old.server }) }));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => void load(ask), [ask]);
  const waiting = view?.place === "unsure" || view?.place === "taking";
  useEffect(() => {
    if (!view?.job && !waiting) return;
    const timer = setInterval(() => void load(false), waiting && !view?.job ? 5_000 : 1_000);
    return () => clearInterval(timer);
  }, [!!view?.job, waiting]);
  return { view, error, set: setView, again: () => load(true) };
}

function Progress({ job }: { job: MoveJob }) {
  const steps = STEPS[job.kind];
  const now = steps.findIndex(([id]) => id === job.step);
  return (
    <ol className="steps" aria-live="polite">
      {steps.map(([id, label], i) => (
        <li key={id} className={i < now ? "done" : ""} aria-current={i === now ? "step" : undefined}>
          <span className="check" aria-hidden="true">{i < now ? "✓" : i + 1}</span>
          <span>{label}{i === now && (job.total > 0 ? <span className="muted"> {showSize(job.done)} of {showSize(job.total)}</span> : <span className="muted"> …</span>)}{i < now && <span className="sr"> (done)</span>}</span>
        </li>
      ))}
    </ol>
  );
}

/** Every step that moves or deletes everything asks for the password, because an open screen is not enough. */
function WithPassword({ button, danger, onSend }: { button: string; danger?: boolean; onSend: (password: string) => Promise<unknown> }) {
  const [password, setPassword] = useState("");
  const [busy, run] = useAction();
  return (
    <form className="row bottom" onSubmit={(e) => { e.preventDefault(); void run(async () => { await onSend(password); setPassword(""); }); }}>
      <Field label="Your password here">{(p) => <input {...p} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <Button type="submit" kind={danger ? "danger" : "primary"} busy={busy}>{button}</Button>
    </form>
  );
}

/** In the settings on the computer, once a server is connected. */
export function MoveOut({ name }: { name: string }) {
  const { view: v, error, set } = useMove(true);
  // The whole app looks different afterwards, so the page starts anew.
  const over = v !== null && v.place !== "here" && !v.job;
  useEffect(() => {
    if (over) location.assign("/");
  }, [over]);
  if (!v) return <Loading error={error} />;
  const there = v.server && !isEmpty(v.server.holds) ? v.server.holds : null;
  const fresh = isEmpty(v.holds);
  return (
    <section className="card" aria-labelledby="move">
      <h2 id="move">{fresh && there ? "Bring everything here" : "Move everything to your server"}</h2>
      {v.job ? <><p>{v.job.kind === "out" ? "You can go on working until the third step. Please keep the app open." : "Please keep the app open."}</p><Progress job={v.job} /></> : (
        <>
          {v.problem && <Notice kind="bad" title="Nothing was moved">{v.problem}</Notice>}
          {fresh && there ? (
            <>
              <p>{name} has {describeContent(there)}. This computer is still empty, so it can take over. Afterwards the server is emptied.</p>
              <WithPassword button="Bring everything here" onSend={async (password) => set(await api.post("/move/back", { password }))} />
            </>
          ) : fresh ? <p>There is nothing on this computer to move yet.</p> : (
            <>
              <p>Then your posts go out day and night, also when this computer is off, and you can open the app on your phone.</p>
              <ul>
                <li><strong>What moves:</strong> {describeContent(v.holds)}, and all settings. The keys of your channels travel locked.</li>
                <li><strong>This computer rests afterwards.</strong> Only one of the two works at a time, so nothing goes out twice.</li>
                <li><strong>You can bring everything back</strong> at any time, with whatever happened in between.</li>
              </ul>
              <WithPassword button="Move everything" onSend={async (password) => set(await api.post("/move/out", { password }))} />
              <details><summary>What is different on the server?</summary>
                <ul>
                  <li>You open the app at the address of your server, with the name and password that you chose there.</li>
                  <li>The server cannot use an AI model that runs on this computer, for example with Ollama.</li>
                  <li>Your channels stay connected. The server tries each one out right after the move and tells you if one does not work.</li>
                  <li>To connect a channel like Pinterest, YouTube, TikTok or X again later, its developer page needs the address of your server. The guide in the app shows it.</li>
                </ul>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}

function ServerNews({ s }: { s: ServerLook }) {
  if (isEmpty(s.holds)) return <Notice kind="warn" title="Your server is empty">Another computer may have fetched everything, or somebody emptied the server. If you are sure that no other copy works, you can use this one again, at the end of this page.</Notice>;
  return (
    <>
      <p>{s.waiting ? `${s.waiting} approved ${s.waiting === 1 ? "post waits" : "posts wait"} there.${s.next ? ` The next one goes out on ${showMoment(s.next)}.` : ""}` : "No approved post waits there."}</p>
      {s.checking ? <p className="muted">The server is trying out your channels right now.</p>
        : s.attention.length > 0 ? <Notice kind="warn" title="This needs your attention on the server"><ul>{s.attention.map((a) => <li key={a}>{a}</li>)}</ul></Notice>
          : <Notice kind="good">All channels work from your server.</Notice>}
    </>
  );
}

function ConnectAgain({ url, onDone }: { url: string; onDone: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [busy, run] = useAction();
  const toast = useToast();
  return (
    <details><summary>Connect the server again with a new code</summary>
      <p className="muted">Needed only when somebody disconnected this computer on the server. There, open Settings, then Your computer, and press Show a code.</p>
      <form className="row bottom" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post("/link", { url, code }); setCode(""); await onDone(); toast("Your server is connected."); }); }}>
        <Field label="Code">{(p) => <input {...p} required autoComplete="off" spellCheck={false} placeholder="ABCDE-FGHJK" value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
        <Button type="submit" busy={busy}>Connect</Button>
      </form>
    </details>
  );
}

/** Instead of the whole app, while another copy does the work. */
export function Elsewhere({ state, done }: { state: AppState; done: () => Promise<void> }) {
  const { view: v, error, set, again } = useMove(state.place === "there");
  const [busy, run] = useAction();
  const here = v?.place === "here" && !v.job && state.place !== "moving";
  useEffect(() => {
    if (here) void done();
  }, [here]);
  // The move may have ended while this page was open.
  const arrived = v?.place === "there" && !v.job && v.server === undefined;
  useEffect(() => {
    if (arrived) void again();
  }, [arrived]);
  // The other side ends this. Here nobody pressed anything, so the page looks by itself.
  useEffect(() => {
    if (state.place !== "moving" && state.place !== "home") return;
    const timer = setInterval(() => void done(), 3_000);
    return () => clearInterval(timer);
  }, [state.place]);
  const shell = (title: string, children: ReactNode) => (
    <Gate state={state} title={title} wide>
      {children}
      <p><Button kind="quiet" onClick={() => void run(async () => { await api.post("/auth/logout"); await done(); })}>Sign out</Button></p>
    </Gate>
  );
  if (!v) return shell("One moment", <Loading error={error} />);
  const wake = (whose: string) => (
    <details><summary>{whose} is gone for good</summary>
      <Notice kind="warn" title="Only if it can never start again">{`Otherwise both copies work, and your posts go out twice. This copy is from ${v.since ? showMoment(v.since) : "before the move"} and knows nothing of what happened since. Publishing stays stopped until you have looked through your planned posts.`}</Notice>
      <WithPassword danger button="Use this copy again" onSend={async (password) => { set(await api.post("/move/wake", { password })); await done(); }} />
    </details>
  );
  if (v.job) return shell(v.job.kind === "out" ? "Moving to your server" : "Coming back to this computer", <><p>Please keep the app open.</p><Progress job={v.job} /></>);
  if (state.place === "moving") return shell("Everything is being moved right now", <p>This takes a moment. The page goes on by itself.</p>);
  if (v.place === "home") return shell("Everything is on your computer", <><p>{v.name ?? "Your computer"} took everything back, and this server rests. It deletes its copy as soon as the computer says that everything arrived.</p>{wake("My computer")}</>);
  if (v.place === "unsure" || v.place === "taking") {
    return shell("Waiting for your server", (
      <>
        <p>{v.place === "unsure" ? "The connection broke at the last step. This copy rests until your server says whether it took over, so that nothing goes out twice." : "The connection broke at the last step. Everything is copied already. As soon as your server says that it has stopped, this computer goes on."}</p>
        <p>The app asks by itself every minute.</p>
        <div className="actions start"><Button kind="primary" busy={busy} onClick={() => void run(async () => set(await api.post("/move/again")))}>Ask now</Button></div>
        {v.url && <ConnectAgain url={v.url} onDone={again} />}
        {wake("My server")}
      </>
    ));
  }
  return shell("Your server does the work", (
    <>
      <p>Everything moved to {v.name}{v.since ? ` on ${showMoment(v.since)}` : ""}. The copy on this computer rests, so you can close it and switch the computer off.</p>
      {v.url && <p><a className="button primary" href={v.url} target="_blank" rel="noreferrer">Open {v.name}</a></p>}
      {v.server === undefined ? <Loading /> : v.server === null ? <Notice kind="bad" title="Your server does not answer properly">{v.problem}</Notice> : <ServerNews s={v.server} />}
      {v.server !== null && v.problem && <Notice kind="bad" title="Nothing was moved">{v.problem}</Notice>}
      <h2>Bring everything back</h2>
      <p>This computer takes over again, with whatever happened on the server in between. Afterwards the server is emptied, and planned posts go out only while this computer is on.</p>
      <WithPassword button="Bring everything back" onSend={async (password) => set(await api.post("/move/back", { password }))} />
      {v.url && <ConnectAgain url={v.url} onDone={again} />}
      {wake("My server")}
    </>
  ));
}

/** In the settings on the server. */
export function EmptyServer() {
  const { view: v, error, set } = useMove(false);
  const toast = useToast();
  if (!v) return <Loading error={error} />;
  return (
    <>
      {v.name && v.since && <p>Everything came from {v.name} on {showMoment(v.since)}. To bring it back, open the app on that computer.</p>}
      {!isEmpty(v.holds) && (
        <details><summary>Empty this server</summary>
          <Notice kind="warn" title="This cannot be undone">This deletes {describeContent(v.holds)}. Only your login, the connected computers and the list of people who get no email stay.</Notice>
          <WithPassword danger button="Delete everything here" onSend={async (password) => { set(await api.post("/move/empty", { password })); toast("This server is empty."); }} />
        </details>
      )}
    </>
  );
}

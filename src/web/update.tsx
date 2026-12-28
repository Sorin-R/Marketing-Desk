import { useEffect, useRef, useState } from "react";
import { SOURCE_URL } from "../shared/app.ts";
import type { UpdateView } from "../shared/update.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { showMoment } from "./format.ts";
import { Copy } from "./guide.tsx";
import { Icon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

/** In the menu, only when there is a new version. */
export function NewVersion() {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    // Not worth a message when it fails. It asks only this app, which looks at GitHub once a day.
    const look = () => void api.get<UpdateView>("/update").then((u) => setNext(u.next?.version ?? null), () => undefined);
    look();
    const timer = setInterval(look, 30 * 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!next) return null;
  return <Link to="/settings?tab=update" className="new-version" title={`Version ${next} is ready`}><Icon name="download" /><span>Version {next} is ready</span></Link>;
}

export function UpdateSettings() {
  const { state } = useApp();
  const { data: u, error, reload, set } = useLoad(() => api.get<UpdateView>("/update"), []);
  const [busy, run] = useAction();
  const toast = useToast();
  // While the app restarts it cannot answer. That is part of the update, not a problem.
  const started = useRef(false);
  if (u?.stage) started.current = true;
  else if (u && !error) started.current = false;
  const working = !!u?.stage || started.current;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void reload(), 2_000);
    return () => clearInterval(timer);
  }, [working, reload]);
  const changed = !!u && u.version !== state.version;
  useEffect(() => {
    // The screens of the new version come only with a fresh page.
    if (changed) location.reload();
  }, [changed]);
  if (!u) return <Loading error={error} />;
  const { next, last } = u;
  return (
    <section className="card" aria-labelledby="update">
      <h2 id="update">Updates {!working && (next ? <Badge tone="warn">New version</Badge> : u.lookedAt && <Badge tone="good">Newest version</Badge>)}</h2>
      <p>You have version {u.version}.{u.lookedAt && <span className="muted"> Last looked {showMoment(u.lookedAt)}.</span>}</p>
      {working ? (
        <div role="status"><Notice title={error ? "The app is starting again" : u.stage!}>{u.way === "server" ? "This can take ten minutes on a small server. " : ""}You can leave this page open. It goes on by itself.</Notice></div>
      ) : (
        <>
          {u.problem && <Notice kind="bad" title="The update did not work">{u.problem}</Notice>}
          {!u.problem && last && !last.ok && <Notice kind="warn" title={`The update${last.to && ` to ${last.to}`} did not work`}>{last.said} <span className="muted">{showMoment(last.at)}</span></Notice>}
          {last?.ok && last.to === u.version && !next && <Notice kind="good" title={`Updated from ${last.from} to ${last.to}`}>{showMoment(last.at)}</Notice>}
          {next && (
            <>
              <h3>Version {next.version} is ready</h3>
              <p className="muted">Published {showMoment(next.at)}. <a href={next.url} target="_blank" rel="noreferrer">See it on GitHub</a></p>
              {next.notes.trim() && <div className="release-notes" tabIndex={0} role="region" aria-label="What is new"><Markdown text={next.notes} /></div>}
              {u.ready ? <p>The app copies your data first, then starts the new version. If that one does not start, the old one comes back.</p> : <ByHand version={next.version} server={state.mode === "server"} />}
            </>
          )}
          <div className="actions start">
            {next && u.ready && <ConfirmButton kind="primary" tone="primary" busy={busy} question={`Update to version ${next.version} now? ${u.way === "server" ? "The app keeps working while your server prepares it, and stops for about a minute at the end." : "The app downloads it and then stops for about a minute."} A post that becomes due in that minute goes out right after it.`} confirm="Update and restart" onConfirm={() => void run(async () => set(await api.post<UpdateView>("/update")))}>Update and restart</ConfirmButton>}
            <Button busy={busy} onClick={() => void run(async () => { const now = await api.post<UpdateView>("/update/look"); set(now); if (!now.next) toast("You have the newest version."); })}>Look for a new version</Button>
          </div>
          {u.problem && next && u.ready && u.way === "server" && <ByHand version={next.version} server />}
        </>
      )}
      <label className="choice"><input type="checkbox" checked={u.daily} disabled={busy || working} onChange={(e) => { const daily = e.target.checked; void run(async () => set(await api.put<UpdateView>("/update", { daily }))); }} /> <span>Look for a new version once a day<br /><span className="help">The app asks the page of the project on GitHub. Nothing about you or your business is sent. It never updates without your press.</span></span></label>
    </section>
  );
}

function ByHand({ version, server }: { version: string; server: boolean }) {
  if (!server) return <p>This copy cannot update itself. If you use the package for Windows, download the new one, extract it and start it. If you use the source code, run <code>git pull</code> and start the app again. Your data stays.</p>;
  const file = `marketing-desk-${version}-server.tar.gz`;
  return (
    <>
      <p>This server needs one update by hand. After that, the button works here. Sign in to your server, go to the folder of the app, usually with <code>cd marketing-desk</code>, and enter these lines. Your data stays.</p>
      {[`curl -fLO ${SOURCE_URL}/releases/download/v${version}/${file}`, `tar xzf ${file} --strip-components=1 --no-same-owner`, "sh deploy/install.sh"].map((line) => <p key={line}><Copy text={line} /></p>)}
    </>
  );
}

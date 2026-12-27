import { useState } from "react";
import { utcToLocal } from "../../shared/time.ts";
import { BASIC_ACCESS, describeAccess, describeSchedule, type ToolDetail, type ToolEffect, type ToolReport, type ToolRunView, type ToolScheduleView } from "../../shared/tools.ts";
import { api, ApiError, errorText } from "../api.ts";
import { address, apiAddress } from "../here.ts";
import { useApp } from "../app.tsx";
import { showLocal, showMoment } from "../format.ts";
import { go, Link, usePath } from "../router.tsx";
import { changeTool, Checks, Effects, Inputs, Needs, Report, startValues, ToolBadge, ToolScreen } from "../tools.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";

export interface LinkState { server: { url: string; name: string; since: number } | null; devices: { id: number; name: string; createdAt: number; seenAt: number | null }[] }
interface Props { d: ToolDetail; set: (d: ToolDetail) => void; reload: () => Promise<void>; server: LinkState["server"] }

export function ToolPage({ id, part }: { id: string; part: "use" | "try" | "manage" }) {
  const { data: d, error, set, reload } = useLoad(() => api.get<ToolDetail>(`/tools/${id}`), [id, part]);
  const { data: link } = useLoad(() => api.get<LinkState>("/link"), []);
  if (!d) return <Loading error={error} />;
  const props: Props = { d, set, reload, server: link?.server ?? null };
  if (d.version === null || (part === "try" && d.draft !== null)) return <Try {...props} />;
  return part === "manage" ? <Manage {...props} /> : <Use {...props} />;
}

/* Using a tool that was kept */

function Use(p: Props) {
  const { d, server } = p;
  const { query } = usePath();
  const { state } = useApp();
  const [sending, setSending] = useState(false);
  const [later, setLater] = useState(false);
  const kept = query.has("kept") && state.mode === "computer" && server && !later;
  return (
    <>
      <div className="page-head">
        <div className="row"><h1>{d.manifest.name}</h1>{d.status !== "on" && <ToolBadge status={d.status} />}</div>
        <div className="actions">{d.draft !== null && <Link to={`/tools/${d.id}/try`} className="button">Try the new version</Link>}<Link to={`/tools/${d.id}/manage`} className="button">Manage</Link></div>
      </div>
      {kept && (d.status === "on" || d.onServer?.behind) && (
        <section className="card ai" aria-labelledby="there">
          <h2 id="there">{d.status === "moved" ? "Update it on your server too?" : "Install it on your server too?"}</h2>
          <p>{d.status === "moved" ? `The new version is saved here. ${server.name} still uses the older one.` : `On ${server.name} it works day and night, also when this computer is off.`}</p>
          <div className="actions start"><Button kind="primary" onClick={() => setSending(true)}>{d.status === "moved" ? "Update the server" : "Install it there"}</Button><Button onClick={() => setLater(true)}>Not now</Button></div>
        </section>
      )}
      {sending && <SendDialog {...p} onClose={() => setSending(false)} />}
      {d.status === "off" && <Notice title="This tool is switched off"><Link to={`/tools/${d.id}/manage`}>Switch it on in Manage</Link></Notice>}
      {d.status === "moved" && <Notice title="This tool works on your server">{server ? <a href={server.url + address(`/tools/${d.id}`)} target="_blank" rel="noreferrer">Open it on {server.name}</a> : "Connect your server again in Settings to manage it from here."}</Notice>}
      {d.status === "on" && (
        <>
          <Needs list={d.needs} />
          {d.mail?.problem && <Notice kind="bad" title={`${d.mail.waiting} emails wait`}>{d.mail.problem}</Notice>}
          {d.manifest.kind === "code" && <ToolScreen id={d.id} manifest={d.manifest} trial={false} base={`/tools/${d.id}`} />}
          {d.manifest.kind === "recipe" && <Recipe d={d} trial={false} />}
          {d.manifest.kind === "connector" && <p>{d.manifest.description} You find it in <Link to="/channels">Channels</Link>, and in every new post.</p>}
        </>
      )}
    </>
  );
}

function Recipe({ d, trial }: { d: ToolDetail; trial: boolean }) {
  const m = trial ? (d.draftManifest ?? d.manifest) : d.manifest;
  const [busy, run] = useAction();
  return (
    <section className="card">
      <p>{m.description}</p>
      {m.schedules.length > 0 && <p>{(trial ? m.schedules : d.schedules).map((s) => describeSchedule(s)).join(". ")}.</p>}
      <details><summary>What the assistant is told</summary><p className="post-text">{m.recipe!.instructions}</p></details>
      <p className="muted">It works in its own chat. Everything it prepares waits for your approval.</p>
      <div className="actions start"><Button kind="primary" busy={busy} onClick={() => void run(async () => { const r = await api.post<{ chat: number }>(`/tools/${d.id}/run`, { action: "run", trial }); go(`/chat/${r.chat}`); })}>Run it now</Button></div>
    </section>
  );
}

/* Trying a new version */

function Try({ d, set, reload }: Props) {
  const m = d.draftManifest ?? d.manifest;
  const { reload: reloadApp } = useApp();
  const [outbox, setOutbox] = useState<ToolEffect[]>([]);
  const [keeping, setKeeping] = useState(false);
  const [busy, run] = useAction();
  const ok = d.draftReport?.ok === true;
  const first = d.version === null;
  return (
    <>
      <div className="page-head">
        <div className="row"><h1>{m.name}</h1><Badge tone="warn">Trial of version {d.draft}</Badge></div>
        <div className="actions">
          <ConfirmButton busy={busy} question={first ? `Delete “${m.name}”?` : `Delete version ${d.draft}? The version in use stays as it is.`} confirm="Delete" onConfirm={() => void run(async () => { await api.delete(`/tools/${d.id}/draft`); await reloadApp(); go(first ? "/tools" : `/tools/${d.id}`, { force: true }); })}>{first ? "Delete the tool" : "Delete this version"}</ConfirmButton>
          <Button onClick={() => changeTool(m.name, d.id)}>Change the tool</Button>
          <Button kind="primary" disabled={!ok} onClick={() => setKeeping(true)}>{first ? "Keep the tool" : "Keep this version"}</Button>
        </div>
      </div>
      {ok && m.kind === "code" && <Notice title="Try it here">{first ? "The people and numbers are invented." : "You see a copy of your real data. Your real data does not change."} {m.permissions.email ? "Nothing is sent, except a test email to your own address after you confirm it." : "Nothing is sent."}</Notice>}
      {d.draftReport && <Report report={d.draftReport} />}
      {d.draftReport && !ok && <div className="actions start"><Button kind="primary" onClick={() => changeTool(m.name, d.id)}>Ask the chat to repair it</Button><Button busy={busy} onClick={() => void run(async () => { await api.post(`/tools/${d.id}/check`); await reload(); })}>Check again</Button></div>}
      {ok && (
        <>
          {outbox.length > 0 && <section className="card" aria-labelledby="outbox"><div className="row between"><h2 id="outbox">This would go out</h2><Button kind="quiet" onClick={() => setOutbox([])}>Clear</Button></div><Effects list={outbox} /></section>}
          {m.kind === "connector" && <p>This tool adds {m.connector!.name} to your channels. After you keep it, connect your account in Channels. Nothing is posted until you approve a post.</p>}
          {m.kind === "recipe" && <Recipe d={d} trial />}
          {m.kind === "code" && (
            <>
              {m.permissions.email && <Needs list={d.needs.filter((n) => /mail account/.test(n))} />}
              {m.permissions.web && (
                <label className="choice"><input type="checkbox" checked={d.options.trialWeb === true} disabled={busy} onChange={(e) => void run(async () => set(await api.put(`/tools/${d.id}/options`, { trialWeb: e.target.checked })))} /> <span>Really contact {m.permissions.web.map((h) => (h.startsWith("{") ? "your own address" : h)).join(", ")} while trying<br /><span className="muted">Without this, the tool gets empty answers from the internet. Anything it sends still asks you first.</span></span></label>
              )}
              {m.settings.length > 0 && <details open={d.needs.some((n) => /tool's settings/.test(n))}><summary>Settings of this tool</summary><SettingsForm d={d} set={set} trial /></details>}
              <ToolScreen id={d.id} manifest={m} trial base={`/tools/${d.id}/try`} onOutbox={(list) => setOutbox(list)} />
            </>
          )}
        </>
      )}
      {keeping && <KeepDialog d={d} onClose={() => setKeeping(false)} />}
    </>
  );
}

function KeepDialog({ d, onClose }: { d: ToolDetail; onClose: () => void }) {
  const m = d.draftManifest!;
  const { reload } = useApp();
  const [busy, run] = useAction();
  const toast = useToast();
  const access = describeAccess(m);
  const fresh = new Set(d.newAccess);
  const update = d.version !== null;
  const keep = () => run(async () => {
    await api.post(`/tools/${d.id}/keep`, { version: d.draft, access });
    await reload();
    toast(update ? "The new version is in use." : `${m.name} is in your menu.`);
    go(`/tools/${d.id}?kept`, { force: true });
  });
  return (
    <Dialog title={update ? `Use version ${d.draft} of ${m.name}?` : `Keep ${m.name}?`} onClose={onClose} wide>
      <section><h3>It may do this</h3><ul className="access"><li>{BASIC_ACCESS}</li>{access.map((a) => <li key={a}>{a} {update && fresh.has(a) && <Badge tone="warn">New</Badge>}</li>)}</ul></section>
      {m.actions.some((a) => a.sends) && <p>Before anything goes out, you see it and confirm it.</p>}
      {m.schedules.length > 0 && <section><h3>It works by itself</h3><ul className="access">{m.schedules.map((s, i) => <li key={i}>{s.title}: {describeSchedule(s)}</li>)}</ul><p className="muted">You can change or switch off the times in Manage.</p></section>}
      {m.permissions.email && <p>It sends at most {d.options.dailyEmails} emails a day. People who ask for no more email are always left out.</p>}
      {!update && m.kind === "code" && <p className="muted">The invented data of the trial is removed. The tool starts empty.</p>}
      <div className="actions"><Button onClick={onClose}>Not yet</Button><Button kind="primary" busy={busy} onClick={() => void keep()}>{fresh.size && update ? "Allow this and use it" : access.length ? "Allow this and keep it" : "Keep it"}</Button></div>
    </Dialog>
  );
}

function SettingsForm({ d, set, trial }: { d: ToolDetail; set: (d: ToolDetail) => void; trial?: boolean }) {
  const fields = (trial ? (d.draftManifest ?? d.manifest) : d.manifest).settings;
  const secret = (key: string) => fields.find((f) => f.key === key)?.type === "secret";
  const [values, setValues] = useState(() => startValues(fields, Object.fromEntries(Object.entries(d.settings).map(([k, v]) => [k, secret(k) ? "" : v]))));
  const [busy, run] = useAction();
  const toast = useToast();
  const shown = fields.map((f) => (f.type === "secret" && d.settings[f.key] ? { ...f, required: false, placeholder: "Saved. Type to replace it." } : f));
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { set(await api.put(`/tools/${d.id}/settings`, values)); setValues((v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, secret(k) ? "" : x]))); toast("Saved."); }); }}>
      <Inputs fields={shown} values={values} onChange={setValues} />
      {fields.some((f) => f.type === "secret") && <p className="help">Passwords and keys are stored encrypted. The tool and the AI never see them. The app adds them to a request only when it goes to an address on the tool's access list.</p>}
      <div className="actions start"><Button type="submit" busy={busy}>Save settings</Button></div>
    </form>
  );
}

/* Managing */

function Manage(p: Props) {
  const { d, set, reload, server } = p;
  const { accounts, reload: reloadApp, state } = useApp();
  const [busy, run] = useAction();
  const [sending, setSending] = useState(false);
  const toast = useToast();
  const { data: runs } = useLoad(() => api.get<ToolRunView[]>(`/tools/${d.id}/runs`), [d]);
  const change = (work: () => Promise<ToolDetail>, text: string) => void run(async () => { set(await work()); await reloadApp(); toast(text); });
  const m = d.manifest;
  // While it works on the server, its settings, times and mail account are set there.
  const here = d.status !== "moved";
  const mail = accounts.filter((a) => a.network === "email");
  const saveOptions = (options: object) => change(() => api.put(`/tools/${d.id}/options`, options), "Saved.");
  return (
    <>
      <div className="page-head">
        <div className="row"><h1>{m.name}</h1><ToolBadge status={d.status} /></div>
        <div className="actions"><Button onClick={() => changeTool(m.name, d.id)}>Change it in the chat</Button><Link to={`/tools/${d.id}`} className="button">Open the tool</Link></div>
      </div>
      {d.status === "on" && <Needs list={d.needs} />}
      <section className="card" aria-labelledby="state">
        <h2 id="state">Where it works</h2>
        {d.status === "moved" ? <p>It works on your server{server && ` ${server.name}`}. It is switched off on this computer, so nothing goes out twice.{d.onServer?.behind && " The server has an older version."} {server && <a href={server.url + address(`/tools/${d.id}/manage`)} target="_blank" rel="noreferrer">Change its settings there</a>}</p>
          : <p>{d.status === "on" ? `It is on, ${state.mode === "server" ? "on this server" : "on this computer"}.` : "It is off. Nothing runs and nothing is sent."}</p>}
        <div className="actions start">
          {d.status !== "moved" && <Button busy={busy} onClick={() => change(() => api.post(`/tools/${d.id}/status`, { on: d.status !== "on" }), d.status === "on" ? "Switched off." : "Switched on.")}>{d.status === "on" ? "Switch off" : "Switch on"}</Button>}
          {state.mode === "computer" && server && d.status !== "off" && <Button busy={busy} onClick={() => setSending(true)}>{d.status === "moved" ? "Send this version to the server" : "Install it on your server"}</Button>}
          {d.status === "moved" && server && <ConfirmButton kind="normal" busy={busy} question="Bring it back to this computer? It is switched off on the server first. Its data comes back with it." confirm="Bring it back" onConfirm={() => change(() => api.post(`/tools/${d.id}/return`), "It works on this computer again.")}>Bring it back</ConfirmButton>}
        </div>
        {state.mode === "computer" && !server && <p className="muted">Do you have a server? <Link to="/settings?tab=server">Connect it</Link>, and tools can work there day and night.</p>}
      </section>
      {sending && <SendDialog {...p} onClose={() => setSending(false)} />}
      {here && m.settings.length > 0 && m.kind !== "connector" && <section className="card" aria-labelledby="set"><h2 id="set">Settings</h2><SettingsForm d={d} set={set} /></section>}
      <section className="card" aria-labelledby="access">
        <h2 id="access">What it may do</h2>
        <ul className="access"><li>{BASIC_ACCESS}</li>{describeAccess(m).map((a) => <li key={a}>{a}</li>)}</ul>
        <p className="muted">It cannot do anything else. A new version that needs more has to ask you first.</p>
      </section>
      {here && d.schedules.length > 0 && (
        <section className="card" aria-labelledby="times">
          <h2 id="times">Works by itself</h2>
          {d.schedules.map((s) => <Schedule key={JSON.stringify(s)} s={s} busy={busy} save={(change) => saveOptions({ schedules: { [s.key]: change } })} />)}
        </section>
      )}
      {here && m.permissions.email && (
        <section className="card" aria-labelledby="mail">
          <h2 id="mail">Email</h2>
          {d.mail && d.mail.waiting > 0 && <p>{d.mail.waiting} {d.mail.waiting === 1 ? "email waits" : "emails wait"} to be sent. {d.mail.problem}</p>}
          <form className="stack" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); saveOptions({ dailyEmails: Number(f.get("daily")), emailAccountId: Number(f.get("account")) || null }); }}>
            <div className="form-grid">
              <Field label="Mail account">{(x) => <select {...x} name="account" defaultValue={d.options.emailAccountId ?? ""}><option value="">{mail.length ? "The first one that works" : "None is connected"}</option>{mail.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>}</Field>
              <Field label="At most this many emails a day" help="Your mail provider has its own limit too. The rest waits until the next day.">{(x) => <input {...x} name="daily" type="number" min={1} max={50000} required defaultValue={d.options.dailyEmails} />}</Field>
            </div>
            <div className="actions start"><Button type="submit" busy={busy}>Save</Button><Link to="/settings?tab=email">People who get no email</Link></div>
          </form>
        </section>
      )}
      <section aria-labelledby="versions">
        <h2 id="versions">Versions</h2>
        <ul className="list">
          {d.versions.map((v) => (
            <li key={v.version} className="row">
              <strong>Version {v.version}</strong><span className="grow">{v.note}</span><span className="muted">{showMoment(v.createdAt)}</span>
              {v.version === d.version ? <Badge tone="good">In use</Badge> : v.version === d.draft ? <Link to={`/tools/${d.id}/try`}>Try it</Link> : v.approved && (
                <ConfirmButton busy={busy} question={`Go back to version ${v.version}? Your data stays. You can return to version ${d.version} at any time.`} confirm="Go back" onConfirm={() => change(() => api.post(`/tools/${d.id}/version`, { version: v.version }), `Version ${v.version} is in use.`)}>Go back to this one</ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      </section>
      {runs && runs.length > 0 && (
        <section aria-labelledby="done">
          <h2 id="done">What it did</h2>
          <ul className="list">{runs.slice(0, 20).map((r) => <li key={r.id} className="row"><span className="when">{showMoment(r.at)}</span><span>{r.action}</span><span className={`grow ${r.status === "failed" ? "bad-text" : "muted"}`}>{r.message}</span>{r.source !== "user" && <Badge tone="plain">{r.source === "schedule" ? "By itself" : "Assistant"}</Badge>}</li>)}</ul>
        </section>
      )}
      <section aria-labelledby="share">
        <h2 id="share">Share or delete</h2>
        <p>The file contains the tool, without your data, settings or passwords.</p>
        <div className="actions start">
          <a className="button" href={apiAddress(`/tools/${d.id}/package?download`)} download>Save as a file</a>
          <ConfirmButton busy={busy} question={`Delete “${m.name}” with all its data and versions?${d.status === "moved" ? " The copy on your server stays." : ""} This cannot be undone.`} confirm="Delete the tool" onConfirm={() => void run(async () => { await api.delete(`/tools/${d.id}`); await reloadApp(); go("/tools"); })}>Delete the tool</ConfirmButton>
          <Button kind="quiet" busy={busy} onClick={() => void run(async () => { const r = await api.post<ToolReport>(`/tools/${d.id}/check`); await reload(); toast(r.ok ? "It passes all checks." : `It fails: ${r.checks.find((c) => c.status === "fail")!.name}`, !r.ok); })}>Test it again</Button>
        </div>
      </section>
    </>
  );
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
function Schedule({ s, busy, save }: { s: ToolScheduleView; busy: boolean; save: (change: object) => void }) {
  const { settings } = useApp();
  const [at, setAt] = useState(s.at ?? "09:00");
  return (
    <div className="stack">
      <div className="row"><strong className="grow">{s.title}</strong><span className="muted">{s.nextAt ? `Next: ${showLocal(utcToLocal(s.nextAt, settings.timezone))}` : "Off"}</span></div>
      <label className="choice"><input type="checkbox" checked={s.on} disabled={busy} onChange={(e) => save({ on: e.target.checked })} /> {describeSchedule(s)}</label>
      {s.on && s.every !== "hour" && (
        <div className="row bottom">
          {s.every === "week" && <Field label="Day">{(p) => <select {...p} value={s.weekday ?? 1} disabled={busy} onChange={(e) => save({ weekday: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select>}</Field>}
          {s.every === "month" && <Field label="Day of the month">{(p) => <select {...p} value={s.day ?? 1} disabled={busy} onChange={(e) => save({ day: Number(e.target.value) })}>{Array.from({ length: 28 }, (_, i) => <option key={i}>{i + 1}</option>)}</select>}</Field>}
          <Field label="Time">{(p) => <input {...p} type="time" required value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
          <Button busy={busy} disabled={!at || at === (s.at ?? "09:00")} onClick={() => save({ at })}>Save time</Button>
        </div>
      )}
      {s.on && s.sends && (
        <label className="choice"><input type="checkbox" checked={s.askFirst} disabled={busy} onChange={(e) => save({ askFirst: e.target.checked })} /> <span>Ask me before anything goes out<br /><span className="muted">{s.askFirst ? "It prepares everything and waits for your yes on Home." : "It sends by itself, without asking. The daily limit and the list of people who get no email still apply."}</span></span></label>
      )}
    </div>
  );
}

function SendDialog({ d, reload, server, onClose }: Props & { onClose: () => void }) {
  const { reload: reloadApp } = useApp();
  const [withData, setWithData] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; changed: boolean } | null>(null);
  const [result, setResult] = useState<{ report: ToolReport; needs: string[] } | null>(null);
  const first = d.status !== "moved";
  const send = async (force: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ report: ToolReport; needs: string[] }>(`/tools/${d.id}/send`, { withData, force });
      setResult(r);
    } catch (e) {
      setError({ text: errorText(e), changed: e instanceof ApiError && e.status === 409 && /changed on the server/.test(e.message) });
    }
    await Promise.all([reload(), reloadApp()]);
    setBusy(false);
  };
  if (result) {
    return (
      <Dialog title={result.report.ok ? "It works on your server" : "The server did not accept it"} onClose={onClose} wide>
        {result.report.ok ? <Notice kind="good">The server tested it and switched it on. It is now off on this computer, so nothing goes out twice.</Notice> : <><p>The checks failed there. Nothing changed, and the tool still works as before.</p><Checks list={result.report.checks.filter((c) => c.status === "fail")} /></>}
        {result.report.ok && result.needs.length > 0 && <Notice kind="warn" title="Do this on the server"><ul>{result.needs.map((n) => <li key={n}>{n}</li>)}</ul></Notice>}
        <div className="actions">{result.report.ok && <a className="button" href={server!.url + address(`/tools/${d.id}`)} target="_blank" rel="noreferrer">Open it there</a>}<Button kind="primary" onClick={onClose}>Close</Button></div>
      </Dialog>
    );
  }
  return (
    <Dialog title={first ? `Install ${d.manifest.name} on your server` : "Update your server"} onClose={() => !busy && onClose()} wide>
      <p>{server?.name} tests the tool again and then switches it on. {first && "From then on it works there, and is off on this computer."}</p>
      <section><h3>It may do this there</h3><ul className="access"><li>{BASIC_ACCESS}</li>{describeAccess(d.manifest).map((a) => <li key={a}>{a}</li>)}</ul></section>
      {first && <label className="choice"><input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} /> <span>Take its data, settings and history along<br /><span className="muted">Without this it starts empty there. The list of people who get no email always goes along.</span></span></label>}
      {error && <Notice kind="bad">{error.text}{error.changed && " If you go on, the version there is replaced. You can go back to it on the server."}</Notice>}
      <div className="actions"><Button disabled={busy} onClick={onClose}>Cancel</Button>{error?.changed ? <Button kind="danger" busy={busy} onClick={() => void send(true)}>Replace it there</Button> : <Button kind="primary" busy={busy} onClick={() => void send(false)}>{busy ? "Testing it there" : first ? "Install it" : "Update"}</Button>}</div>
    </Dialog>
  );
}

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { ToolAction, ToolActionResult, ToolBlock, ToolButton, ToolCheck, ToolDetail, ToolEffect, ToolField, ToolManifest, ToolReport, ToolRequestView, ToolStatus } from "../shared/tools.ts";
import { api, errorText } from "./api.ts";
import type { Added } from "./attach.tsx";
import { useApp } from "./app.tsx";
import { showMoment } from "./format.ts";
import { Markdown } from "./Markdown.tsx";
import { go, Link, usePath, useUnsaved } from "./router.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Notice, useLoad, useToast } from "./ui.tsx";

export const TOOL_STATUS: Record<ToolStatus, ["good" | "warn" | "bad" | "info" | "plain", string]> = { draft: ["warn", "Not kept yet"], on: ["good", "On"], off: ["plain", "Off"], moved: ["info", "On your server"] };
export const ToolBadge = ({ status }: { status: ToolStatus }) => <Badge tone={TOOL_STATUS[status][0]}>{TOOL_STATUS[status][1]}</Badge>;

/** Opens the chat with a message that is sent at once, or that the person finishes first. */
export const askChat = (text: string, send = false, added: Added[] = []) => go("/chat", { state: { ask: text, send, added } });
export const changeTool = (name: string, id: string) => askChat(`Change the tool “${name}” (${id}): `);

export function Needs({ list }: { list: string[] }) {
  if (!list.length) return null;
  const where = (t: string) => (/open Channels/.test(t) ? <Link to="/channels">Open Channels</Link> : /in Settings/.test(t) ? <Link to="/settings">Open Settings</Link> : null);
  return <Notice kind="warn" title="Still to do"><ul>{list.map((t) => <li key={t}>{t} {where(t)}</li>)}</ul></Notice>;
}

/* What leaves the app */

const people = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`;
export function effectSummary(list: ToolEffect[]): string {
  const mails = list.reduce((n, e) => n + (e.kind === "email" ? e.count : 0), 0);
  const web = [...new Set(list.flatMap((e) => (e.kind === "web" ? [e.host] : [])))];
  const posts = list.filter((e) => e.kind === "post").length;
  return [mails && people(mails), web.length && `data to ${web.join(", ")}`, posts && `${posts} new ${posts === 1 ? "post" : "posts"} for your approval`].filter(Boolean).join(" and ");
}

export function Effects({ list }: { list: ToolEffect[] }) {
  return (
    <ul className="approve-list">
      {list.map((e, i) => (
        <li key={i}>
          {e.kind === "email" && (
            <>
              <div className="row"><strong>{people(e.count)}</strong><span className="muted grow">to {e.to.slice(0, 4).join(", ")}{e.count > 4 && ` and ${e.count - 4} more`}</span></div>
              {e.to.length > 4 && <details><summary>Show the addresses</summary><p className="post-text help">{e.to.join("\n")}{e.count > e.to.length && `\n… and ${e.count - e.to.length} more`}</p></details>}
              <p className="post-title">{e.subject}</p>
              <p className="post-text">{e.text}</p>
              {e.count > 1 && <p className="help">This is the letter to {e.to[0]}. A link or address for stopping these emails is added at the end.</p>}
              {e.skipped > 0 && <p className="help">{e.skipped} {e.skipped === 1 ? "person is" : "people are"} left out, because they asked for no more email or already got this one.</p>}
            </>
          )}
          {e.kind === "web" && (
            <>
              <div className="row"><strong>Data to {e.host}</strong><span className="muted grow">{e.method} {e.url}</span></div>
              {e.body && <pre className="data">{e.body}</pre>}
            </>
          )}
          {e.kind === "post" && (
            <>
              <div className="row"><strong>A new post</strong><span className="muted">It waits for your approval</span></div>
              {e.title && <p className="post-title">{e.title}</p>}
              <p className="post-text">{e.text}</p>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The last look before something leaves: the exact letters and data. */
export function RequestDialog({ request: r, onClose, onDone }: { request: ToolRequestView; onClose: () => void; onDone: (result: ToolActionResult | null) => void }) {
  const { settings } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = r.source === "user";
  const answer = async (yes: boolean) => {
    setBusy(true);
    try {
      const result = await api.post<ToolActionResult>(`/tools/requests/${r.id}`, { yes });
      onDone(yes ? result : null);
    } catch (e) {
      setBusy(false);
      setError(errorText(e));
    }
  };
  // Closing the window of something I just started means no. A request of the assistant or a schedule goes on waiting.
  const close = () => (busy ? undefined : error ? onDone(null) : mine ? void answer(false) : onClose());
  return (
    <Dialog title={r.actionTitle} onClose={close} wide>
      <p>{r.source === "assistant" ? "The assistant prepared this. " : r.source === "schedule" ? "This was prepared by a schedule. " : ""}Nothing has left the app yet. {r.preview.partial ? "This is what goes out first:" : "This is exactly what goes out:"}</p>
      {r.input.length > 0 && <dl className="facts">{r.input.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
      <Effects list={r.preview.effects} />
      {r.preview.partial && <Notice>The tool needs an answer from outside before it can go on. If it then wants to send anything that is not shown here, it is stopped.</Notice>}
      {settings.paused && <Notice kind="warn">Publishing is stopped. Start it again before you send this.</Notice>}
      {error && <Notice kind="bad">{error}</Notice>}
      <div className="actions">
        {error ? <Button onClick={() => onDone(null)}>Close</Button> : (
          <>
            {!mine && <Button kind="quiet" disabled={busy} onClick={onClose}>Decide later</Button>}
            <Button disabled={busy} onClick={() => void answer(false)}>{mine ? "Cancel" : "Do not send"}</Button>
            <Button kind="primary" busy={busy} disabled={settings.paused} onClick={() => void answer(true)}>Send {effectSummary(r.preview.effects)}</Button>
          </>
        )}
      </div>
    </Dialog>
  );
}

const REQUEST_STATE: Record<ToolRequestView["state"], ["good" | "warn" | "bad" | "info" | "plain", string]> = { waiting: ["warn", "Waits for your yes"], running: ["info", "Sending"], done: ["good", "Done"], failed: ["bad", "Did not work"], declined: ["plain", "Not sent"] };
export function RequestCard({ request: r, onChange }: { request: ToolRequestView; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  return (
    <article className="post-card">
      <div className="row"><h3 className="grow">{r.actionTitle}</h3><Badge tone={REQUEST_STATE[r.state][0]}>{REQUEST_STATE[r.state][1]}</Badge></div>
      <p>{r.toolName} wants to send {effectSummary(r.preview.effects)}.</p>
      {r.state !== "waiting" && r.result && <p className="muted">{r.result}</p>}
      <p className="muted">{r.source === "schedule" ? "Prepared by a schedule" : "Prepared by the assistant"}, {showMoment(r.createdAt)}</p>
      {r.state === "waiting" && <div className="actions start"><Button kind="primary" onClick={() => setOpen(true)}>Look and decide</Button></div>}
      {open && <RequestDialog request={r} onClose={() => setOpen(false)} onDone={(x) => { setOpen(false); if (x) toast((x as { message: string }).message); onChange(); }} />}
    </article>
  );
}

/** In the chat. It looks up its own state, so an old chat shows what is true now. */
export function LiveRequest({ id }: { id: number }) {
  const { data, reload } = useLoad(() => api.get<ToolRequestView>(`/tools/requests/${id}`), [id]);
  return data && <RequestCard request={data} onChange={() => void reload()} />;
}

/* Checks */

const MARK = { pass: "✓", warn: "!", fail: "×" } as const;
export function Checks({ list }: { list: ToolCheck[] }) {
  return <ul className="checks">{list.map((c) => <li key={c.name} className={c.status}><span className="mark" aria-label={c.status === "pass" ? "Passed" : c.status === "warn" ? "Note" : "Failed"}>{MARK[c.status]}</span><div><strong>{c.name}</strong><p className="post-text">{c.message}</p></div></li>)}</ul>;
}
export function Report({ report }: { report: ToolReport }) {
  const failed = report.checks.filter((c) => c.status === "fail");
  if (!report.ok) return <><Notice kind="bad" title="Blocked by the checks">This version cannot be used until the problems below are solved.</Notice><Checks list={failed} /></>;
  return <details><summary>Passed all {report.checks.length} checks</summary><div className="test"><Checks list={report.checks} /></div></details>;
}

/** In the chat, below the answer that built or changed a tool. */
export function LiveTool({ id }: { id: string }) {
  const { data: d, error } = useLoad(() => api.get<ToolDetail>(`/tools/${id}`), [id]);
  if (error) return <p className="muted">This tool was deleted.</p>;
  if (!d) return null;
  const m = d.draftManifest ?? d.manifest;
  const blocked = d.draftReport && !d.draftReport.ok;
  return (
    <article className="post-card">
      <div className="row"><h3 className="grow">{m.name}</h3>{blocked ? <Badge tone="bad">Blocked by the checks</Badge> : d.draft !== null && d.version !== null ? <Badge tone="warn">New version to try</Badge> : <ToolBadge status={d.status} />}</div>
      <p>{m.description}</p>
      {blocked && <Checks list={d.draftReport!.checks.filter((c) => c.status === "fail")} />}
      <div className="actions start">
        {d.draft !== null && <Link to={`/tools/${id}/try`} className={`button ${blocked ? "" : "primary"}`}>{blocked ? "See the details" : "Try it"}</Link>}
        {d.version !== null && <Link to={`/tools/${id}`} className={`button ${d.draft === null ? "primary" : ""}`}>Open the tool</Link>}
      </div>
    </article>
  );
}

/* Forms */

type Values = Record<string, string | boolean>;
type Options = Record<string, { value: string; label: string }[]>;
export const startValues = (fields: ToolField[], values: Record<string, unknown> = {}, options: Options = {}): Values =>
  Object.fromEntries(fields.map((f) => {
    const v = values[f.key] ?? f.value;
    if (f.type === "checkbox") return [f.key, v === true || v === "true"];
    const list = f.type === "select" ? (options[f.key] ?? f.options ?? []) : [];
    return [f.key, v === undefined || v === null ? (f.required ? (list[0]?.value ?? "") : "") : String(v)];
  }));

export function Inputs({ fields, values, options = {}, onChange }: { fields: ToolField[]; values: Values; options?: Options; onChange: (v: Values) => void }) {
  return fields.map((f) => {
    const set = (v: string | boolean) => onChange({ ...values, [f.key]: v });
    if (f.type === "checkbox") return <label key={f.key} className="choice"><input type="checkbox" required={f.required} checked={values[f.key] === true} onChange={(e) => set(e.target.checked)} /> <span>{f.label}{f.help && <><br /><span className="muted">{f.help}</span></>}</span></label>;
    const list = options[f.key] ?? f.options ?? [];
    const text = String(values[f.key] ?? "");
    return (
      <Field key={f.key} label={f.required || f.type === "select" ? f.label : `${f.label} (optional)`} help={f.help}>
        {(p): ReactNode =>
          f.type === "textarea" ? <textarea {...p} rows={5} required={f.required} placeholder={f.placeholder} value={text} onChange={(e) => set(e.target.value)} />
          : f.type === "select" ? <select {...p} required={f.required} value={text} onChange={(e) => set(e.target.value)}>{!list.some((o) => o.value === text) && <option value={text}>{text || "Choose"}</option>}{list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          : <input {...p} type={f.type === "secret" ? "password" : f.type === "number" ? "number" : f.type === "datetime" ? "datetime-local" : "text"} step={f.type === "number" ? "any" : undefined} inputMode={f.type === "url" ? "url" : undefined} autoComplete={f.type === "secret" ? "new-password" : "off"} spellCheck={f.type === "text"} required={f.required} placeholder={f.placeholder} value={text} onChange={(e) => set(e.target.value)} />}
      </Field>
    );
  });
}

/* A tool's own pages */

type Act = (key: string, action: string, input: Record<string, unknown>) => Promise<boolean>;
type Open = (page: string, params: Record<string, unknown>) => void;
interface Using { act: Act; open: Open; working: string | null; actions: ToolAction[]; onDirty: (key: string, dirty: boolean) => void }

function ToolForm({ block: b, name, use }: { block: Extract<ToolBlock, { type: "form" }>; name: string; use: Using }) {
  const fields = use.actions.find((a) => a.id === b.action)!.input.filter((f) => f.type !== "hidden" && !(f.key in (b.fixed ?? {})));
  const start = startValues(fields, b.values, b.options);
  const [values, setValues] = useState(start);
  const dirty = JSON.stringify(values) !== JSON.stringify(start);
  const { onDirty } = use;
  useEffect(() => {
    onDirty(name, dirty);
    return () => onDirty(name, false);
  }, [onDirty, name, dirty]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await use.act(name, b.action, { ...b.values, ...values, ...b.fixed })) setValues(start);
  };
  return (
    <form className="card" onSubmit={(e) => void submit(e)}>
      {b.title && <h2>{b.title}</h2>}
      <Inputs fields={fields} values={values} options={b.options} onChange={setValues} />
      <div className="actions start"><Button kind="primary" type="submit" busy={use.working === name} disabled={use.working !== null}>{b.submit || use.actions.find((a) => a.id === b.action)!.title}</Button></div>
    </form>
  );
}

function ToolPress({ b, name, use, small }: { b: ToolButton; name: string; use: Using; small?: boolean }) {
  const press = () => (b.action ? void use.act(name, b.action, b.input ?? {}) : b.page ? use.open(b.page, b.params ?? {}) : undefined);
  // Deleting is never the loudest button on a tool's page. The question after it is red enough.
  const kind = small ? "quiet" : b.style === "danger" ? "normal" : (b.style ?? "normal");
  const state = { busy: use.working === name, disabled: use.working !== null };
  return b.ask ? <ConfirmButton kind={kind} {...state} question={b.ask} confirm={b.label} onConfirm={press}>{b.label}</ConfirmButton> : <Button kind={kind} {...state} onClick={press}>{b.label}</Button>;
}

const show = (v: unknown) => (typeof v === "number" ? v.toLocaleString() : v === true ? "Yes" : v === false ? "No" : String(v ?? ""));
function Block({ block: b, name, use }: { block: ToolBlock; name: string; use: Using }) {
  if (b.type === "text") return <Markdown text={b.text} />;
  if (b.type === "notice") return <Notice kind={b.tone}>{b.text}</Notice>;
  if (b.type === "stats") return <dl className="stats">{b.items.map((s) => <div key={s.label}><dt>{s.label}</dt><dd>{show(s.value)}</dd></div>)}</dl>;
  if (b.type === "bars") {
    // One series, so one colour and no legend. Every value is written beside its bar.
    const top = Math.max(...b.items.map((i) => i.value), 0) || 1;
    return (
      <section>
        {b.title && <h2>{b.title}</h2>}
        <ul className="bars">{b.items.map((i, n) => <li key={n}><span>{i.label}</span><span className="track" aria-hidden><i style={{ width: `${(Math.max(i.value, 0) / top) * 100}%`, minWidth: i.value > 0 ? 2 : 0 }} /></span><span className="value">{i.value.toLocaleString()}</span></li>)}</ul>
      </section>
    );
  }
  if (b.type === "card") return <article className="card">{b.title && <h2>{b.title}</h2>}<Markdown text={b.text} /></article>;
  if (b.type === "form") return <ToolForm key={JSON.stringify([b.values, b.fixed])} block={b} name={name} use={use} />;
  if (b.type === "buttons") return <div className="actions start">{b.items.map((x, i) => <ToolPress key={i} b={x} name={`${name}-${i}`} use={use} />)}</div>;
  const buttons = b.rows.some((r) => r.buttons);
  return (
    <section>
      {b.title && <h2>{b.title}</h2>}
      {!b.rows.length ? <p className="muted">{b.empty || "Nothing here yet."}</p> : (
        <div className="table-scroll boxed">
          <table>
            <thead><tr>{b.columns.map((c) => <th key={c.key}>{c.label}</th>)}{buttons && <th><span className="sr">Actions</span></th>}</tr></thead>
            <tbody>{b.rows.map((r, i) => (
              <tr key={i}>
                {b.columns.map((c) => <td key={c.key} className={typeof r[c.key] === "number" ? "number" : undefined}>{show(r[c.key])}</td>)}
                {buttons && <td className="press">{((r.buttons as ToolButton[] | undefined) ?? []).map((x, k) => <ToolPress key={k} small b={x} name={`${name}-${i}-${k}`} use={use} />)}</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Shows the pages of a tool. The tool only describes them. The app draws them, so a tool cannot imitate or change the app. */
export function ToolScreen({ id, manifest: m, trial, base, onOutbox }: { id: string; manifest: ToolManifest; trial: boolean; base: string; onOutbox?: (list: ToolEffect[]) => void }) {
  const { query } = usePath();
  const page = m.pages.find((p) => p.id === query.get("page")) ?? m.pages.find((p) => !p.hidden);
  const params = query.get("p") ?? "{}";
  if (!page) return null;
  const open: Open = (to, values) => go(`${base}?${new URLSearchParams({ page: to, ...(Object.keys(values).length > 0 && { p: JSON.stringify(values) }) })}`);
  const tabs = m.pages.filter((p) => !p.hidden);
  return (
    <>
      {tabs.length > 1 && <div className="tabs" role="tablist" aria-label={m.name}>{tabs.map((p) => <button type="button" key={p.id} role="tab" aria-selected={p.id === page.id} onClick={() => open(p.id, {})}>{p.title}</button>)}</div>}
      {page.hidden && <div className="row"><Button kind="quiet" onClick={() => history.length > 1 ? history.back() : open(tabs[0]!.id, {})}>← Back</Button><h2>{page.title}</h2></div>}
      <ToolPageView key={`${page.id} ${params}`} id={id} page={page.id} params={params} trial={trial} actions={m.actions} base={base} onOutbox={onOutbox} />
    </>
  );
}

function ToolPageView({ id, page, params, trial, actions, base, onOutbox }: { id: string; page: string; params: string; trial: boolean; actions: ToolAction[]; base: string; onOutbox?: (list: ToolEffect[]) => void }) {
  const { data, error, reload } = useLoad(() => {
    let values: unknown = {};
    try {
      values = JSON.parse(params);
    } catch { /* a broken address opens the page without details */ }
    return api.post<{ blocks: ToolBlock[] }>(`/tools/${id}/view`, { page, params: values, trial });
  }, [id, page, params, trial]);
  const [working, setWorking] = useState<string | null>(null);
  const [asking, setAsking] = useState<ToolRequestView | null>(null);
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const later = useRef<ReturnType<typeof setTimeout>[]>([]);
  const toast = useToast();
  useUnsaved(dirty.size > 0);
  useEffect(() => () => later.current.forEach(clearTimeout), []);
  const onDirty = useRef((key: string, on: boolean) => setDirty((old) => {
    if (old.has(key) === on) return old;
    const next = new Set(old);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  })).current;

  const settle = async (r: ToolActionResult): Promise<boolean> => {
    if (r.state === "confirm") {
      setAsking(r.request);
      return false;
    }
    if (r.outbox?.length) {
      onOutbox?.(r.outbox);
      toast("Trial: nothing was sent. At the top you see what would go out.");
      scrollTo({ top: 0 });
    } else toast(r.message);
    if (r.chat) go(`/chat/${r.chat}`, { force: true });
    else if (r.page) {
      const p = JSON.stringify(r.params ?? {});
      if (r.page === page && p === params) await reload();
      else go(`${base}?${new URLSearchParams({ page: r.page, ...(p !== "{}" && { p }) })}`, { force: true });
    } else await reload();
    return true;
  };
  const act: Act = async (key, action, input) => {
    setWorking(key);
    try {
      return await settle(await api.post<ToolActionResult>(`/tools/${id}/run`, { action, input, trial }));
    } catch (e) {
      toast(errorText(e), true);
      return false;
    } finally {
      setWorking(null);
    }
  };
  if (!data) return error ? <Notice kind="bad" title="This page could not be shown">{error}</Notice> : <Loading />;
  const use: Using = { act, working, actions, onDirty, open: (to, values) => go(`${base}?${new URLSearchParams({ page: to, ...(Object.keys(values).length > 0 && { p: JSON.stringify(values) }) })}`) };
  return (
    <div className="stack tool-page" aria-busy={working !== null}>
      {error && <Notice kind="bad">{error}</Notice>}
      {data.blocks.map((b, i) => <Block key={i} block={b} name={String(i)} use={use} />)}
      {asking && (
        <RequestDialog request={asking} onClose={() => setAsking(null)} onDone={(r) => {
          setAsking(null);
          if (!r) return void reload();
          void settle(r);
          // Letters leave one after another, so the numbers on the page are read again a few times.
          if (!trial) later.current = [2, 5, 10, 20, 40, 60].map((s) => setTimeout(() => void reload(), s * 1000));
        }} />
      )}
    </div>
  );
}

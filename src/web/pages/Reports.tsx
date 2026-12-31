import { type FormEvent, useState } from "react";
import type { DigestKind, DigestSettings, DigestsView, DigestView } from "../../shared/digest.ts";
import { growth } from "../../shared/board.ts";
import { api } from "../api.ts";
import { showLocal } from "../format.ts";
import { Icon } from "../icons.tsx";
import { go, Link, usePath } from "../router.tsx";
import { Title } from "../title.tsx";
import { Button, ConfirmButton, Field, Loading, Notice, Segments, useAction, useLoad, useToast } from "../ui.tsx";

const n = (value: number | null) => (value === null ? "–" : value.toLocaleString());
const plus = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString()}`;
const day = (d: string, how: Intl.DateTimeFormatOptions) => showLocal(`${d}T12:00`, how);
const nameOf = (r: DigestView) => (r.kind === "month" ? day(r.from, { month: "long", year: "numeric" }) : `${day(r.from, { day: "numeric", month: "short" })} to ${day(r.to, { day: "numeric", month: "short", year: "numeric" })}`);

/** The reports of the own numbers: when they come, where they go, and all that came so far. */
export function Reports() {
  const { query } = usePath();
  const { data, error, set } = useLoad(() => api.get<DigestsView>("/digests"), []);
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  const chosen = data.list.find((r) => r.id === Number(query.get("id"))) ?? data.list[0];
  const open = (r: DigestView) => go(`/metrics/reports?id=${r.id}`, { replace: true });
  const make = (kind: DigestKind) => void run(async () => {
    const next = await api.post<DigestsView>("/digests", { kind });
    set(next);
    const made = next.list.filter((r) => r.kind === kind).reduce((a, b) => (b.madeLocal > a.madeLocal ? b : a));
    open(made);
  });
  return (
    <>
      <div className="page-head"><Title help="reports">Reports</Title><Link to="/metrics" className="button quiet no-print">Back to Metrics</Link></div>
      <p className="lead no-print">How your week or month went, in one page. It comes by itself, only to you. The app counts it without an AI, so it costs nothing.</p>
      <Choose key={JSON.stringify(data.settings)} data={data} set={set} />
      <div className="actions start no-print">
        <Button busy={busy} onClick={() => make("week")}>Make last week's now</Button>
        <Button busy={busy} onClick={() => make("month")}>Make last month's now</Button>
      </div>
      {!chosen ? <Notice title="There is no report yet">Switch them on above, or make one now.</Notice> : (
        <div className="reports">
          {data.list.length > 1 && <nav className="report-list no-print" aria-label="All reports">{data.list.map((r) => <button key={r.id} type="button" aria-current={r === chosen ? "page" : undefined} onClick={() => open(r)}>{nameOf(r)}<span className="muted">{r.kind === "week" ? "Week" : "Month"}</span></button>)}</nav>}
          <Report key={chosen.id} r={chosen} data={data} set={set} />
        </div>
      )}
    </>
  );
}

function Choose({ data, set }: { data: DigestsView; set: (v: DigestsView) => void }) {
  const [s, setS] = useState<DigestSettings>(data.settings);
  const [busy, run] = useAction();
  const toast = useToast();
  const changed = JSON.stringify(s) !== JSON.stringify(data.settings);
  const save = (e: FormEvent) => { e.preventDefault(); void run(async () => { set(await api.put<DigestsView>("/digests/settings", s)); toast(s.every === "off" ? "Saved. No reports come by themselves." : "Saved."); }); };
  return (
    <form className="card stack no-print" onSubmit={save}>
      <h2>By itself</h2>
      <Segments label="How often" value={s.every} options={[["off", "Off"], ["week", "Every week"], ["month", "Every month"]]} onChange={(every) => setS({ ...s, every })} />
      {s.every !== "off" && <>
        <p className="help">{s.every === "week" ? "On Monday at 8:00, about the week before." : "On the first of the month at 8:00, about the month before."}{!changed && data.nextLocal && ` The next one comes on ${showLocal(data.nextLocal, { weekday: "long", day: "numeric", month: "long" })}.`}</p>
        {data.can.phone ? <label className="choice"><input type="checkbox" checked={s.phone} onChange={(e) => setS({ ...s, phone: e.target.checked })} /> <span>Send it to my phone, with my Telegram bot</span></label>
          : <p className="help">To get it on your phone, connect your phone <Link to="/settings?tab=phone">in Settings</Link>.</p>}
      </>}
      {data.can.email ? <Field label="My own email address (optional)" help="The report goes only to this address, through the email that you connected under Channels. Leave it empty for none.">{(p) => <input {...p} type="email" value={s.email} maxLength={200} autoComplete="email" onChange={(e) => setS({ ...s, email: e.target.value })} />}</Field>
        : s.every !== "off" && <p className="help">To get it by email, connect your email <Link to="/channels">under Channels</Link>.</p>}
      <div className="actions start"><Button type="submit" kind="primary" busy={busy} disabled={!changed}>Save</Button></div>
    </form>
  );
}

function Against({ now, before, kind }: { now: number | null; before: number | null; kind: DigestKind }) {
  const g = growth(now, before), by = g === null ? 0 : Math.round(g * 100);
  if (g === null) return <span className="then">{`Nothing in the ${kind} before`}</span>;
  return by === 0 ? <span className="then">As in the {kind} before</span> : <span className="then"><b className={by > 0 ? "good-text" : "bad-text"}>{by > 0 ? "▲" : "▼"} {Math.abs(by)}%<span className="sr">{by > 0 ? " more" : " less"}</span></b> against the {kind} before</span>;
}

function Report({ r, data, set }: { r: DigestView; data: DigestsView; set: (v: DigestsView) => void }) {
  const [busy, run] = useAction();
  const toast = useToast();
  const { data: d, kind } = r;
  const apart = d.channels.some((c) => c.apart), followers = d.channels.some((c) => c.followers !== null);
  const send = () => void run(async () => {
    const next = await api.post<DigestsView>(`/digests/${r.id}/mail`), mail = next.list.find((x) => x.id === r.id)?.mail;
    set(next);
    if (mail?.state === "done") toast("The report was sent.");
  });
  return (
    <article className="report" aria-labelledby="report">
      <div className="page-head">
        <h2 id="report">{kind === "week" ? "Your week" : "Your month"}: {nameOf(r)}</h2>
        <div className="row no-print">
          <Button kind="quiet" onClick={() => window.print()}><Icon name="print" />Print or PDF</Button>
          {data.settings.email && <Button kind="quiet" busy={busy} onClick={send}><Icon name="send" />{r.mail ? "Send it again" : "Send it to me"}</Button>}
        </div>
      </div>
      {r.mail?.state === "failed" && <Notice kind="bad" title="The email did not go out">{r.mail.note}</Notice>}
      {r.mail?.state === "wait" && <p className="muted no-print">The email could not be sent yet. The app tries again in half an hour.</p>}
      <dl className="stats report-tiles">
        <div><Against now={d.posts} before={d.postsBefore} kind={kind} /><dt>Posts online</dt><dd>{n(d.posts)}</dd></div>
        <div><Against now={d.now.views} before={d.before.views} kind={kind} /><dt>Views</dt><dd>{n(d.now.views)}</dd></div>
        <div><Against now={d.now.responses} before={d.before.responses} kind={kind} /><dt>Likes, comments, shares</dt><dd>{n(d.now.responses)}</dd></div>
        <div><dt>New followers</dt><dd>{d.gained === null ? "–" : plus(d.gained)}</dd></div>
      </dl>
      <section aria-labelledby="report-next">
        <h3 id="report-next">What next</h3>
        <ul className="report-next">{d.next.map((t) => <li key={t.text}><Link to={t.to}>{t.text}</Link></li>)}</ul>
      </section>
      {d.best.length > 0 && <section aria-labelledby="report-best">
        <h3 id="report-best">Best posts</h3>
        <ol className="report-best">{d.best.map((b, i) => <li key={`${b.postId}${i}`}><Link to={`/posts/${b.postId}`}>{b.name}</Link><span className="muted">{b.networkName}, {n(b.responses)} {b.responses === 1 ? "response" : "responses"}{b.views !== null && `, ${n(b.views)} views`}{b.change !== null && Math.abs(b.change) >= 0.05 && `, ${Math.abs(Math.round(b.change * 100))}% ${b.change > 0 ? "more" : "less"} than usual there`}</span></li>)}</ol>
      </section>}
      {d.channels.length > 0 && <section aria-labelledby="report-channels">
        <h3 id="report-channels">Every channel</h3>
        <div className="table-scroll"><table className="report-table">
          <thead><tr><th scope="col">Channel</th><th scope="col">Posts</th><th scope="col">Views</th><th scope="col">Responses</th>{followers && <th scope="col">Followers</th>}</tr></thead>
          <tbody>{d.channels.map((c, i) => <tr key={i}><th scope="row">{c.name}{c.label && <span className="muted"> {c.label}</span>}</th><td>{n(c.posts)}</td><td>{n(c.views)}</td><td>{n(c.responses)}</td>{followers && <td>{n(c.followers)}{!!c.gained && <span className="muted"> ({plus(c.gained)})</span>}</td>}</tr>)}</tbody>
        </table></div>
      </section>}
      <p className="help">Counted on {showLocal(r.madeLocal, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. The newest posts still get views and likes after that, so <Link to="/metrics">Metrics</Link> may show more today. A dash means that the network does not tell.{apart && " YouTube does not allow its numbers in such a report. They are on the page Metrics."}</p>
      <div className="actions start no-print"><ConfirmButton question="Delete this report? The numbers themselves stay on the page Metrics." confirm="Delete" onConfirm={() => void run(async () => { set(await api.delete<DigestsView>(`/digests/${r.id}`)); go("/metrics/reports", { replace: true }); })}>Delete this report</ConfirmButton></div>
    </article>
  );
}

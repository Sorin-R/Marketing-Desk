/** Fixed posting times: where the owner sets them, and the button that takes the next free one. */
import { useState } from "react";
import { ENOUGH_POSTS } from "../shared/results.ts";
import { type NextFree, type Slot, type SlotChannel, type SlotsView, tidySlots } from "../shared/slots.ts";
import type { TargetInput } from "../shared/types.ts";
import { api } from "./api.ts";
import { firstWeekday, showLocal, showTime } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";
import { Button, Dialog, Field, Loading, useAction, useLoad } from "./ui.tsx";

/** Monday the 5th of January 2026, so that a number becomes a name in the language of the browser. */
const dayName = (day: number, weekday: "short" | "long" = "short") => showLocal(`2026-01-${String(day + 4).padStart(2, "0")}T00:00`, { weekday });
const week = () => { const first = firstWeekday() % 7 || 7; return Array.from({ length: 7 }, (_, i) => ((first - 1 + i) % 7) + 1); };
const time = (at: string) => showTime(`2026-01-05T${at}`);
const same = (a: Slot, b: Slot) => a.day === b.day && a.at === b.at;

function Channel({ channel: c, set }: { channel: SlotChannel; set: (v: SlotsView) => void }) {
  const [busy, run] = useAction();
  const [adding, setAdding] = useState(false);
  const [days, setDays] = useState<number[]>([1, 3, 5]);
  const [at, setAt] = useState("18:00");
  const save = (slots: Slot[]) => run(async () => set(await api.put<SlotsView>("/slots", { channel: c.key, slots: tidySlots(slots) })));
  const byTime = [...Map.groupBy(c.slots, (s) => s.at)].sort(([a], [b]) => a.localeCompare(b));
  const name = c.label ? `${c.name}: ${c.label}` : c.name;
  return (
    <li className="card slot-channel">
      <h3>{name}</h3>
      {byTime.length === 0 && !adding && <p className="muted">No fixed times.</p>}
      {byTime.length > 0 && <ul className="slot-times">{byTime.map(([t, list]) => (
        <li key={t}><strong>{time(t)}</strong> <span>{week().filter((d) => list.some((s) => s.day === d)).map((d) => dayName(d)).join(", ")}</span>
          <button type="button" className="thing-off" disabled={busy} aria-label={`Remove ${time(t)} from ${name}`} onClick={() => void save(c.slots.filter((s) => s.at !== t))}><Icon name="close" /></button></li>
      ))}</ul>}
      {c.hints.length > 0 && <div className="slot-hints">
        <p className="help">From your own numbers:</p>
        {c.hints.map((h) => <button key={`${h.day}${h.at}`} type="button" className="idea" disabled={busy} title={`${h.posts} posts around this time got ${Math.round(h.change * 100)} % more responses than usual`} onClick={() => void save([...c.slots, { day: h.day, at: h.at }])}>
          <Icon name="plus" />{dayName(h.day)} {time(h.at)} <span className="muted">+{Math.round(h.change * 100)} %, {h.posts} posts</span></button>)}
      </div>}
      {adding ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (days.length) void save([...c.slots, ...days.map((day) => ({ day, at }))]).then((ok) => ok && setAdding(false)); }}>
          <fieldset className="slot-days"><legend className="sr">Days for {name}</legend>
            {week().map((d) => <label key={d}><input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} /><span aria-hidden>{dayName(d)}</span><span className="sr">{dayName(d, "long")}</span></label>)}
          </fieldset>
          <div className="row slot-new">
            <Field label="Time">{(p) => <input {...p} type="time" required value={at} onChange={(e) => setAt(e.target.value.slice(0, 5))} />}</Field>
            <Button type="submit" kind="primary" busy={busy} disabled={!days.length || !at || days.every((day) => c.slots.some((s) => same(s, { day, at })))}>Save</Button>
            <Button kind="quiet" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </form>
      ) : <div className="actions start"><Button onClick={() => setAdding(true)} aria-label={`Add a time for ${name}`}><Icon name="plus" />Add a time</Button></div>}
    </li>
  );
}

export function SlotsDialog({ onClose, only }: { onClose: () => void; /** Shows only these channels. */ only?: string[] }) {
  const { data, error, set } = useLoad(() => api.get<SlotsView>("/slots"), []);
  const list = data?.channels.filter((c) => !only?.length || only.includes(c.key)) ?? [];
  const few = list.some((c) => c.posts < ENOUGH_POSTS);
  return (
    <Dialog title="Posting times" wide onClose={onClose}>
      {!data ? <Loading error={error} /> : !list.length ? <p>First <Link to="/channels">connect a channel</Link>.</p> : (
        <>
          <p className="muted">Set the times at which you usually post. “Next free time” in a post then takes the first one that no other post has. Nothing goes out without your yes. Times are in {data.timezone.replaceAll("_", " ")}.</p>
          <ul className="slot-list">{list.map((c) => <Channel key={c.key} channel={c} set={set} />)}</ul>
          {few && <p className="help">The app suggests times from your own numbers as soon as {ENOUGH_POSTS} posts of a channel can be compared.</p>}
        </>
      )}
      <div className="actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </Dialog>
  );
}

const keyOf = (t: Pick<TargetInput, "network" | "accountId">) => `${t.network}/${t.accountId ?? ""}`;

/** On the page of a post, below its time. */
export function NextFreeButton<T extends Pick<TargetInput, "network" | "accountId">>({ targets, post, current, onPick, nameOf }: { targets: T[]; post: number | null; current: string | null; onPick: (local: string) => void; nameOf: (t: T) => string }) {
  const [busy, run] = useAction();
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<{ local: string; text: string } | null>(null);
  const [none, setNone] = useState<string | null>(null);
  const find = () => void run(async () => {
    setNone(null);
    const { any, next } = await api.post<{ any: boolean; next: NextFree | null }>("/slots/next", { post, targets: targets.map(({ network, accountId }) => ({ network, accountId: accountId ?? null })) });
    if (!any) return setOpen(true);
    if (!next) return setNone("All your posting times of the next two months are taken.");
    const names = [...new Set(targets.filter((t) => next.fits.includes(keyOf(t))).map(nameOf))];
    setSaid({ local: next.local, text: `${showLocal(next.local, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}, a posting time of ${new Intl.ListFormat("en").format(names)}.` });
    onPick(next.local);
  });
  return (
    <div className="next-free">
      <Button busy={busy} disabled={!targets.length} title={targets.length ? undefined : "Choose a channel first"} onClick={find}><Icon name="calendar" />Next free time</Button>
      <Button kind="quiet" onClick={() => setOpen(true)}>Posting times</Button>
      <p className="help" role="status">{none ?? (said && said.local === current ? said.text : "")}</p>
      {open && <SlotsDialog only={targets.map(keyOf)} onClose={() => setOpen(false)} />}
    </div>
  );
}

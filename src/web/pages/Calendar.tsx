import { useMemo, useState } from "react";
import type { Post } from "../../shared/types.ts";
import { utcToLocal } from "../../shared/time.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { firstWeekday, postName, showLocal, showTime } from "../format.ts";
import { go, Link } from "../router.tsx";
import { SlotsDialog } from "../slots.tsx";
import { Title } from "../title.tsx";
import { Button, Loading, StatusBadge, useLoad } from "../ui.tsx";

const DAY = 86_400_000;
const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Calendar days are counted on the business's clock, so nothing here uses this device's time zone. */
export function Calendar() {
  const { settings } = useApp();
  const today = utcToLocal(Date.now(), settings.timezone).slice(0, 10);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [times, setTimes] = useState(false);
  const { data: posts, error } = useLoad(() => api.get<Post[]>("/posts"), []);
  const days = useMemo(() => {
    const first = Date.parse(`${month}-01T00:00Z`);
    const start = first - ((new Date(first).getUTCDay() - (firstWeekday() % 7) + 7) % 7) * DAY;
    const nextMonth = Date.UTC(+month.slice(0, 4), +month.slice(5), 1);
    const weeks = Math.ceil((nextMonth - start) / (7 * DAY));
    return Array.from({ length: weeks * 7 }, (_, i) => dayKey(start + i * DAY));
  }, [month]);
  if (!posts) return <Loading error={error} />;
  const byDay = Map.groupBy(posts.filter((p) => p.scheduledLocal).sort((a, b) => a.scheduledAt! - b.scheduledAt!), (p) => p.scheduledLocal!.slice(0, 10));
  const loose = posts.filter((p) => !p.scheduledLocal);
  const move = (by: number) => setMonth(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + by, 1)).toISOString().slice(0, 7));
  const free = (day: string) => day >= today;

  return (
    <>
      <div className="page-head">
        <Title help="calendar">Calendar</Title>
        <div className="row">
          <Button aria-label="Previous month" onClick={() => move(-1)}>‹</Button>
          <h2 className="month" aria-live="polite">{showLocal(`${month}-01T00:00`, { month: "long", year: "numeric" })}</h2>
          <Button aria-label="Next month" onClick={() => move(1)}>›</Button>
          <Button kind="quiet" onClick={() => setMonth(today.slice(0, 7))}>Today</Button>
          <Button onClick={() => setTimes(true)}>Posting times</Button>
        </div>
      </div>
      {times && <SlotsDialog onClose={() => setTimes(false)} />}
      <p className="muted">Times are in {settings.timezone.replaceAll("_", " ")}. You can change this in Settings.</p>
      <div className="calendar">
        {days.slice(0, 7).map((d) => <div key={d} className="weekday">{showLocal(`${d}T00:00`, { weekday: "short" })}</div>)}
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          return (
            <div key={d} className={`day ${d.slice(0, 7) !== month ? "other" : ""} ${d === today ? "today" : ""} ${list.length ? "" : "empty"}`}>
              <div className="day-head">
                <span><span className="phone-only">{showLocal(`${d}T00:00`, { weekday: "short", day: "numeric", month: "short" })}</span><span className="wide-only">{+d.slice(8)}</span></span>
                {free(d) && <button type="button" className="plain add" aria-label={`New post on ${showLocal(`${d}T00:00`, { day: "numeric", month: "long" })}`} onClick={() => go(`/posts/new?at=${d}T09:00`)}>+</button>}
              </div>
              {list.map((p) => (
                <Link key={p.id} to={`/posts/${p.id}`} className={`event ${p.status}`} title={postName(p)}>
                  <span className="when">{showTime(p.scheduledLocal!)}</span> {postName(p)}<span className="sr">, {p.status}</span>
                </Link>
              ))}
            </div>
          );
        })}
      </div>
      <p className="legend"><span className="event draft">Draft</span><span className="event review">Waiting for approval</span><span className="event approved">Approved</span><span className="event finished">Finished</span></p>
      {loose.length > 0 && (
        <section aria-labelledby="loose">
          <h2 id="loose">Without a date</h2>
          <ul className="list">{loose.map((p) => <li key={p.id}><Link to={`/posts/${p.id}`}><StatusBadge status={p.status} /><span className="grow">{postName(p)}</span><span className="muted">{p.targets.map((t) => t.networkName).join(", ")}</span></Link></li>)}</ul>
        </section>
      )}
    </>
  );
}

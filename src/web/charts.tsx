import { type KeyboardEvent, type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { DAY_PARTS, scale, type TimeCell } from "../shared/board.ts";
import type { WorksGroup } from "../shared/results.ts";
import { showNumber } from "./format.ts";
import { Icon } from "./icons.tsx";

export type Unit = "percent" | undefined;
export interface Series { key: string; name: string; /** A CSS colour. */ color: string }
/** One place on the axis below. `short` stands there, `title` in the box that opens. */
export interface Point { short: string; title: string; values: (number | null)[]; note?: string }

const small = new Intl.NumberFormat(navigator.language, { notation: "compact", maximumFractionDigits: 1 });
/** Short like "2k", or in full where the short form would say the same twice. */
function onAxis(lines: number[], unit: Unit): string[] {
  const short = lines.map((n) => small.format(n)), said = new Set(short).size === lines.length && lines.every((n) => n < 1000 || n % 100 === 0) ? short : lines.map((n) => n.toLocaleString());
  return unit === "percent" ? said.map((s) => `${s}%`) : said;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const look = () => setWidth(Math.round(ref.current!.clientWidth));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/** The box with the numbers of the place under the pointer. It stays inside the chart. */
function Tip({ x, width, title, note, children }: { x: number; width: number; title: string; note?: string; children: ReactNode }) {
  return <div className="tip" role="status" style={x > width / 2 ? { right: Math.max(0, width - x + 12) } : { left: x + 12 }}><strong>{title}</strong>{children}{note && <span className="muted">{note}</span>}</div>;
}

/** Columns stand on each other, one colour for each series. Lines are for numbers that go on from day to day. */
export function Chart({ kind, points, series, unit, label, height = 250, whole = false, zero = true }: { kind: "columns" | "lines"; points: Point[]; series: Series[]; unit?: Unit; /** What a screen reader says. */ label: string; height?: number; /** Only whole numbers on the scale. */ whole?: boolean; /** The scale begins at 0. */ zero?: boolean }) {
  const [ref, width] = useWidth();
  const [on, setOn] = useState<number | null>(null);
  const sums = points.map((p) => p.values.reduce<number>((a, v) => a + (v ?? 0), 0));
  const known = points.flatMap((p) => p.values.filter((v) => v !== null));
  const high = Math.max(...(kind === "columns" ? sums : known), 0), low = zero || !known.length ? 0 : Math.min(...known);
  const lines = scale(low, high === low ? low + 1 : high, whole);
  const words = onAxis(lines, unit);
  const left = Math.max(...words.map((t) => t.length)) * 6.6 + 12, right = 10, top = 10, bottom = 26;
  const w = Math.max(0, width - left - right), h = height - top - bottom, band = w / points.length;
  const from = lines[0]!, to = lines.at(-1)!;
  const x = (i: number) => left + band * (i + 0.5), y = (v: number) => top + h - ((v - from) / (to - from)) * h;
  const bar = Math.max(2, Math.min(24, band * 0.7));
  const every = Math.max(1, Math.ceil(58 / Math.max(1, band)));
  const place = (e: PointerEvent) => { const i = Math.floor((e.clientX - ref.current!.getBoundingClientRect().left - left) / band); setOn(i >= 0 && i < points.length ? i : null); };
  const key = (e: KeyboardEvent) => {
    const go = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (go) { e.preventDefault(); setOn((o) => Math.min(points.length - 1, Math.max(0, (o ?? points.length) + go))); }
    if (e.key === "Escape") setOn(null);
  };
  const p = on === null ? null : points[on];
  return (
    <div className="plot" ref={ref} style={{ height }} tabIndex={0} role="group" aria-roledescription="chart" aria-label={`${label}. The arrow keys go from one place to the next.`} onKeyDown={key} onBlur={() => setOn(null)} onPointerMove={place} onPointerDown={place} onPointerLeave={(e) => { if (e.pointerType === "mouse") setOn(null); }}>
      {width > 0 && (
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden>
          {lines.map((l, i) => <g key={l}><line x1={left} x2={width - right} y1={y(l)} y2={y(l)} className={l === from ? "ground" : "grid"} /><text x={left - 8} y={y(l) + 4} textAnchor="end">{words[i]}</text></g>)}
          {on !== null && kind === "columns" && <rect x={left + band * on} width={band} y={top} height={h} className="band" />}
          {points.map((q, i) => ((points.length - 1 - i) % every === 0 ? <text key={i} x={Math.min(x(i), width - 22)} y={height - 7} textAnchor="middle">{q.short}</text> : null))}
          {kind === "columns" ? points.map((q, i) => {
            const last = q.values.findLastIndex((v) => !!v);
            let under = 0;
            return q.values.map((v, s) => {
              if (!v) return null;
              const foot = y(under) - (under ? 2 : 0), head = y((under += v)), tall = Math.max(1.5, foot - head), r = s === last ? Math.min(4, bar / 2, tall) : 0, a = x(i) - bar / 2;
              return <path key={series[s]!.key} style={{ fill: series[s]!.color }} className={on !== null && on !== i ? "back" : undefined} d={`M${a} ${foot}v${r - tall}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${tall - r}z`} />;
            });
          }) : series.map((s, k) => {
            const dots = points.flatMap((q, i) => (q.values[k] === null ? [] : [[x(i), y(q.values[k]!), i] as const]));
            if (!dots.length) return null;
            const path = dots.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)} ${b.toFixed(1)}`).join("");
            return (
              <g key={s.key} style={{ color: s.color }}>
                {series.length === 1 && dots.length > 1 && <path d={`${path}L${dots.at(-1)![0]} ${top + h}L${dots[0]![0]} ${top + h}z`} fill="currentColor" opacity={0.1} />}
                <path d={path} className="line" />
                {dots.filter(([, , i], n) => i === on || dots.length <= 14 || n === dots.length - 1).map(([a, b, i]) => <circle key={i} cx={a} cy={b} r={i === on ? 5 : 4} className="dot" />)}
              </g>
            );
          })}
          {on !== null && kind === "lines" && <line x1={x(on)} x2={x(on)} y1={top} y2={top + h} className="cross" />}
        </svg>
      )}
      {p && (
        <Tip x={x(on!)} width={width} title={p.title} note={p.note}>
          <ul>
            {series.map((s, k) => (p.values[k] === null || (series.length > 1 && !p.values[k]) ? null : <li key={s.key}><i className={kind === "lines" ? "stroke" : ""} style={{ background: s.color }} /><b>{showNumber(p.values[k]!, unit)}</b>{s.name}</li>))}
            {series.length > 1 && kind === "columns" && p.values.filter((v) => v).length > 1 && <li><i /><b>{showNumber(sums[on!]!, unit)}</b>All together</li>}
          </ul>
          {!p.values.some((v) => v !== null && (series.length === 1 || v)) && <span className="muted">Nothing</span>}
        </Tip>
      )}
    </div>
  );
}

/** What belongs to which colour. One series needs none, its name is in the heading. */
export const Legend = ({ series, stroke }: { series: Series[]; stroke?: boolean }) => (series.length < 2 ? null : <ul className="legend">{series.map((s) => <li key={s.key}><i className={stroke ? "stroke" : ""} style={{ background: s.color }} />{s.name}</li>)}</ul>);

/** Only the shape of the last weeks, without a scale. */
export function Spark({ values }: { values: (number | null)[] }) {
  const known = values.flatMap((v, i) => (v === null ? [] : [[i, v] as const]));
  if (known.length < 2) return null;
  const high = Math.max(...known.map(([, v]) => v)), low = Math.min(...known.map(([, v]) => v)), n = values.length - 1;
  return <svg className="spark" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden><path d={known.map(([i, v], k) => `${k ? "L" : "M"}${((i / n) * 100).toFixed(1)} ${(23 - ((v - low) / (high - low || 1)) * 20).toFixed(1)}`).join("")} /></svg>;
}

export interface TableOf { head: string[]; rows: (string | number | null)[][]; unit?: Unit }
/** A chart in its card. Every chart can also be read as a table. */
export function ChartCard({ title, help, table, legend, actions, children, className = "" }: { title: string; help?: ReactNode; table?: TableOf; legend?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`card chart-card ${className}`} aria-label={title}>
      <header>
        <div><h2>{title}</h2>{help && <p className="help">{help}</p>}</div>
        {actions}
        {table && <button type="button" className="icon-button no-print" aria-pressed={asTable} aria-label={asTable ? "Show the chart" : "Show as a table"} title={asTable ? "Show the chart" : "Show as a table"} onClick={() => setAsTable(!asTable)}><Icon name={asTable ? "metrics" : "sheet"} /></button>}
      </header>
      {asTable && table ? (
        <div className="table-scroll chart-table">
          <table><thead><tr>{table.head.map((t, i) => <th key={i} scope="col">{t}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, k) => (k ? <td key={k} className="number">{c === null ? "–" : typeof c === "number" ? showNumber(c, table.unit) : c}</td> : <th key={k} scope="row">{c}</th>))}</tr>)}</tbody></table>
        </div>
      ) : <>{legend}{children}</>}
    </section>
  );
}

const percent = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n * 100)).toLocaleString()}%`;
/** "+24%". Below 5% it is chance, so it says "as usual". */
export const nextToUsual = (n: number) => (Math.abs(n) < 0.05 ? "as usual" : percent(n));

const weekday = (day: number, weekday: "short" | "long") => new Intl.DateTimeFormat(navigator.language, { weekday, timeZone: "UTC" }).format(Date.UTC(2024, 0, 1 + day));
export const partName = (part: number) => (part === 0 ? `Until ${DAY_PARTS[1]}:00` : `${DAY_PARTS[part]}:00 to ${DAY_PARTS[part + 1] ?? 24}:00`);
/** Weekdays and hours. The stronger the colour, the better posts did at that time. */
export function Times({ cells }: { cells: TimeCell[] }) {
  const [ref, width] = useWidth();
  const [on, setOn] = useState<number | null>(null);
  const key = (e: KeyboardEvent) => {
    const go = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[e.key];
    if (go) { e.preventDefault(); setOn((o) => (o === null ? 0 : cells[o + go] ? o + go : o)); }
    if (e.key === "Escape") setOn(null);
  };
  const strength = (change: number) => Math.round(14 + 86 * Math.min(1, Math.max(0, (change + 0.6) / 1.2)));
  const c = on === null ? null : cells[on]!;
  return (
    <>
      <div className="times" ref={ref} tabIndex={0} role="group" aria-roledescription="chart" aria-label="Which time is best. The arrow keys go from one time to the next." onKeyDown={key} onBlur={() => setOn(null)} onPointerLeave={(e) => { if (e.pointerType === "mouse") setOn(null); }}>
        <span />{Array.from({ length: 7 }, (_, d) => <span key={d} className="wd">{weekday(d, "short")}</span>)}
        {DAY_PARTS.map((_, part) => [
          <span key={`p${part}`} className="part">{part === 0 ? `– ${DAY_PARTS[1]}` : `${DAY_PARTS[part]} – ${DAY_PARTS[part + 1] ?? 24}`}</span>,
          ...cells.slice(part * 7, part * 7 + 7).map((t, d) => <i key={`${part}/${d}`} className={`${t.change === null ? "none" : ""} ${on === part * 7 + d ? "on" : ""}`} style={t.change === null ? undefined : { background: `color-mix(in oklab, var(--chart) ${strength(t.change)}%, var(--paper))` }} onPointerEnter={() => setOn(part * 7 + d)} onPointerDown={() => setOn(part * 7 + d)} />),
        ])}
        {c && <Tip x={58 + ((width - 58) / 7) * (c.day + 0.5)} width={width} title={`${weekday(c.day, "long")}, ${partName(c.part).replace("Until", "until")}`} note={c.posts ? `${c.posts} ${c.posts === 1 ? "post" : "posts"}` : undefined}>{c.change === null ? <span className="muted">No post yet</span> : <span><b>{nextToUsual(c.change)}</b>{Math.abs(c.change) >= 0.05 && " next to usual"}</span>}</Tip>}
      </div>
      <p className="scale" aria-hidden>Weaker <span>{[14, 35, 57, 78, 100].map((s) => <i key={s} style={{ background: `color-mix(in oklab, var(--chart) ${s}%, var(--paper))` }} />)}</span> Stronger</p>
    </>
  );
}
export const timesTable = (cells: TimeCell[]): TableOf => ({ head: ["", ...Array.from({ length: 7 }, (_, d) => weekday(d, "short"))], rows: DAY_PARTS.map((_, part) => [partName(part), ...cells.slice(part * 7, part * 7 + 7).map((c) => (c.change === null ? null : nextToUsual(c.change)))]) });

/** Groups of posts next to what is usual. */
export function Works({ groups }: { groups: WorksGroup[] }) {
  const most = Math.max(0.2, ...groups.flatMap((g) => g.items.map((i) => Math.abs(i.change))));
  return (
    <div className="works">
      <p className="ends" aria-hidden><span>Weaker</span><span>Usual</span><span>Stronger</span></p>
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3>{g.title}</h3>
          <ul>{g.items.map((i) => <li key={i.label}><span>{i.label}<span className="muted"> {i.posts} {i.posts === 1 ? "post" : "posts"}</span></span><span className="both-ways" aria-hidden><i className={i.change < 0 ? "less" : ""} style={{ width: `${(Math.abs(i.change) / most) * 50}%` }} /></span><b>{nextToUsual(i.change)}</b></li>)}</ul>
        </section>
      ))}
    </div>
  );
}

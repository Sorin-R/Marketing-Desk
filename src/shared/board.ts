/** What the charts of the page Metrics show, worked out from the posts. No screen in here, so it can be tested. */
import { type ResultRow, sumUp } from "./results.ts";

export type Measure = "views" | "responses" | "rate" | "followers" | "posts";

const DAY = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const shift = (day: string, by: number) => new Date(at(day) + by * DAY).toISOString().slice(0, 10);

/** One column of a chart: a day, or a week when there would be too many days. Both ends belong to it. */
export interface Bucket { from: string; to: string }
export function buckets(today: string, days: number): Bucket[] {
  const size = days > 31 ? 7 : 1, n = Math.ceil(days / size);
  return Array.from({ length: n }, (_, i) => { const to = shift(today, -(n - 1 - i) * size); return { from: shift(to, 1 - size), to }; });
}
/** Puts posts into the columns by the day on which they went out. */
export function intoBuckets<T extends { sentLocal: string }>(rows: T[], list: Bucket[]): T[][] {
  const out = list.map((): T[] => []), first = at(list[0]!.from), size = (at(list[0]!.to) - first) / DAY + 1;
  // "The last 30 days" begin at this time of the day 30 days ago, so a few posts are a little older than the first column.
  for (const r of rows) out[Math.min(list.length - 1, Math.max(0, Math.floor((at(r.sentLocal.slice(0, 10)) - first) / DAY / size)))]!.push(r);
  return out;
}

/** The value of some posts. Followers belong to a channel, not to posts. null: not known. */
export const measured = (measure: Exclude<Measure, "followers">, rows: Pick<ResultRow, "result">[]): number | null => sumUp(rows)[measure];

/** 0.12 means 12% more. null when there is nothing to compare with. */
export const growth = (now: number | null | undefined, before: number | null | undefined): number | null => (now === null || now === undefined || !before ? null : now / before - 1);

/** The hour from which each part of the day begins. */
export const DAY_PARTS = [0, 9, 12, 15, 18, 21] as const;
/** day 0 is Monday. change: next to what is usual in the same channel, null when no post went out then. */
export interface TimeCell { day: number; part: number; posts: number; change: number | null }
export function bestTimes(rows: Pick<ResultRow, "sentLocal" | "compared">[]): TimeCell[] {
  const known = Map.groupBy(rows.filter((r) => r.compared !== null), (r) => {
    const hour = Number(r.sentLocal.slice(11, 13));
    return `${(new Date(at(r.sentLocal.slice(0, 10))).getUTCDay() + 6) % 7}/${DAY_PARTS.findLastIndex((from) => hour >= from)}`;
  });
  return DAY_PARTS.flatMap((_, part) => Array.from({ length: 7 }, (_, day) => {
    const list = known.get(`${day}/${part}`) ?? [];
    return { day, part, posts: list.length, change: list.length ? list.reduce((a, r) => a + r.compared!, 0) / list.length : null };
  }));
}

/** The lines of a scale: round numbers from below the lowest to above the highest value. */
export function scale(low: number, high: number, whole: boolean, count = 4): number[] {
  const raw = (high - low) / count || 1, power = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((s) => s * power).find((s) => s >= raw * 0.999)!;
  if (whole) step = Math.max(1, step === 2.5 ? 5 : step);
  const from = Math.floor(low / step), to = Math.max(from + 1, Math.ceil(high / step - 1e-9));
  return Array.from({ length: to - from + 1 }, (_, i) => +((from + i) * step).toPrecision(12));
}

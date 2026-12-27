/** Times are stored as UTC milliseconds and shown in the business time zone. */

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Making one takes much longer than using it, and a list can hold thousands of times. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string): Intl.DateTimeFormat {
  let fmt = clocks.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    clocks.set(zone, fmt);
  }
  return fmt;
}

function parts(utc: number, zone: string) {
  const fmt = clock(zone);
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(utc)) out[p.type] = p.value;
  return out as { year: string; month: string; day: string; hour: string; minute: string; second: string };
}

/** UTC milliseconds to "2026-12-24T09:30" on the wall clock of `zone`. */
export function utcToLocal(utc: number, zone: string): string {
  const p = parts(utc, zone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function offsetAt(utc: number, zone: string): number {
  const p = parts(utc, zone);
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return wall - Math.floor(utc / 1000) * 1000;
}

/**
 * Wall-clock time in `zone` to UTC milliseconds.
 * A time that daylight saving skips moves forward, as a phone alarm does.
 */
export function localToUtc(local: string, zone: string): number {
  const m = LOCAL.exec(local);
  if (!m) throw new Error(`Not a date and time: ${local}`);
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) {
    throw new Error(`Not a real date and time: ${local}`);
  }
  const first = wall - offsetAt(wall, zone);
  const second = wall - offsetAt(first, zone);
  if (utcToLocal(second, zone) === local) return second;
  if (utcToLocal(first, zone) === local) return first;
  return Math.max(first, second);
}

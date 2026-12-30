/** Fixed posting times: each channel can have its own, and a post takes the next one that is free. */
import { localToUtc, utcToLocal } from "./time.ts";

/** day 1 is Monday. */
export interface Slot { day: number; at: string }
export interface SlotHint extends Slot { /** Next to what is usual in this channel: 0.4 is 40 % more. */ change: number; posts: number }
export interface SlotChannel {
  /** Its key, such as "instagram/3". */
  key: string;
  network: string;
  name: string;
  label: string | null;
  slots: Slot[];
  /** From the own numbers, the best first. Times that are set already are not among them. */
  hints: SlotHint[];
  /** Posts whose numbers can be compared so far. */
  posts: number;
}
export interface SlotsView { channels: SlotChannel[]; timezone: string }
export interface NextFree { local: string; /** The channels that have this time. */ fits: string[] }

export const MOST_SLOTS = 21;
/** Two posts in one channel closer than this get in each other's way. */
export const APART = 60 * 60_000;
/** How far ahead the app looks. */
export const AHEAD = 60;
const DAY = 86_400_000;

export const isSlotTime = (at: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(at);
/** In the order of the week, each one only once. */
export const tidySlots = (slots: Slot[]): Slot[] => [...new Map(slots.map((s) => [`${s.day} ${s.at}`, { day: s.day, at: s.at }])).values()].sort((a, b) => a.day - b.day || a.at.localeCompare(b.at));
export const dayOfWeek = (day: string): number => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

export interface Taken { at: number; channels: string[] }

/** All fixed times of these channels that are still to come and that no other post has, the earliest first. */
export function freeSlots(slots: Record<string, Slot[]>, channels: string[], taken: Taken[], now: number, zone: string, ahead = AHEAD): (NextFree & { at: number })[] {
  const withTimes = channels.filter((c) => slots[c]?.length);
  const busy = taken.filter((t) => t.channels.some((c) => channels.includes(c)));
  const today = utcToLocal(now, zone).slice(0, 10), found: (NextFree & { at: number })[] = [];
  for (let i = 0; i <= ahead; i++) {
    const day = new Date(Date.parse(`${today}T12:00:00Z`) + i * DAY).toISOString().slice(0, 10), week = dayOfWeek(day);
    for (const time of [...new Set(withTimes.flatMap((c) => slots[c]!.filter((s) => s.day === week).map((s) => s.at)))].sort()) {
      const local = `${day}T${time}`, at = localToUtc(local, zone);
      // A few minutes are needed to read and approve it.
      if (at < now + 10 * 60_000 || busy.some((t) => Math.abs(t.at - at) < APART)) continue;
      found.push({ local, at, fits: withTimes.filter((c) => slots[c]!.some((s) => s.day === week && s.at === time)) });
    }
  }
  return found;
}

/** A time that suits every channel is worth waiting a few days for. Longer than that, the earliest one counts. */
const WORTH_WAITING = 7 * DAY;
export function nextFree(...of: Parameters<typeof freeSlots>): NextFree | null {
  const list = freeSlots(...of), first = list[0];
  if (!first) return null;
  const all = of[1].filter((c) => of[0][c]?.length).length;
  const { local, fits } = list.find((f) => f.fits.length === all && f.at - first.at <= WORTH_WAITING) ?? first;
  return { local, fits };
}

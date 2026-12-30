/** The report of the own numbers that comes by itself. Shared by the server and the web interface. */
import type { Sums } from "./results.ts";

export type DigestKind = "week" | "month";
export interface DigestChannel { name: string; label: string | null; posts: number; views: number | null; responses: number | null; followers: number | null; /** In this time. */ gained: number | null; /** The network does not allow its numbers in here. */ apart?: true }
export interface DigestPost { postId: number; name: string; networkName: string; views: number | null; responses: number; /** Next to what is usual in its channel: 0.4 is 40 % more. */ change: number | null }
export interface DigestData {
  /** Posts, each counted once, however many channels it went to. */
  posts: number;
  postsBefore: number;
  now: Sums;
  before: Sums;
  /** New followers of all channels that tell it. */
  gained: number | null;
  channels: DigestChannel[];
  best: DigestPost[];
  /** What the owner can do next, with the page for it. */
  next: { text: string; to: string }[];
}
export interface DigestView { id: number; kind: DigestKind; /** Both days belong to it. */ from: string; to: string; madeLocal: string; data: DigestData; /** null: not sent. */ mail: { state: "wait" | "sending" | "done" | "failed"; note: string } | null }
export interface DigestSettings { every: "off" | DigestKind; phone: boolean; /** The own address of the owner, or empty. */ email: string }
export interface DigestsView {
  settings: DigestSettings;
  list: DigestView[];
  /** A phone is connected, and an email channel is. */
  can: { phone: boolean; email: boolean };
  nextLocal: string | null;
}
export const NO_DIGEST: DigestSettings = { every: "off", phone: true, email: "" };
/** Reports come at this time, on Monday or on the first of the month. */
export const DIGEST_AT = "08:00";

const DAY = 86_400_000;
const add = (day: string, by: number) => new Date(Date.parse(`${day}T12:00:00Z`) + by * DAY).toISOString().slice(0, 10);
/** The last week from Monday to Sunday, or the last calendar month, that is over on this day. */
export function lastPeriod(kind: DigestKind, today: string): { from: string; to: string } {
  if (kind === "week") { const monday = add(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7)); return { from: add(monday, -7), to: add(monday, -1) }; }
  const to = add(`${today.slice(0, 7)}-01`, -1);
  return { from: `${to.slice(0, 7)}-01`, to };
}
/** The same length of time right before it. */
export const periodBefore = (kind: DigestKind, from: string): { from: string; to: string } => (kind === "week" ? { from: add(from, -7), to: add(from, -1) } : lastPeriod("month", from));
export const dayAfter = (day: string): string => add(day, 1);

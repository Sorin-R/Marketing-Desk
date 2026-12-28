/** What happened at your competitors and at your own business between two days. */
import type { EventKind, Weight } from "./events.ts";

export interface MonthPost { id: string; channel: string; at: number; text: string; url: string | null; /** Next to what this channel usually gets: 2 is twice as much. */ times: number }
export interface MonthNews { id: number; at: number; kind: EventKind; weight: Weight; title: string; before: string; after: string; why: string; url: string | null }
export interface MonthOffer { text: string; starts: string | null; ends: string | null; since: number; until: number | null; url: string }
export interface MonthSide {
  /** null: the own business. */
  id: number | null;
  name: string;
  /** Since when the app looks at it. Before that day, silence means nothing. */
  since: number | null;
  posts: number;
  /** In the same number of days before. null: the app was not looking yet. */
  before: number | null;
  /** Responses for each post whose numbers are known. */
  responses: number | null;
  /** All its channels together. null: the app does not know the number on both days. */
  followers: number | null;
  gained: number | null;
  best: MonthPost[];
  news: MonthNews[];
  offers: MonthOffer[];
}
export interface MonthView {
  /** 2026-12 */
  month: string;
  /** Months that the app knows something about, the newest first. */
  months: string[];
  from: string;
  /** The last day in it, today at the latest. */
  to: string;
  over: boolean;
  /** The own business first. */
  sides: MonthSide[];
  weeks: { from: string; to: string; posts: number[] }[];
  topics: { name: string; theirs: number; mine: number; times: number | null }[];
  /** What is worth trying next, with the reason. */
  next: string[];
  /** From the part "AI answers", if somebody was asked in this month. */
  asked: { at: number; of: number; named: { name: string; own: boolean; times: number }[] } | null;
}

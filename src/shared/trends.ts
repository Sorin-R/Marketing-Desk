/** News from websites the owner chose, matched to what works for the business. Shared by the server and the web interface. */
export const MOST_PAPERS = 8;
/** What is older is no news any more. */
export const NEWS_DAYS = 7;
/** Fewer headlines than this are not worth a question to the AI. */
export const ENOUGH_NEWS = 3;
/** By itself, the app asks the AI once in so many days. */
export const LOOK_EVERY = 3;

export interface TrendSource { id: number; name: string; address: string; readLocal: string | null; problem: string | null }
export interface Trend {
  id: number;
  /** What the news is about. */
  topic: string;
  /** Why it fits the business. */
  why: string;
  /** What works for the business and is close to it, with a number that the app counted. Empty: it fits only the business profile. */
  fits: string;
  brief: string;
  news: { title: string; source: string; url: string; local: string }[];
  /** So many different websites wrote about it. */
  papers: number;
  local: string;
  planned: boolean;
}
export interface TrendsView {
  sources: TrendSource[];
  /** Lists from Competitors that could be read here too. */
  known: { name: string; address: string }[];
  list: Trend[];
  /** Headlines of the last days, and how many of them the AI has not seen. */
  news: number;
  fresh: number;
  /** When the AI looked the last time. */
  local: string | null;
  auto: boolean;
  busy: boolean;
  problem: string | null;
  cost: number | null;
  hasAi: boolean;
}

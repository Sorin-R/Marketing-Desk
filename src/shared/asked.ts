/** What AI assistants recommend when a customer asks them. The app asks several times, because no two answers are the same, and counts who is named. */

export const MOST_QUESTIONS = 12;
export const MOST_TIMES = 5;
export const LONGEST_QUESTION = 200;
/** So many days between two runs that start by themselves. */
export const EVERY_DAYS = 30;

export interface AskedSetup { questions: string[]; /** How often each AI hears each question. */ times: number; /** Ids of the AI connections. Empty: the first one that can search. */ models: number[]; monthly: boolean }

/** One business and how many answers named it. */
export interface Named { key: string; name: string; competitorId: number | null; own: boolean; named: number }
export interface AskedAnswer { id: number; model: string; text: string; /** Who is named in it. */ names: string[]; sources: { host: string; url: string }[] }
export interface AskedQuestion { text: string; of: number; own: number; who: Named[]; answers: AskedAnswer[] }
export interface AskedRun {
  id: number; at: number; by: "user" | "clock"; cost: number | null;
  models: string[]; answers: number; planned: number;
  /** Why it stopped before the end. It can go on. */
  problem: string | null;
  who: Named[]; questions: AskedQuestion[];
  /** Websites that the AI read for its answers, those in most answers first. `whose`: the own one, or that of a competitor. */
  sources: { host: string; url: string; answers: number; whose: string | null }[];
}
export interface AskedView {
  setup: AskedSetup;
  /** Connections that can search the web. `each`: a rough price in dollars for one answer. */
  models: { id: number; label: string; model: string; plan: boolean; on: boolean; each: [number, number] | null }[];
  hasAi: boolean; describe: boolean;
  /** A rough price for one run. null: not known. */
  rough: [number, number] | null;
  working: { done: number; of: number } | null; problem: string | null;
  run: AskedRun | null;
  /** All runs, the oldest first. `named` by the key of the business. */
  history: { id: number; at: number; of: number; named: Record<string, number> }[];
  /** When the next one starts by itself, and why it will not. */
  next: number | null; waits: string | null;
}

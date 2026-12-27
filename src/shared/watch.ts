/** What the app looks after by itself. Shared by the server and the web interface. */
export const JOBS = ["publish", "plan", "inbox", "results", "competitors"] as const;
export type JobId = (typeof JOBS)[number];

export interface Job {
  id: JobId;
  /** What it does right now, in a few words. null: it is waiting for its next turn. */
  busy: string | null;
  /** When it last did something. */
  last: number | null;
  /** When it does something again, on the business's clock. Only where that is planned to the minute. */
  next: string | null;
  /** publish: planned posts. plan: drafts that wait for a yes. inbox: comments that wait. results: posts with numbers. competitors: how many are watched. */
  count: number;
  /** Whether there is anything to do at all: a channel to read, a plan every week, a competitor. */
  on: boolean;
}
export interface Watch {
  jobs: Job[];
  /** The chat in which the assistant is answering right now. */
  chat: { id: number; title: string } | null;
}

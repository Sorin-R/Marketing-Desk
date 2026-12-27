/** Messages between the app and the locked process. */
export type Job =
  | { kind: "load" }
  | { kind: "view"; settings: Record<string, unknown>; page: string; params: Record<string, unknown> }
  | { kind: "action"; settings: Record<string, unknown>; action: string; input: Record<string, unknown> }
  | { kind: "sample"; settings: Record<string, unknown> }
  | { kind: "verify"; settings: Record<string, unknown> }
  | { kind: "publish" | "edit" | "remove"; settings: Record<string, unknown>; post: unknown }
  | { kind: "test"; settings: Record<string, unknown>; name: string };

export interface JobResult {
  ok: boolean;
  value?: unknown;
  /** stop: the tool says no. app: the app says no. bug: a mistake in the tool. limit: too much time or memory. */
  kind?: "stop" | "app" | "bug" | "limit";
  message?: string;
  stack?: string;
  logs?: string[];
}

export interface JobContext {
  now: number;
  timezone: string;
  language: string;
  frozen: boolean;
  /** The same seed gives the same ids and random numbers, so a confirmed run repeats its preview exactly. */
  seed: string;
}

export type ToChild =
  | { type: "run"; code: string; tests: string; job: Job; context: JobContext }
  | { type: "reply"; id: number; ok: boolean; value: string };
export type ToParent = { type: "ready" } | { type: "call"; id: number; method: string; args: string } | { type: "done"; result: JobResult };

/** Getting a new version of the app. Shared by the server and the web interface. */

/** server: a helper beside the app does it. windows: the ready-made package does it itself. hand: the owner does it. */
export type UpdateWay = "server" | "windows" | "hand";

export interface UpdateView {
  version: string;
  way: UpdateWay;
  /** The button works here. On a server this needs the helper that the installer puts there. */
  ready: boolean;
  /** The newest version, if it is newer than this one. */
  next: { version: string; notes: string; url: string; at: number } | null;
  lookedAt: number | null;
  /** Looks once a day by itself. */
  daily: boolean;
  /** What is happening right now. */
  stage: string | null;
  problem: string | null;
  /** How the last update ended. */
  last: { ok: boolean; from: string; to: string; at: number; said: string } | null;
}

/** The program ends with this when it wants to be replaced and started again. start.cmd knows it too. */
export const AGAIN = 75;

export const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
/** true: a is newer than b. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

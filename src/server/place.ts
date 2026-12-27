import { type Ctx, getSettings, type Hub } from "./context.ts";
import { one, run } from "./db.ts";

/**
 * Where the work is done. After a move, the copy that stayed behind must not publish, send, read or renew anything:
 * a post would go out twice, and a renewed key would lock the other side out.
 */
export type Place =
  /** received: the move that brought this content. owes: the server still has to hear that everything arrived. back: it came back from a server. */
  | { at: "here"; received?: string; name?: string; since?: number; owes?: string; back?: boolean }
  | { at: "there"; id: string; name: string; url: string; since: number }
  | { at: "home"; id: string; name: string; since: number }
  | { at: "unsure"; id: string; name: string; url: string; since: number }
  | { at: "taking"; id: string; name: string; url: string; since: number; was: Place };

export function readPlace(hub: Hub): Place {
  const row = one<{ value: string }>(hub.db, "SELECT value FROM settings WHERE key = 'place'");
  return row ? (JSON.parse(row.value) as Place) : { at: "here" };
}

export function savePlace(hub: Hub, place: Place): void {
  run(hub.db, "INSERT INTO settings VALUES ('place', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(place));
}

export const resting = (hub: Hub): boolean => hub.moving === true || readPlace(hub).at !== "here";

/** Every job in the background asks this first. */
export const asleep = (ctx: Ctx): boolean => ctx.closed === true || resting(ctx.hub);

/** Nothing may go out: the owner pressed Stop, or another copy does the work. */
export const stopped = (ctx: Ctx): boolean => asleep(ctx) || getSettings(ctx).paused;

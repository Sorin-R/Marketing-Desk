import type { Context, Hono } from "hono";
import { z } from "zod";
import { bestTimes, DAY_PARTS } from "../shared/board.ts";
import { ENOUGH_POSTS, WATCH_DAYS } from "../shared/results.ts";
import { dayOfWeek, freeSlots, isSlotTime, MOST_SLOTS, type NextFree, nextFree, type Slot, type SlotHint, type SlotsView, type Taken, tidySlots } from "../shared/slots.ts";
import type { TargetInput } from "../shared/types.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run } from "./db.ts";
import { places } from "./plan.ts";
import { channelKey, resultsView } from "./results.ts";
import { utcToLocal } from "../shared/time.ts";

/** Fixed posting times. They only fill in the time of a post. Whether it goes out is up to the owner. */

export function getSlots(ctx: Ctx): Record<string, Slot[]> {
  const row = one<{ value: string }>(ctx.db, "SELECT value FROM settings WHERE key = 'slots'");
  return row ? (JSON.parse(row.value) as Record<string, Slot[]>) : {};
}

export function setSlots(ctx: Ctx, key: string, slots: Slot[]): void {
  if (!places(ctx, true).some((p) => p.id === key)) throw new UserError("This channel is no longer connected.", 404);
  const list = tidySlots(slots);
  if (list.length > MOST_SLOTS) throw new UserError(`${MOST_SLOTS} times a week are the most for one channel.`);
  const next = { ...getSlots(ctx), [key]: list };
  if (!list.length) delete next[key];
  run(ctx.db, "INSERT INTO settings VALUES ('slots', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
  audit(ctx, "user", "slots.changed", { channel: key, times: list.length });
}

const HINTS = 3;
/** Only parts of the week in which several posts did clearly better than usual. */
function hintsFor(rows: { sentLocal: string; compared: number | null }[], slots: Slot[]): SlotHint[] {
  return bestTimes(rows).filter((c) => c.posts >= 2 && c.change !== null && c.change >= 0.1).sort((a, b) => b.change! - a.change! || b.posts - a.posts).flatMap((c) => {
    const from = DAY_PARTS[c.part]!, to = DAY_PARTS[c.part + 1] ?? 24, day = c.day + 1;
    if (slots.some((s) => s.day === day && Number(s.at.slice(0, 2)) >= from && Number(s.at.slice(0, 2)) < to)) return [];
    const minutes = rows.filter((r) => r.compared !== null && dayOfWeek(r.sentLocal.slice(0, 10)) === day).map((r) => Number(r.sentLocal.slice(11, 13)) * 60 + Number(r.sentLocal.slice(14, 16)))
      .filter((m) => m >= from * 60 && m < to * 60).sort((a, b) => a - b);
    // Full and half hours are easier to remember.
    const usual = Math.min(to * 60 - 30, Math.round(minutes[minutes.length >> 1]! / 30) * 30);
    return [{ day, at: `${String(Math.floor(usual / 60)).padStart(2, "0")}:${String(usual % 60).padStart(2, "0")}`, change: c.change!, posts: c.posts }];
  }).slice(0, HINTS);
}

export function slotsView(ctx: Ctx): SlotsView {
  const slots = getSlots(ctx), rows = Map.groupBy(resultsView(ctx, WATCH_DAYS).rows, (r) => r.channel);
  return {
    timezone: getSettings(ctx).timezone,
    channels: places(ctx, true).map((p) => {
      const own = rows.get(p.id) ?? [], mine = slots[p.id] ?? [], posts = own.filter((r) => r.compared !== null).length;
      return { key: p.id, network: p.target.network, name: p.name, label: p.account, slots: mine, hints: posts >= ENOUGH_POSTS ? hintsFor(own, mine) : [], posts };
    }),
  };
}

const keyOf = (t: Pick<TargetInput, "network" | "accountId">) => channelKey(t.network, t.accountId ?? null);

/** Every post that has a time to come, also a draft: the owner has something in mind for it. */
const takenBy = (ctx: Ctx, except: number | null): Taken[] => [...Map.groupBy(all<{ id: number; at: number; network: string; account_id: number | null }>(
  ctx.db, "SELECT p.id, p.scheduled_at AS at, t.network, t.account_id FROM posts p JOIN post_targets t ON t.post_id = p.id WHERE p.scheduled_at > ? AND p.status IN ('draft', 'review', 'approved') AND p.id IS NOT ?", ctx.now() - 3_600_000, except,
), (r) => r.id).values()].map((list) => ({ at: list[0]!.at, channels: list.map((r) => channelKey(r.network, r.account_id)) }));

/** null: none of these channels has fixed times, or all are taken. */
export const nextFor = (ctx: Ctx, targets: Pick<TargetInput, "network" | "accountId">[], except: number | null = null): NextFree | null =>
  nextFree(getSlots(ctx), targets.map(keyOf), takenBy(ctx, except), ctx.now(), getSettings(ctx).timezone);

/** For the weekly plan: the fixed time nearest to the wanted one within the plan, if possible on a day without another idea. Without fixed times, the wanted one stays. */
export function snap(ctx: Ctx, wanted: string, targets: TargetInput[], used: Taken[], days = 8): string {
  const { timezone } = getSettings(ctx), at = (local: string) => Date.parse(`${local}:00Z`);
  const list = freeSlots(getSlots(ctx), targets.map(keyOf), [...takenBy(ctx, null), ...used], ctx.now(), timezone, days - 1);
  const busy = new Set(used.map((u) => utcToLocal(u.at, timezone).slice(0, 10))), full = (f: NextFree) => Number(busy.has(f.local.slice(0, 10)));
  return list.sort((a, b) => full(a) - full(b) || Math.abs(at(a.local) - at(wanted)) - Math.abs(at(b.local) - at(wanted)))[0]?.local ?? wanted;
}
export const useOf = (targets: TargetInput[], at: number): Taken => ({ at, channels: targets.map(keyOf) });

const slotInput = z.object({ channel: z.string().max(80), slots: z.array(z.object({ day: z.number().int().min(1).max(7), at: z.string().refine(isSlotTime, "Enter a time such as 18:30.") })).max(200) });
const nextInput = z.object({ post: z.number().int().positive().nullable().default(null), targets: z.array(z.object({ network: z.string().max(60), accountId: z.number().int().nullable().default(null) })).max(60) });
export function slotRoutes(app: Hono<any>, ctx: Ctx, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  app.get("/api/slots", (c) => c.json(slotsView(ctx)));
  app.put("/api/slots", async (c) => { const i = await read(c, slotInput); setSlots(ctx, i.channel, i.slots); return c.json(slotsView(ctx)); });
  app.post("/api/slots/next", async (c) => { const i = await read(c, nextInput), any = i.targets.some((t) => getSlots(ctx)[keyOf(t)]?.length); return c.json({ any, next: nextFor(ctx, i.targets, i.post) }); });
}

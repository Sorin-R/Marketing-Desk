import type { ToolSchedule } from "../../shared/tools.ts";
import { localToUtc, utcToLocal } from "../../shared/time.ts";

/** The first time after `after` on the clock of the business. */
export function nextRun(s: ToolSchedule, after: number, zone: string): number {
  if (s.every === "hour") return Math.floor(after / 3_600_000) * 3_600_000 + 3_600_000;
  const at = s.at ?? "09:00";
  const day = new Date(`${utcToLocal(after, zone).slice(0, 10)}T00:00:00Z`);
  for (let i = 0; i < 40; i++) {
    const weekday = day.getUTCDay() || 7;
    if (s.every === "day" || (s.every === "week" && weekday === (s.weekday ?? 1)) || (s.every === "month" && day.getUTCDate() === (s.day ?? 1))) {
      const time = localToUtc(`${day.toISOString().slice(0, 10)}T${at}`, zone);
      if (time > after) return time;
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  throw new Error("No next time found");
}

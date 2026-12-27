const lang = navigator.language;

/** Shows a business-clock time ("2026-12-24T09:30") without converting it to this device's zone. */
export function showLocal(local: string, options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }): string {
  return new Intl.DateTimeFormat(lang, { ...options, timeZone: "UTC" }).format(new Date(`${local}:00Z`));
}
export const showTime = (local: string) => showLocal(local, { hour: "2-digit", minute: "2-digit" });
export const showMoment = (at: number) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);
export const showSize = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
/** A number with its unit: 12 s, 3 min 20 s, 41.5%. */
export function showNumber(value: number, unit?: "seconds" | "percent"): string {
  if (unit === "seconds") {
    const s = Math.round(value);
    if (value < 60) return `${value.toLocaleString(lang, { maximumFractionDigits: 1 })} s`;
    return s < 3600 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}` : `${Math.floor(s / 3600).toLocaleString(lang)} h${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} min` : ""}`;
  }
  return `${value.toLocaleString(lang, { maximumFractionDigits: Math.abs(value) < 100 ? 1 : 0 })}${unit === "percent" ? "%" : ""}`;
}
export const showMoney = (usd: number) => new Intl.NumberFormat(lang, { style: "currency", currency: "USD", maximumFractionDigits: usd < 1 ? 4 : 2 }).format(usd);

/** An amount in hundredths of the business's own currency. Round amounts are shown without ".00". */
export const showAmount = (cents: number, currency: string) => new Intl.NumberFormat(lang, { style: "currency", currency, ...(cents % 100 === 0 && { minimumFractionDigits: 0, maximumFractionDigits: 0 }) }).format(cents / 100);

export function firstWeekday(): number {
  const locale = new Intl.Locale(lang) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
}
export { postName } from "../shared/find.ts";

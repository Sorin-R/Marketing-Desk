/** Puts chats under "Today", "Yesterday" and so on, by the clock of this device. They come newest first. */
export function byAge<T extends { updatedAt: number }>(chats: T[], now: number): { title: string; items: T[] }[] {
  const start = (back: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
  const parts: [string, number][] = [["Today", start(0)], ["Yesterday", start(1)], ["The last 7 days", start(7)], ["The last 30 days", start(30)], ["Older", -Infinity]];
  return parts.map(([title, from], i) => ({ title, items: chats.filter((c) => c.updatedAt >= from && (i === 0 || c.updatedAt < parts[i - 1]![1])) })).filter((g) => g.items.length > 0);
}

/** Puts what was said where the cursor is, with a space where one is needed. */
export function putIn(text: string, at: number, words: string): { text: string; at: number } {
  const before = text.slice(0, at), after = text.slice(at);
  const start = `${before}${before && !/\s$/.test(before) ? " " : ""}${words}`;
  return { text: `${start}${after && !/^[\s.,;:!?)]/.test(after) ? " " : ""}${after}`, at: start.length };
}

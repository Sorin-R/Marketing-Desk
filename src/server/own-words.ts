export const words = (s: string): string[] => s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/**
 * The rest of a text after everything is left out that names somebody else, or that repeats six of their words in a row.
 * `own` is the own business profile. A competitor may have a name such as "Soup", and a soup shop still needs that word.
 */
export function inOwnWords(text: string, theirs: string, names: string[], own = ""): string {
  const RUN = 6;
  const source = words(theirs);
  const runs = new Set(source.flatMap((_, i) => (i + RUN <= source.length ? [source.slice(i, i + RUN).join(" ")] : [])));
  const usual = ` ${words(own).join(" ")} `;
  const others = names.map((n) => words(n).join(" ")).filter((n) => n.length > 2 && !usual.includes(` ${n} `));
  return text.trim().split(/(?<=[.!?…])\s+/).filter((s) => {
    const mine = words(s);
    const line = ` ${mine.join(" ")} `;
    return !others.some((n) => line.includes(` ${n} `)) && !mine.some((_, i) => runs.has(mine.slice(i, i + RUN).join(" ")));
  }).join(" ");
}

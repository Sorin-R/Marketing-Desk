/** What is different between two texts, so that the owner sees it at once. */
export interface Piece { kind: "same" | "new" | "gone"; text: string }

/** More would be slow in a browser. Then the whole part is shown as gone and new. */
const MOST_CELLS = 4_000_000;

/** The longest row of parts that both have, in the same order. Everything else is gone or new. */
function compare(a: string[], b: string[]): Piece[] {
  let from = 0, endA = a.length, endB = b.length;
  while (from < endA && from < endB && a[from] === b[from]) from++;
  while (endA > from && endB > from && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const out: Piece[] = a.slice(0, from).map((text) => ({ kind: "same", text }));
  const n = endA - from, m = endB - from, wide = m + 1;
  if (n * m > MOST_CELLS) out.push({ kind: "gone", text: a.slice(from, endA).join("") }, { kind: "new", text: b.slice(from, endB).join("") });
  else {
    const best = new Uint32Array((n + 1) * wide);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * wide + j] = a[from + i] === b[from + j] ? best[(i + 1) * wide + j + 1]! + 1 : Math.max(best[(i + 1) * wide + j]!, best[i * wide + j + 1]!);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[from + i] === b[from + j]) { out.push({ kind: "same", text: a[from + i]! }); i++; j++; }
      else if (j >= m || (i < n && best[(i + 1) * wide + j]! >= best[i * wide + j + 1]!)) out.push({ kind: "gone", text: a[from + i++]! });
      else out.push({ kind: "new", text: b[from + j++]! });
    }
  }
  return [...out, ...a.slice(endA).map((text): Piece => ({ kind: "same", text }))];
}

/** Neighbours of one kind become one piece. Between two unchanged places, what is gone stands before what is new. */
function joined(list: Piece[]): Piece[] {
  const out: Piece[] = [];
  let gone = "", fresh = "";
  const put = (kind: Piece["kind"], text: string) => {
    const last = out.at(-1);
    if (!text) return;
    if (last?.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  const flush = () => { put("gone", gone); put("new", fresh); gone = fresh = ""; };
  for (const p of list) {
    if (p.kind === "gone") gone += p.text;
    else if (p.kind === "new") fresh += p.text;
    else { flush(); put("same", p.text); }
  }
  flush();
  return out;
}

const size = (list: Piece[]) => list.reduce((n, p) => n + p.text.trim().length, 0);

/** First whole lines are compared. In lines that were only changed, the words are. The end of a line is a part of its own, so that a changed word stays on its line. */
export function changes(before: string, after: string): Piece[] {
  const lines = (t: string) => t.match(/[^\n]+|\n/g) ?? [], words = (t: string) => t.match(/\n|\S+[^\S\n]*|[^\S\n]+/g) ?? [];
  const rough = joined(compare(lines(before), lines(after)));
  return joined(rough.flatMap((p, i): Piece[] => {
    const next = rough[i + 1], last = rough[i - 1];
    if (p.kind === "new" && last?.kind === "gone") return [];
    if (p.kind !== "gone" || next?.kind !== "new") return [p];
    const fine = joined(compare(words(p.text), words(next.text)));
    // A sentence with only a few old words left is easier to read as a new one.
    return size(fine.filter((x) => x.kind === "same")) >= 0.4 * Math.max(p.text.trim().length, next.text.trim().length) ? fine : [p, next];
  }));
}

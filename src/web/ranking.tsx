import { type ReactNode, useState } from "react";
import { showNumber } from "./format.ts";
import { Button } from "./ui.tsx";

export const Unknown = ({ why = "The network does not tell" }: { why?: string }) => <span className="muted" title={why}><span aria-hidden>–</span><span className="sr">unknown</span></span>;

export interface Column<T> { key: string; name: string; help?: string; unit?: "seconds" | "percent"; value: (item: T) => number | null; show?: (value: number) => string }
const FEW = 15;

/** A table that sorts by any column. The column it is sorted by also shows its numbers as bars. */
export function Ranking<T>({ label, first, start, rows, columns, unknown }: { /** Why a number can be missing. */ unknown?: string; label: string; first: string; start: string; rows: { id: string | number; head: ReactNode; item: T }[]; columns: Column<T>[] }) {
  const [sort, setSort] = useState({ key: start, up: false });
  const [all, setAll] = useState(false);
  const by = columns.find((c) => c.key === sort.key) ?? columns[0]!;
  // What is not known comes last in both directions.
  const sorted = rows.map((r) => ({ ...r, value: by.value(r.item) })).sort((a, b) => (a.value === null || b.value === null ? Number(a.value === null) - Number(b.value === null) : (b.value - a.value) * (sort.up ? -1 : 1)));
  const top = Math.max(...sorted.map((r) => Math.abs(r.value ?? 0)), 0);
  const shown = all ? sorted : sorted.slice(0, FEW);
  return (
    <>
      <div className="table-scroll boxed ranking">
        <table aria-label={label}>
          <thead>
            <tr>
              <th scope="col">{first}</th>
              {columns.map((c) => (
                <th key={c.key} scope="col" aria-sort={c === by ? (sort.up ? "ascending" : "descending") : undefined}>
                  <button type="button" title={c.help} onClick={() => setSort({ key: c.key, up: c === by && !sort.up })}>{c.name}<span aria-hidden>{c === by ? (sort.up ? " ▲" : " ▼") : ""}</span></button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.head}</th>
                {columns.map((c) => {
                  const value = c.value(r.item);
                  return <td key={c.key} className="number">{value === null ? <Unknown why={unknown} /> : (c.show ?? ((v: number) => showNumber(v, c.unit)))(value)}{c === by && !!value && !c.show && <i aria-hidden style={{ width: `${(Math.abs(value) / top) * 100}%` }} />}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > shown.length && <div className="actions start"><Button onClick={() => setAll(true)}>Show all {sorted.length}</Button></div>}
    </>
  );
}

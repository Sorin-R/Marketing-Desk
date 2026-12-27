import { type ReactNode, useState } from "react";
import { AREAS, type Filter, FILTERS, filterNetworks, NOTHING, type Wanted, type Ways } from "../shared/find-networks.ts";
import { ALL_TOPICS, arrange, BEST, type Network, type SortBy, TYPES, USES, WORLDWIDE } from "../shared/networks.ts";
import { go, usePath, useTyped } from "./router.tsx";
import { Field } from "./ui.tsx";

/** What the headings above a network do not say yet about it. */
export function beside(n: Network, by: SortBy, divided: boolean): string {
  const facts = { country: n.country, type: TYPES[n.type][1], theme: n.theme };
  return (["country", "type", "theme"] as const).filter((k) => k !== by && !(divided && k === "type")).map((k) => facts[k]).join(" · ");
}

/** A long group, such as Worldwide, is divided by type. */
export const parts = (list: Network[], by: SortBy) => (by !== "type" && list.length > 20 ? arrange(list, "type") : null);

export type Search = Wanted & { sort: SortBy };
export const EVERYTHING: Search = { ...NOTHING, sort: "country" };
const SORTS: Record<SortBy, string> = { country: "Sort by country", type: "Sort by type", theme: "Sort by theme" };

/** How a post gets to a network. The labels in the list say the same, only "Your channels" has none. */
export const WAYS = { connected: "Your channels", automatic: "Automatic", hand: "By hand", later: "Automatic later", off: "Off in Settings" };

/** Keeps the search and the filters in the address of the page, so that Back and bookmarks keep them. */
export function useSearchInAddress(page: string): [Search, (next: Partial<Search>) => void] {
  const { query } = usePath();
  const q = query.get("q") ?? "";
  const write = (next: Partial<Search>) => {
    // The address itself, not the last drawing of the page: two quick changes must both count.
    const now = location.search.slice(1), all = new URLSearchParams(now);
    for (const [k, v] of Object.entries(next)) if (v && v !== EVERYTHING[k as keyof Search]) all.set(k, v); else all.delete(k);
    const text = all.toString();
    if (text !== now) go(`${page}${text ? `?${text}` : ""}`, { replace: true, stay: true });
  };
  // The list follows every letter, the address only when the person stops typing.
  const [typed, setTyped] = useTyped(q, (text) => write({ q: text }));
  const sort = query.get("sort");
  const search = { ...Object.fromEntries(FILTERS.map((f) => [f, query.get(f) ?? ""])), q: typed, sort: sort && Object.hasOwn(SORTS, sort) ? sort : "country" } as Search;
  return [search, (next) => { if (next.q !== undefined) setTyped(next.q); const { q: text, ...rest } = next; write(text === "" ? next : rest); }];
}

interface Finder { networks: Network[]; search: Search; change: (next: Partial<Search>) => void; ways?: Ways; children: (found: Network[], open: boolean) => ReactNode }

/** The search bar and the filters above a list of networks. A choice that would show nothing is not offered. */
export function NetworkFinder({ networks, search, change, ways, children }: Finder) {
  const [more, setMore] = useState(false);
  const { found, guessed, counts } = filterNetworks(networks, search, ways);
  const used = FILTERS.filter((f) => search[f]);
  const hidden = used.filter((f) => ["type", "best", "how"].includes(f)).length;
  const active = used.length > 0 || !!search.q.trim();
  const clear = () => change({ ...EVERYTHING, sort: search.sort });

  const names = (table: Record<string, string>): [string, string][] => Object.entries(table);
  const same = (list: string[]): [string, string][] => list.map((v) => [v, v]);
  const sorted = (list: Iterable<string>, first: string) => [...list].sort((a, b) => +(b === first) - +(a === first) || a.localeCompare(b, "en"));
  const option = (f: Filter) => ([value, name]: [string, string]) => (counts[f].has(value) || search[f] === value) && <option key={value} value={value}>{name} ({counts[f].get(value) ?? 0})</option>;
  const select = (f: Filter, label: string, first: string, options: ReactNode, className = "") => (
    <div className={className}>
      <Field label={label}>{(p) => <select {...p} value={search[f]} onChange={(e) => change({ [f]: e.target.value })}><option value="">{first}</option>{options}</select>}</Field>
    </div>
  );
  // A country that an old address names may be gone from the list, but its filter must stay visible.
  const countries = sorted(new Set([...counts.country.keys(), ...(search.country ? [search.country] : [])].filter((c) => !(c in AREAS))), WORLDWIDE);
  // The tabs stay in place while somebody types, also when they are at 0.
  const uses = names(USES).filter(([u]) => networks.some((n) => n.uses.some((x) => x === u)));
  const areas = Object.keys(AREAS).filter((a) => counts.country.has(a) || search.country === a);
  const all = filterNetworks(networks, { ...search, use: "" }, ways).found.length;

  return (
    <>
      {uses.length > 1 && (
        <nav className="tabs" aria-label="What you send">
          {[["", "All"] as [string, string], ...uses].map(([use, name]) => (
            <button key={use} type="button" aria-current={search.use === use ? "page" : undefined} onClick={() => change({ use })}>{name} <span className="muted">{use ? (counts.use.get(use) ?? 0) : all}</span></button>
          ))}
        </nav>
      )}
      <div role="search" className={`card filters ${more ? "open" : ""}`}>
        <div className="search"><Field label="Search">{(p) => <input {...p} type="search" autoComplete="off" spellCheck={false} placeholder="Name, country or topic" value={search.q} onChange={(e) => change({ q: e.target.value })} />}</Field></div>
        {select("theme", "Theme", "All themes", same(sorted(new Set([...counts.theme.keys(), ...(search.theme ? [search.theme] : [])]), ALL_TOPICS)).map(option("theme")))}
        {select("country", "Country", "All countries", <>
          {countries.includes(WORLDWIDE) && option("country")([WORLDWIDE, WORLDWIDE])}
          {areas.length > 0 && <optgroup label="Part of the world">{same(areas).map(option("country"))}</optgroup>}
          {areas.length > 0 && <optgroup label="Country">{same(countries.filter((c) => c !== WORLDWIDE)).map(option("country"))}</optgroup>}
        </>)}
        {select("type", "Type", "All types", Object.entries(TYPES).map(([t, [name]]) => option("type")([t, name])), "extra")}
        {select("best", "Best for", "Anything", names(BEST).map(option("best")), "extra")}
        {ways && select("how", "How you post", "Any way", names(WAYS).map(option("how")), "extra")}
        <button type="button" className="link more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer filters" : `More filters${hidden ? ` (${hidden} in use)` : ""}`}</button>
      </div>
      <div className="row between">
        <div className="row"><p className="muted" role="status">{found.length === 1 ? "1 network" : `${found.length} networks`}</p>{active && <button type="button" className="link" onClick={clear}>{used.length ? "Clear the filters" : "Clear the search"}</button>}</div>
        <select className="order" aria-label="Order" value={search.sort} onChange={(e) => change({ sort: e.target.value as SortBy })}>{Object.entries(SORTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>
      </div>
      {guessed && <p className="muted">Nothing is written exactly like “{search.q.trim()}”. These come close:</p>}
      {children(found, active && found.length <= 60)}
      {!found.length && (
        <p className="muted">
          {used.length ? "No network fits all of this. " : `Nothing is listed for “${search.q.trim()}”. If it is a country, use the worldwide networks, such as Facebook and Instagram. `}
          {used.length > 0 && search.q.trim() && <><button type="button" className="link" onClick={() => change({ ...EVERYTHING, sort: search.sort, q: search.q })}>Search without the filters</button> or </>}
          <button type="button" className="link" onClick={clear}>{used.length > 0 && search.q.trim() ? "show all networks" : "Show all networks"}</button>.
        </p>
      )}
    </>
  );
}

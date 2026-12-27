import { type AnchorHTMLAttributes, useEffect, useState, useSyncExternalStore } from "react";
import { address, page } from "./here.ts";

/** Everything on the screen that is not saved: the page itself, and perhaps a window above it. */
const unsaved = new Set<object>();
/** The page inside the business, for example /posts/7. The address in the browser has the business in front of it. */
let current = page();
const listeners = new Set<() => void>();
const leave = () => !unsaved.size || window.confirm("Your changes on this page are not saved. Leave anyway?");

function show(path: string) {
  unsaved.clear();
  current = path;
  for (const l of listeners) l();
}

/** Opens a page of the app. Asks first when something on this page is not saved. stay: do not jump to the top. */
export function go(path: string, options: { replace?: boolean; force?: boolean; stay?: boolean; state?: unknown } = {}): void {
  if (!options.force && !leave()) return;
  history[options.replace ? "replaceState" : "pushState"](options.state ?? null, "", address(path));
  show(path);
  if (!options.stay) scrollTo(0, 0);
}

addEventListener("popstate", () => {
  if (leave()) show(page());
  else history.pushState(null, "", address(current));
});

export function usePath(): { path: string; query: URLSearchParams } {
  const full = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => current);
  const url = new URL(full, location.origin);
  return { path: url.pathname, query: url.searchParams };
}

/**
 * A search field whose text is part of the address. The app does not search after every single letter.
 * When the address changes in another way, for example by the menu, the field follows.
 */
export function useTyped(saved: string, save: (text: string) => void): [string, (text: string) => void] {
  const [typed, setTyped] = useState(saved);
  useEffect(() => setTyped((old) => (old.trim() === saved ? old : saved)), [saved]);
  useEffect(() => {
    if (typed.trim() === saved) return;
    const timer = setTimeout(() => save(typed.trim()), 300);
    return () => clearTimeout(timer);
  });
  return [typed, setTyped];
}

export function useUnsaved(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const mine = {};
    unsaved.add(mine);
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", stay);
    return () => {
      unsaved.delete(mine);
      removeEventListener("beforeunload", stay);
    };
  }, [dirty]);
}

export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={address(to)}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        go(to);
      }}
      {...rest}
    />
  );
}
